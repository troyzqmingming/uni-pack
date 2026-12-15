import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
export interface CommandRecord {
    executable: string;
    args: string[];
    cwd: string;
    stage: string;
    startedAt: string;
    status: 'running' | 'success' | 'failed' | 'cancelled' | 'timeout';
    elapsedMs?: number;
    lastOutputAt?: string;
    finishedAt?: string;
    exitCode?: number | null;
    signal?: string | null;
}
export interface ExecutionRuntime {
    signal?: AbortSignal;
    timeoutMs?: number;
    heartbeatMs?: number;
    logFile?: string;
    prefix?: string;
    progress?: (message: string) => void;
    commandChanged?: (command: CommandRecord) => void;
    stageChanged?: (stage: string) => void;
}
export interface RunOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    log?: string;
    stage?: string;
    timeoutMs?: number;
    heartbeatMs?: number;
    stream?: boolean;
    capture?: 'combined' | 'stdout';
}
/** Keep enough un-emitted characters to mask passwords split between pipe chunks. */
export class StreamRedactor {
    private pending = '';
    private expression?: RegExp;
    private longest = 1;
    constructor(secrets: string[]) {
        const values = [...new Set(secrets.filter(Boolean))].sort((a, b) => b.length - a.length);
        this.longest = Math.max(1, ...values.map(v => v.length));
        if (values.length)
            this.expression = new RegExp(values.map(v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
    }
    push(chunk: string, final = false): string {
        this.pending += chunk;
        let limit = final ? this.pending.length : Math.max(0, this.pending.length - this.longest + 1);
        if (limit > 0 && limit < this.pending.length && /[\uD800-\uDBFF]/.test(this.pending[limit - 1]))
            limit--;
        if (!limit)
            return '';
        let output = '', consumed = 0;
        if (this.expression) {
            this.expression.lastIndex = 0;
            for (let match; (match = this.expression.exec(this.pending)) && match.index < limit;) {
                output += this.pending.slice(consumed, match.index) + '[REDACTED]';
                consumed = match.index + match[0].length;
            }
        }
        output += this.pending.slice(consumed, Math.max(consumed, limit));
        consumed = Math.max(consumed, limit);
        this.pending = this.pending.slice(consumed);
        return output;
    }
}
export function duration(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    return seconds >= 60 ? `${Math.floor(seconds / 60)}分${seconds % 60}秒` : `${seconds}秒`;
}
/** Build subprocesses must not inherit the IDE terminal's auto-attach debugger. */
export function buildProcessEnv(inherited: NodeJS.ProcessEnv, overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    const env = { ...inherited, ...overrides };
    for (const key of ['VSCODE_INSPECTOR_OPTIONS', 'VSCODE_INSPECTOR_TARGET_ID', 'NODE_INSPECTOR_IPC'])
        delete env[key];
    if (env.NODE_OPTIONS) {
        const tokens = env.NODE_OPTIONS.match(/(?:[^\s"'\\]|\\.|"(?:\\.|[^"\\])*"|'[^']*')+/g) || [];
        const kept: string[] = [];
        const debugLoader = (value: string) => /(?:ms-vscode\.js-debug|[/\\]js-debug)[/\\].*bootloader\.[cm]?js/i.test(value);
        for (let index = 0; index < tokens.length; index++) {
            const raw = tokens[index], token = raw.replace(/^(["'])([\s\S]*)\1$/, '$2');
            const require = token.match(/^(?:--require|-r)(?:=(.*))?$/);
            if (require) {
                if (require[1] && debugLoader(require[1]))
                    continue;
                if (!require[1] && tokens[index + 1] && debugLoader(tokens[index + 1])) {
                    index++;
                    continue;
                }
            }
            if (/^--(?:inspect(?:-brk|-wait|-port|-publish-uid)?|debug(?:-brk)?)(?:=|$)/.test(token)) {
                if (!token.includes('=') && /-(?:port|publish-uid)$/.test(token) && tokens[index + 1] && !tokens[index + 1].startsWith('-'))
                    index++;
                continue;
            }
            kept.push(raw);
        }
        if (kept.length)
            env.NODE_OPTIONS = kept.join(' ');
        else
            delete env.NODE_OPTIONS;
    }
    return env;
}
export async function executeCommand(root: string, executable: string, args: string[], options: RunOptions, runtime: ExecutionRuntime | undefined, secrets: string[]): Promise<string> {
    runtime?.signal?.throwIfAborted();
    const timeoutMs = options.timeoutMs ?? runtime?.timeoutMs ?? 30 * 60000;
    const heartbeatMs = options.heartbeatMs ?? runtime?.heartbeatMs ?? 10000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isFinite(heartbeatMs) || heartbeatMs <= 0)
        throw new Error('命令超时和心跳间隔必须大于 0');
    const mask = (text: string) => new StreamRedactor(secrets).push(text, true);
    const stage = options.stage || `${path.basename(executable)} ${args[0] || ''}`.trim();
    const prefix = runtime?.prefix ? runtime.prefix + ' ' : '';
    const log = runtime?.logFile || options.log;
    const append = (text: string) => {
        if (log) {
            fs.mkdirSync(path.dirname(log), { recursive: true });
            fs.appendFileSync(log, text, { mode: 0o600 });
        }
    };
    const notify = (text: string) => runtime?.progress?.(prefix + text);
    const started = Date.now();
    let lastOutput = started;
    const record: CommandRecord = {
        executable: mask(executable),
        args: args.map(mask),
        cwd: options.cwd || root,
        stage,
        startedAt: new Date(started).toISOString(),
        status: 'running'
    };
    append(`\n[${record.startedAt}] ${stage}\n$ ${mask(executable + ' ' + args.join(' '))}\n`);
    notify(`▶ ${stage}`);
    runtime?.commandChanged?.(record);
    return new Promise((resolve, reject) => {
        // A process group lets cancellation stop Gradle/Hvigor descendants as well as their launcher.
        const grouped = process.platform !== 'win32';
        const child = spawn(executable, args, {
            cwd: options.cwd || root,
            env: buildProcessEnv(process.env, options.env),
            shell: false,
            detached: grouped,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let capture = '', truncated = false, failure: Error | undefined, killTimer: NodeJS.Timeout | undefined, spawnError: Error | undefined;
        const maxCapture = 8 * 1024 * 1024;
        const write = (text: string, captureOutput = true) => {
            if (!text)
                return;
            append(text);
            if (captureOutput) {
                capture += text;
                if (capture.length > maxCapture) {
                    capture = capture.slice(-maxCapture);
                    truncated = true;
                }
            }
            if (options.stream !== false)
                for (const line of text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split(/[\r\n]+/))
                    if (line.trim())
                        notify('│ ' + line.slice(0, 2000));
        };
        const streams = [child.stdout, child.stderr].map((stream, index) => {
            const decoder = new StringDecoder('utf8'), redactor = new StreamRedactor(secrets);
            stream.on('data', (chunk: Buffer) => {
                lastOutput = Date.now();
                write(redactor.push(decoder.write(chunk)), options.capture !== 'stdout' || index === 0);
            });
            return { decoder, redactor };
        });
        const kill = (signal: NodeJS.Signals) => {
            if (!child.pid)
                return;
            try {
                if (grouped)
                    process.kill(-child.pid, signal);
                else
                    child.kill(signal);
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ESRCH')
                    return;
                // Another stopper may have removed the group while close is still queued.
                if ((error as NodeJS.ErrnoException).code === 'EPERM') {
                    if (child.exitCode !== null || child.signalCode !== null)
                        return;
                    try {
                        child.kill(signal);
                        return;
                    }
                    catch (fallback) {
                        if ((fallback as NodeJS.ErrnoException).code === 'ESRCH')
                            return;
                    }
                }
                notify(`无法发送 ${signal} 到子进程（${(error as NodeJS.ErrnoException).code}），请使用 uni-pack stop 检查`);
            }
        };
        const stop = (reason: Error, status: 'cancelled' | 'timeout') => {
            if (failure)
                return;
            failure = reason;
            record.status = status;
            notify(`■ ${reason.message}，正在停止命令及子进程`);
            kill('SIGTERM');
            killTimer = setTimeout(() => kill('SIGKILL'), 2000);
        };
        const abort = () => stop(new Error(`构建已取消（${String(runtime?.signal?.reason instanceof Error ? runtime.signal.reason.message : runtime?.signal?.reason || '中断')}）`), 'cancelled');
        runtime?.signal?.addEventListener('abort', abort, { once: true });
        if (runtime?.signal?.aborted)
            abort();
        const timeout = setTimeout(() => stop(new Error(`${stage} 超时（上限 ${duration(timeoutMs)}）`), 'timeout'), timeoutMs);
        const heartbeat = setInterval(() => {
            record.elapsedMs = Date.now() - started;
            record.lastOutputAt = new Date(lastOutput).toISOString();
            const text = `⏱ ${stage} · 已用 ${duration(record.elapsedMs)} · ${duration(Date.now() - lastOutput)}无新输出${Date.now() - lastOutput >= 60000 ? '，请查看实时日志；尚不能判断工具是否停滞' : ''}`;
            notify(text);
            append(`\n[心跳 ${new Date().toISOString()}] ${text}\n`);
            runtime?.commandChanged?.(record);
        }, heartbeatMs);
        child.on('error', error => { spawnError = error; });
        child.on('close', (code, signal) => {
            clearTimeout(timeout);
            clearInterval(heartbeat);
            if (failure)
                kill('SIGKILL');
            if (killTimer)
                clearTimeout(killTimer);
            runtime?.signal?.removeEventListener('abort', abort);
            for (const [index, { decoder, redactor }] of streams.entries())
                write(redactor.push(decoder.end(), true), options.capture !== 'stdout' || index === 0);
            record.finishedAt = new Date().toISOString();
            record.elapsedMs = Date.now() - started;
            record.lastOutputAt = new Date(lastOutput).toISOString();
            record.exitCode = code;
            record.signal = signal;
            if (!failure)
                record.status = code === 0 && !spawnError ? 'success' : 'failed';
            append(`\n[${record.finishedAt}] ${record.status} · ${duration(record.elapsedMs)} · exit=${code} signal=${signal || '-'}\n`);
            runtime?.commandChanged?.(record);
            if (failure)
                reject(failure);
            else if (spawnError)
                reject(new Error(`无法启动 ${path.basename(executable)}: ${mask(spawnError.message)}`));
            else if (code !== 0)
                reject(new Error(`本地命令失败 (${code ?? signal}): ${path.basename(executable)}\n${capture.slice(-3500)}`));
            else
                resolve((truncated ? '[命令输出已截断，完整内容见日志]\n' : '') + capture);
        });
    });
}
