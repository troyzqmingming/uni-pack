import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { BuildLockData } from './build/lock.js';
interface ProcessInfo {
    pid: number;
    ppid: number;
    pgid: number;
    state: string;
    started: number;
    command: string;
}
interface Snapshot {
    bytes: string;
    ino: number;
    dev: number;
}
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function processes(): Map<number, ProcessInfo> {
    const result = spawnSync('/bin/ps', ['-ww', '-axo', 'pid=,ppid=,pgid=,stat=,lstart=,command='], {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C' },
        timeout: 5000,
        maxBuffer: 16 * 1024 * 1024
    });
    if (result.status !== 0)
        throw new Error('无法读取进程信息，未停止进程或删除构建锁；请在本机终端执行此命令');
    const table = new Map<number, ProcessInfo>();
    for (const line of result.stdout.split('\n')) {
        const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.+)$/);
        if (m)
            table.set(Number(m[1]), {
                pid: Number(m[1]),
                ppid: Number(m[2]),
                pgid: Number(m[3]),
                state: m[4],
                started: Date.parse(m[5]),
                command: m[6]
            });
    }
    if (!table.has(process.pid))
        throw new Error('无法确认进程列表格式，已保留构建锁');
    return table;
}
function running(info: ProcessInfo | undefined): info is ProcessInfo { return Boolean(info && !info.state.includes('Z') && !info.state.includes('X')); }
function same(a: ProcessInfo, b: ProcessInfo | undefined): b is ProcessInfo { return running(b) && a.started === b.started; }
function snapshot(file: string): Snapshot | undefined {
    try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink())
            throw new Error(`锁必须为普通文件: ${file}`);
        return { bytes: fs.readFileSync(file, 'utf8'), ino: stat.ino, dev: stat.dev };
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            return;
        throw error;
    }
}
function unchanged(file: string, original: Snapshot): boolean {
    const current = snapshot(file);
    return Boolean(current && current.ino === original.ino && current.dev === original.dev && current.bytes === original.bytes);
}
function clearLock(file: string, original: Snapshot): void {
    if (!fs.existsSync(file))
        return;
    if (!unchanged(file, original))
        throw new Error('构建锁已被更新，保留新锁；请重新执行停止命令');
    fs.unlinkSync(file);
}
function cwdOf(pid: number): string | undefined {
    try {
        if (process.platform === 'linux')
            return fs.realpathSync(`/proc/${pid}/cwd`);
    }
    catch { }
    if (process.platform === 'darwin') {
        const result = spawnSync('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', timeout: 5000 });
        const directory = result.stdout?.split('\n').find(line => line.startsWith('n'))?.slice(1);
        if (directory) {
            try {
                return fs.realpathSync(directory);
            }
            catch { }
        }
    }
}
function isBuildForProject(root: string, owner: BuildLockData, info: ProcessInfo): boolean {
    const cwd = cwdOf(info.pid);
    const cli = fileURLToPath(new URL('./cli.js', import.meta.url));
    const candidates = [cli, 'node_modules/.bin/uni-pack'];
    if (cwd)
        candidates.push(path.relative(cwd, cli));
    if (typeof owner.cliPath === 'string' && path.resolve(owner.cliPath) === fs.realpathSync(cli))
        candidates.push(owner.cliPath);
    const command = info.command;
    const cliMatches = candidates.some(candidate => command.includes(candidate + ' build') || command.includes(candidate + '" build'));
    if (!cliMatches)
        return false;
    if (owner.projectRoot && owner.projectRoot !== root)
        return false;
    // A relative CLI command alone is insufficient: another project can run the same command.
    const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return cwd === root || new RegExp('(?:^|\\s)--project(?:=|\\s+)(?:\"' + escaped + '\"|' + escaped + ')(?=\\s|$)').test(command);
}
function descendants(root: ProcessInfo, table: Map<number, ProcessInfo>): ProcessInfo[] {
    const found = new Map<number, ProcessInfo>([[root.pid, root]]);
    let changed = true;
    while (changed) {
        changed = false;
        for (const info of table.values())
            if (!found.has(info.pid) && found.has(info.ppid)) {
                found.set(info.pid, info);
                changed = true;
            }
    }
    return [...found.values()];
}
function signal(info: ProcessInfo, kind: NodeJS.Signals, table: Map<number, ProcessInfo>, ownGroup: number | undefined): void {
    if (!same(info, table.get(info.pid)))
        return;
    try {
        // Detached compiler launchers lead their own groups; never signal the user's shell group.
        if (info.pgid === info.pid && info.pgid !== ownGroup)
            process.kill(-info.pgid, kind);
        else
            process.kill(info.pid, kind);
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
            throw error;
    }
}
export async function stopBuild(root: string, progress: (message: string) => void = () => { }): Promise<Record<string, unknown>> {
    root = fs.realpathSync(root);
    const state = path.join(root, '.pack'), lock = path.join(state, 'build.lock'), guard = path.join(state, 'stop.lock');
    if (!fs.existsSync(state))
        return { status: 'idle', message: '当前项目没有构建或构建锁' };
    if (process.platform !== 'darwin' && process.platform !== 'linux')
        throw new Error('stop 的进程校验目前支持 macOS/Linux');
    // Block new builds while stopping the previous owner and clearing its lock.
    let fd: number;
    try {
        fd = fs.openSync(guard, 'wx', 0o600);
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
            throw error;
        const previous = snapshot(guard);
        let owner: BuildLockData | undefined;
        try {
            owner = JSON.parse(previous?.bytes || '');
        }
        catch { }
        if (!previous || typeof owner?.pid !== 'number' || !Number.isSafeInteger(owner.pid) || running(processes().get(owner.pid)))
            throw new Error('已有停止操作运行或无法确认停止锁持有者，请稍后重试');
        clearLock(guard, previous);
        fd = fs.openSync(guard, 'wx', 0o600);
    }
    let ownGuard: Snapshot | undefined;
    try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
        ownGuard = snapshot(guard);
        let original = snapshot(lock);
        if (!original)
            return { status: 'idle', message: '当前项目没有构建或构建锁' };
        let owner: BuildLockData | undefined;
        for (let attempt = 0; attempt < 5; attempt++) {
            try {
                owner = JSON.parse(original.bytes);
                break;
            }
            catch {
                await delay(100);
                const next = snapshot(lock);
                if (!next)
                    return { status: 'idle', message: '构建已结束' };
                original = next;
            }
        }
        if (typeof owner?.pid !== 'number' || !Number.isSafeInteger(owner.pid) || owner.pid <= 1 || !Number.isFinite(Date.parse(owner.startedAt)))
            throw new Error('构建锁内容无效，无法确认进程归属；已保留锁');
        const table = processes(), info = table.get(owner.pid);
        if (!running(info)) {
            clearLock(lock, original);
            return { status: 'cleared', message: '已清理当前项目的失效构建锁', pid: owner.pid };
        }
        // PID may have been reused after a crash. Never send signals to its new owner.
        const recorded = Date.parse(owner.processStartedAt || owner.startedAt);
        if (info.started > recorded + 2500 || (owner.processStartedAt && Math.abs(info.started - recorded) > 2500)) {
            clearLock(lock, original);
            return { status: 'cleared', message: '原构建已退出，已清理旧锁；未停止复用该 PID 的其他进程', pid: owner.pid };
        }
        if (info.pid === process.pid || !isBuildForProject(root, owner, info))
            throw new Error(`PID ${owner.pid} 无法确认为当前项目的 uni-pack 构建；未停止该进程，已保留锁`);
        if (!unchanged(lock, original))
            throw new Error('构建锁已更新，请重新执行停止命令');
        const owned = descendants(info, table), ownGroup = table.get(process.pid)?.pgid;
        progress(`停止当前项目全部平台构建（PID ${owner.pid}）…`);
        // TERM is queued for a stopped process. CONT lets it handle cancellation and cleanup.
        signal(info, 'SIGTERM', table, ownGroup);
        for (const child of owned)
            if (child.state.includes('T'))
                signal(child, 'SIGCONT', table, ownGroup);
        const deadline = Date.now() + 5000;
        let latest = table, descendantsNotified = false;
        while (Date.now() < deadline) {
            await delay(100);
            latest = processes();
            if (!owned.some(child => same(child, latest.get(child.pid))))
                break;
            if (!descendantsNotified && (!same(info, latest.get(info.pid)) || Date.now() > deadline - 4000)) {
                descendantsNotified = true;
                for (const child of owned)
                    if (child.pid !== info.pid)
                        signal(child, 'SIGTERM', latest, ownGroup);
            }
        }
        const remaining = owned.filter(child => same(child, latest.get(child.pid)));
        if (remaining.length) {
            progress('构建未在 5 秒内退出，强制停止已确认的构建进程…');
            for (const child of remaining)
                signal(child, 'SIGKILL', latest, ownGroup);
        }
        for (let i = 0; i < 30; i++) {
            latest = processes();
            if (!owned.some(child => same(child, latest.get(child.pid))))
                break;
            await delay(100);
        }
        if (owned.some(child => same(child, latest.get(child.pid))))
            throw new Error('仍有构建进程未退出，保留构建锁；请检查进程权限');
        clearLock(lock, original);
        return {
            status: 'stopped',
            message: '当前项目构建已全部停止，构建锁已清理',
            pid: owner.pid,
            forced: remaining.length > 0
        };
    }
    finally {
        fs.closeSync(fd);
        if (ownGuard && unchanged(guard, ownGuard))
            fs.unlinkSync(guard);
    }
}
