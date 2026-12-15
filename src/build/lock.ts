import fs from 'node:fs';
import path from 'node:path';
export interface BuildLockData {
    pid: number;
    startedAt: string;
    tool?: 'uni-pack';
    projectRoot?: string;
    cliPath?: string;
    processStartedAt?: string;
}
export function acquireLock(lock: string, root: string): number {
    if (fs.existsSync(path.join(path.dirname(lock), 'stop.lock')))
        throw new Error('正在停止构建，请稍后重试；若停止操作已退出，可重新执行 uni-pack stop');
    let fd: number;
    try {
        fd = fs.openSync(lock, 'wx', 0o600);
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
            throw error;
        let owner: Partial<BuildLockData> | undefined;
        try {
            owner = JSON.parse(fs.readFileSync(lock, 'utf8'));
        }
        catch { }
        let alive: boolean | undefined;
        if (typeof owner?.pid === 'number' && Number.isSafeInteger(owner.pid) && owner.pid > 0) {
            try {
                process.kill(owner.pid, 0);
                alive = true;
            }
            catch (e) {
                alive = (e as NodeJS.ErrnoException).code === 'ESRCH' ? false : undefined;
            }
        }
        throw new Error(alive === true ? `已有 uni-pack 构建正在运行（PID ${owner?.pid}，开始于 ${owner?.startedAt}）；可执行 uni-pack stop 停止；锁: ${lock}` : alive === false ? `检测到已退出进程的构建锁（PID ${owner?.pid}）；可执行 uni-pack stop 清理；锁: ${lock}` : `已有 uni-pack 构建锁，无法确认持有者；可执行 uni-pack stop 清理；锁: ${lock}`);
    }
    try {
        fs.writeFileSync(fd, JSON.stringify({
            tool: 'uni-pack',
            projectRoot: root,
            cliPath: process.argv[1] ? fs.realpathSync(process.argv[1]) : undefined,
            pid: process.pid,
            processStartedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
            startedAt: new Date().toISOString()
        }));
        return fd;
    }
    catch (error) {
        fs.closeSync(fd);
        fs.unlinkSync(lock);
        throw error;
    }
}
