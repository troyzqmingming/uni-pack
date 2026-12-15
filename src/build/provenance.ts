import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { hash, treeFiles } from '../core.js';
import { androidNativePlan } from '../android-sdk.js';
import { tools } from '../toolchain.js';
import type { Context } from '../types.js';
import type { BuildProvenance } from './types.js';
export function provenance(ctx: Context, platforms?: string[]): BuildProvenance {
    const git = (args: string[]) => spawnSync('git', ['-C', ctx.root, ...args], { encoding: 'utf8', timeout: 3000, maxBuffer: 1024 * 1024 });
    const revision = git(['rev-parse', 'HEAD']);
    const status = revision.status === 0 ? git(['status', '--porcelain', '--untracked-files=normal', '--', '.']) : undefined;
    const paths = tools(ctx, platforms), executables = {
        hbuilder: paths.hbuilder,
        gradle: paths.gradle,
        java: paths.java ? path.join(paths.java, 'bin/java') : '',
        compileJava: paths.compileJava ? path.join(paths.compileJava, 'bin/javac') : '',
        hvigor: paths.deveco ? path.join(paths.deveco, 'tools/hvigor/bin/hvigorw.js') : ''
    };
    const executableSHA256 = Object.fromEntries(Object.entries(executables).flatMap(([name, file]) => {
        try {
            return fs.statSync(file).isFile() ? [[name, hash(file)]] : [];
        }
        catch {
            return [];
        }
    }));
    const android = platforms?.includes('android') && ctx.config.platforms.android
        ? androidNativePlan(ctx, { platformConfig: ctx.config.platforms.android }) : undefined;
    const androidNative = android ? {
        templateRoot: android.root,
        module: android.module,
        compileSdk: android.compileSdk,
        javaVersion: android.javaVersion,
        gradleVersion: android.gradleVersion,
        runtimeFiles: android.aars,
        templateSHA256: Object.fromEntries(['build.gradle', 'settings.gradle', 'gradle/libs.versions.toml', `${android.module}/build.gradle`, `${android.module}/src/main/AndroidManifest.xml`].flatMap(relative => {
            const file = path.join(android.root, relative);
            return fs.existsSync(file) && fs.statSync(file).isFile() ? [[relative, hash(file)]] : [];
        }))
    } : undefined;
    return {
        source: {
            revision: revision.status === 0 ? revision.stdout.trim() : null,
            dirty: status?.status === 0 ? Boolean(status.stdout.trim()) : null
        },
        host: { node: process.version, platform: process.platform, arch: process.arch },
        toolchain: { compilerVersion: ctx.config.compilerVersion, paths, executableSHA256, androidNative }
    };
}
export async function hashFile(file: string, signal?: AbortSignal): Promise<string> {
    const digest = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file, { signal }))
        digest.update(chunk);
    return digest.digest('hex');
}
export async function stagedHash(source: string, signal?: AbortSignal): Promise<string> {
    const digest = crypto.createHash('sha256');
    for (const file of treeFiles(source).sort())
        digest.update(path.relative(source, file) + '\0' + await hashFile(file, signal) + '\n');
    return digest.digest('hex');
}
