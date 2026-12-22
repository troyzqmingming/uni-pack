import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { doctor } from './preflight.js';
import { makeWorkspaceAsync } from './workspace.js';
import { environmentPlan, verifyEnvironment } from './environment.js';
import { buildAdapter } from './platforms/index.js';
import { redact, signing, TOOL_VERSION, buildTimestamp, artifactStem } from './core.js';
import { duration } from './runtime.js';
import { acquireLock } from './build/lock.js';
import { provenance, stagedHash } from './build/provenance.js';
import { checkOutput, publishArtifacts } from './build/artifacts.js';
import { saveBuildReport } from './build/reports.js';
import type { Context, Target, BuildOptions } from './types.js';
import type { BuildReport } from './build/types.js';
export { checkOutput } from './build/artifacts.js';
export type { BuildReport, ArtifactBuildReport, TargetBuildReport } from './build/types.js';
export async function build(ctx: Context, targets: Target[], options: BuildOptions = {}, progress: (s: string) => void = () => { }): Promise<BuildReport> {
    if (options.keepWork && targets.some(t => t.env === 'prod' || signing(ctx, t)?.type === 'harmony'))
        throw new Error('正式签名构建不能保留含有签名资料的暂存工程');
    for (const value of [options.timeoutMs, options.heartbeatMs])
        if (value !== undefined && (!Number.isFinite(value) || value <= 0))
            throw new Error('命令超时和心跳间隔必须大于 0');
    options.signal?.throwIfAborted();
    // Resolve references before acquiring the lock: invalid inputs must not leave an owner lock.
    const environmentPlans = targets.map(t => environmentPlan(ctx, t));
    const state = path.join(ctx.root, '.pack');
    fs.mkdirSync(state, { recursive: true });
    const lock = path.join(state, 'build.lock'), fd = acquireLock(lock, ctx.root);
    const startedAt = new Date(), timestamp = buildTimestamp(startedAt);
    const id = startedAt.toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
    const reportFile = path.join(state, 'reports', id + '.json');
    const report: BuildReport = {
        tool: 'uni-pack',
        toolVersion: TOOL_VERSION,
        id,
        reportFile,
        startedAt: startedAt.toISOString(),
        buildTime: timestamp,
        timeZone: 'Asia/Shanghai',
        status: 'preflight',
        targets: targets.map((t, index) => ({
            platform: t.platform,
            channel: t.channel,
            env: t.env,
            businessEnvironment: t.businessEnvironment,
            environmentBinding: environmentPlans[index],
            status: 'not-executed',
            commands: []
        }))
    };
    let work: string | undefined, current = -1;
    let phaseHeartbeat: NodeJS.Timeout | undefined;
    const emit = (message: string) => progress(redact(ctx, message));
    const saveReport = () => saveBuildReport(reportFile, report);
    const checkpoint = async () => {
        await new Promise<void>(resolve => setImmediate(resolve));
        options.signal?.throwIfAborted();
    };
    try {
        const evidence = provenance(ctx, targets.map(t => t.platform));
        report.provenance = evidence;
        saveReport();
        emit(`共 ${targets.length} 个构建目标 · 命令超时 ${duration(options.timeoutMs ?? 30 * 60000)} · 心跳 ${duration(options.heartbeatMs ?? 10000)}`);
        emit(`实时报告: ${reportFile}`);
        for (const [index, t] of targets.entries()) {
            current = index;
            await checkpoint();
            emit(`[预检 ${index + 1}/${targets.length}] ${t.platform}/${t.channel}/${t.env}`);
            artifactStem(t, timestamp);
            doctor(ctx, t);
            checkOutput(ctx, t, options.overwrite);
            if (options.offlineDeps && t.platform !== 'android')
                throw new Error('--offline-deps 只适用于 Android；请单独选择 Android 目标');
        }
        report.status = 'running';
        saveReport();
        phaseHeartbeat = setInterval(() => {
            const entry = report.targets[current];
            if (entry?.status !== 'running' || !entry.startedAt || entry.commands.at(-1)?.status === 'running')
                return;
            entry.elapsedMs = Date.now() - Date.parse(entry.startedAt);
            const message = `[${current + 1}/${targets.length} ${entry.platform}/${entry.channel}/${entry.env}] ⏱ ${entry.phase} · 目标已用 ${duration(entry.elapsedMs)}`;
            emit(message);
            if (entry.logFile)
                fs.appendFileSync(entry.logFile, '\n' + message + '\n');
            saveReport();
        }, options.heartbeatMs ?? 10000);
        for (let index = 0; index < targets.length; index++) {
            current = index;
            await checkpoint();
            const t = targets[index], entry = report.targets[index];
            const prefix = `[${index + 1}/${targets.length} ${t.platform}/${t.channel}/${t.env}]`;
            const targetStartedAt = new Date().toISOString(), logFile = path.join(state, 'logs', `${id}-${index}.log`);
            entry.status = 'running';
            entry.startedAt = targetStartedAt;
            entry.logFile = logFile;
            entry.phase = '准备暂存工程';
            ctx = {
                ...ctx,
                runtime: {
                    signal: options.signal,
                    timeoutMs: options.timeoutMs,
                    heartbeatMs: options.heartbeatMs,
                    logFile,
                    prefix,
                    progress: emit,
                    commandChanged: command => {
                        if (entry.commands.at(-1) !== command)
                            entry.commands.push(command);
                        entry.phase = command.stage;
                        entry.elapsedMs = Date.now() - Date.parse(targetStartedAt);
                        saveReport();
                    },
                    stageChanged: stage => {
                        entry.phase = stage;
                        saveReport();
                        emit(`${prefix} ▶ ${stage}`);
                        fs.appendFileSync(logFile, `\n[阶段] ${stage}\n`);
                    }
                }
            };
            fs.mkdirSync(path.dirname(logFile), { recursive: true });
            fs.writeFileSync(logFile, `[${entry.startedAt}] 准备暂存工程\n`, { mode: 0o600 });
            saveReport();
            emit(`${prefix} ▶ 准备暂存工程`);
            emit(`${prefix} 实时日志: ${entry.logFile}`);
            work = fs.mkdtempSync(path.join(os.tmpdir(), 'uni-pack-'));
            fs.chmodSync(work, 0o700);
            entry.workspace = work;
            saveReport();
            await makeWorkspaceAsync(ctx, t, work);
            entry.phase = '计算暂存源码摘要';
            saveReport();
            emit(`${prefix} ▶ ${entry.phase}`);
            const stagedSourceSHA256 = await stagedHash(path.join(work, 'source'), options.signal);
            entry.stagedSourceSHA256 = stagedSourceSHA256;
            await checkpoint();
            const artifacts = await buildAdapter(ctx, t, work, options.offlineDeps);
            entry.phase = '校验业务环境';
            saveReport();
            emit(`${prefix} ▶ ${entry.phase}${t.businessEnvironment ? ': ' + t.businessEnvironment : ''}`);
            entry.environmentVerification = verifyEnvironment(ctx, t, path.join(work, 'source'));
            await checkpoint();
            entry.phase = '归档已验证产物';
            saveReport();
            emit(`${prefix} ▶ ${entry.phase}`);
            const dest = await publishArtifacts(ctx, t, artifacts, {
                id,
                timestamp,
                overwrite: options.overwrite,
                signal: options.signal,
                stagedSourceSHA256,
                provenance: evidence,
                commands: entry.commands,
                environmentBinding: entry.environmentBinding,
                environmentVerification: entry.environmentVerification,
                checkpoint
            });
            entry.status = 'success';
            entry.phase = '完成';
            entry.output = dest;
            entry.finishedAt = new Date().toISOString();
            entry.elapsedMs = Date.now() - Date.parse(targetStartedAt);
            saveReport();
            emit(`${prefix} ✓ 已完成 · 用时 ${duration(entry.elapsedMs)} · ${dest}`);
            if (!options.keepWork)
                fs.rmSync(work, { recursive: true, force: true });
            else
                entry.work = work;
            work = undefined;
        }
        report.status = 'success';
        emit(`✓ 全部完成 ${targets.length}/${targets.length} · 总用时 ${duration(Date.now() - startedAt.getTime())}`);
        return report;
    }
    catch (error) {
        report.status = options.signal?.aborted ? 'cancelled' : 'failed';
        report.error = redact(ctx, error instanceof Error ? error.message : String(error));
        if (current >= 0) {
            report.targets[current].status = report.status;
            report.targets[current].finishedAt = new Date().toISOString();
        }
        if (work) {
            if (options.keepWork && !targets.some(t => t.env === 'prod'))
                report.failedWork = work;
            else
                fs.rmSync(work, { recursive: true, force: true });
        }
        emit(`■ ${report.status === 'cancelled' ? '构建已取消' : '构建失败'} · 已完成 ${report.targets.filter(t => t.status === 'success').length}/${targets.length}`);
        throw new Error(`${report.error}\n构建报告: ${reportFile}${current >= 0 && report.targets[current].logFile ? '\n实时日志: ' + report.targets[current].logFile : ''}`);
    }
    finally {
        if (phaseHeartbeat)
            clearInterval(phaseHeartbeat);
        report.finishedAt = new Date().toISOString();
        report.elapsedMs = Date.now() - startedAt.getTime();
        try {
            saveReport();
        }
        finally {
            fs.closeSync(fd);
            fs.unlinkSync(lock);
        }
    }
}
