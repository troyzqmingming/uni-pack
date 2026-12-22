import fs from 'node:fs';
import path from 'node:path';
import { merge, readJSON, writeJSON } from './core.js';
import type { Context, Target } from './types.js';
import { applyEnvironment } from './environment.js';
function workspaceCopyOptions(ctx: Context) {
    const excluded = new Set(['.git', '.offline', '.pack', 'unpackage', 'node_modules']);
    const src = ctx.root;
    return {
        recursive: true,
        dereference: true,
        filter: (file: string) => {
            ctx.runtime?.signal?.throwIfAborted();
            const parts = path.relative(src, file).split(path.sep);
            return !parts.some(p => excluded.has(p) || p === '.gradle' || p === 'oh_modules' || p === '.hvigor') &&
                parts[0] !== 'packaging' &&
                !path.resolve(file).startsWith(path.resolve(ctx.root, ctx.config.outputDir) + path.sep) &&
                path.resolve(file) !== path.resolve(ctx.root, ctx.config.outputDir) &&
                !/^(android|ios|harmony)[/\\].*[/\\]build(?:[/\\]|$)/.test(path.relative(src, file)) &&
                !/\.(keystore|jks|p12|p7b|cer|mobileprovision|pem)$/.test(file) && !['pack.local.json', 'pack.signing.env', 'offline.android.local.json'].includes(path.basename(file));
        }
    };
}
function finishWorkspace(ctx: Context, t: Target, work: string): void {
    const source = path.join(work, 'source');
    if (fs.existsSync(path.join(ctx.root, 'node_modules')))
        fs.symlinkSync(path.join(ctx.root, 'node_modules'), path.join(source, 'node_modules'), 'dir');
    applyEnvironment(ctx, t, source);
    const stageSrc = path.resolve(source, ctx.config.sourceDir || '.');
    const manifest = merge(readJSON(path.join(stageSrc, 'manifest.json')), t.manifest || {});
    manifest.name = t.appName;
    manifest.appid = t.dcloudAppid;
    manifest.versionName = t.versionName;
    manifest.versionCode = String(t.versionCode);
    if (t.platform.startsWith('mp-'))
        manifest[t.platform] = merge(manifest[t.platform], { appid: t.appid });
    if (t.platform === 'android') {
        manifest['app-android'] = merge(manifest['app-android'], { distribute: { packagename: t.applicationId } });
        if (manifest['app-plus'])
            manifest['app-plus'] = merge(manifest['app-plus'], { distribute: { android: { packagename: t.applicationId } } });
    }
    if (t.platform === 'ios') {
        manifest['app-ios'] = merge(manifest['app-ios'], { distribute: { appid: t.applicationId } });
        if (manifest['app-plus'])
            manifest['app-plus'] = merge(manifest['app-plus'], { distribute: { ios: { appid: t.applicationId } } });
    }
    if (t.platform === 'harmony')
        manifest['app-harmony'] = merge(manifest['app-harmony'], { distribute: { bundleName: t.applicationId } });
    writeJSON(path.join(stageSrc, 'manifest.json'), manifest);
    // Optional business import: config/uni-pack-env.(ts|uts). Contains only public values.
    const ext = ctx.config.framework === 'uni-app-x' ? 'uts' : 'ts';
    fs.mkdirSync(path.join(stageSrc, 'config'), { recursive: true });
    if (fs.existsSync(path.join(stageSrc, `config/uni-pack-env.${ext}`)))
        throw new Error('保留的环境模块路径 config/uni-pack-env 已存在，拒绝覆盖业务文件');
    fs.writeFileSync(path.join(stageSrc, `config/uni-pack-env.${ext}`), `export const packEnvironment = ${JSON.stringify({
        env: t.env,
        platform: t.platform,
        channel: t.channel,
        ...t.vars
    }, null, 2)};\n`);
}
export function makeWorkspace(ctx: Context, t: Target, work: string): void {
    fs.cpSync(ctx.root, path.join(work, 'source'), workspaceCopyOptions(ctx));
    finishWorkspace(ctx, t, work);
}
export async function makeWorkspaceAsync(ctx: Context, t: Target, work: string): Promise<void> {
    await fs.promises.cp(ctx.root, path.join(work, 'source'), workspaceCopyOptions(ctx));
    ctx.runtime?.signal?.throwIfAborted();
    finishWorkspace(ctx, t, work);
}
