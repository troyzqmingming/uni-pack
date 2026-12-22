import fs from 'node:fs';
import type { EnvironmentPlan, EnvironmentVerification } from '../environment.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { artifactStem, outputDirectory, treeFiles, writeJSON, TOOL_VERSION } from '../core.js';
import { hashFile } from './provenance.js';
import type { Artifact, Context, Target } from '../types.js';
import type { CommandRecord } from '../runtime.js';
import type { ArtifactBuildReport, BuildProvenance, PublishedArtifact } from './types.js';
export function checkOutput(ctx: Context, target: Target, overwrite = false): void {
    const directory = outputDirectory(ctx, target);
    if (!fs.existsSync(directory))
        return;
    if (!overwrite)
        throw new Error(`产物已存在: ${directory}；需要覆盖时显式使用 --overwrite`);
    const reportFile = path.join(directory, 'build-report.json');
    if (!fs.existsSync(reportFile))
        throw new Error(`拒绝覆盖非 uni-pack 管理的目录: ${directory}`);
    const report = JSON.parse(fs.readFileSync(reportFile, 'utf8')) as ArtifactBuildReport;
    if (report.tool !== 'uni-pack' || report.platform !== target.platform || report.channel !== target.channel || report.env !== target.env || report.versionName !== target.versionName) {
        throw new Error('现有目录的构建报告与当前目标不匹配，拒绝覆盖');
    }
}
interface PublishOptions {
    environmentBinding?: EnvironmentPlan;
    environmentVerification?: EnvironmentVerification;
    id: string;
    timestamp: string;
    overwrite?: boolean;
    signal?: AbortSignal;
    stagedSourceSHA256: string;
    provenance: BuildProvenance;
    commands: CommandRecord[];
    checkpoint: () => Promise<void>;
}
/** Verify and assemble the replacement before touching the current output directory. */
export async function publishArtifacts(ctx: Context, target: Target, artifacts: Artifact[], options: PublishOptions): Promise<string> {
    checkOutput(ctx, target, options.overwrite);
    const destination = outputDirectory(ctx, target);
    const parent = path.dirname(destination);
    fs.mkdirSync(parent, { recursive: true });
    const pending = fs.mkdtempSync(path.join(parent, '.uni-pack-pending-'));
    try {
        const published: PublishedArtifact[] = [];
        for (const artifact of artifacts) {
            const stem = artifactStem(target, options.timestamp);
            const name = artifact.kind === 'directory' ? stem : `${stem}.${artifact.kind}`;
            const file = path.join(pending, name);
            await fs.promises.cp(artifact.file, file, {
                recursive: true,
                filter: () => {
                    options.signal?.throwIfAborted();
                    return true;
                },
            });
            const files = fs.statSync(file).isDirectory() ? treeFiles(file) : [file];
            const verifiedFiles = [];
            for (const entry of files) {
                verifiedFiles.push({
                    path: path.relative(pending, entry),
                    sha256: await hashFile(entry, options.signal),
                    bytes: fs.statSync(entry).size
                });
            }
            published.push({
                name,
                kind: artifact.kind,
                signing: artifact.signing,
                verified: artifact.verified,
                files: verifiedFiles
            });
        }
        const configHash = crypto.createHash('sha256').update(JSON.stringify({ framework: ctx.config.framework, compilerVersion: ctx.config.compilerVersion, ...target })).digest('hex');
        const report: ArtifactBuildReport = {
            tool: 'uni-pack',
            toolVersion: TOOL_VERSION,
            status: 'success',
            createdAt: new Date().toISOString(),
            buildTime: options.timestamp,
            timeZone: 'Asia/Shanghai',
            project: ctx.config.project,
            framework: ctx.config.framework,
            compilerVersion: ctx.config.compilerVersion,
            platform: target.platform,
            channel: target.channel,
            env: target.env,
            businessEnvironment: target.businessEnvironment,
            environmentBinding: options.environmentBinding,
            environmentVerification: options.environmentVerification,
            applicationId: target.applicationId,
            appid: target.appid,
            appName: target.appName,
            versionName: target.versionName,
            versionCode: target.versionCode,
            configHash,
            stagedSourceSHA256: options.stagedSourceSHA256,
            provenance: options.provenance,
            commands: options.commands,
            artifacts: published,
        };
        writeJSON(path.join(pending, 'build-report.json'), report);
        await options.checkpoint();
        const backup = destination + '.previous-' + options.id;
        if (fs.existsSync(destination))
            fs.renameSync(destination, backup);
        try {
            fs.renameSync(pending, destination);
        }
        catch (error) {
            if (fs.existsSync(backup))
                fs.renameSync(backup, destination);
            throw error;
        }
        if (fs.existsSync(backup))
            fs.rmSync(backup, { recursive: true });
        return destination;
    }
    finally {
        if (fs.existsSync(pending))
            fs.rmSync(pending, { recursive: true });
    }
}
