import fs from 'node:fs';
import path from 'node:path';
import { localPath, run } from '../core.js';
import { requireFile, tools } from '../toolchain.js';
import { prepareAndroidNative } from '../android-sdk.js';
import type { Context, Target } from '../types.js';
export function commandEnv(ctx: Context, t: Target): NodeJS.ProcessEnv {
    const bin = tools(ctx, [t.platform]);
    return {
        JAVA_HOME: bin.java,
        ANDROID_HOME: bin.androidSdk,
        ANDROID_SDK_ROOT: bin.androidSdk,
        ANDROID_USER_HOME: bin.androidUserHome,
        GRADLE_USER_HOME: bin.gradleCache,
        UVUE_COMPILE_JAVA_HOME: bin.compileJava,
        UNI_PACK_ENV: t.env,
        UNI_PACK_PLATFORM: t.platform,
        UNI_PACK_CHANNEL: t.channel,
        ...Object.fromEntries(Object.entries(t.vars).map(([k, v]) => ['UNI_PACK_' + k, String(v)])),
        ...(t.businessEnvironment ? { UNI_PACK_BUSINESS_ENV: t.businessEnvironment } : {})
    };
}
export async function publishResource(ctx: Context, t: Target, work: string, platform: string): Promise<string> {
    const source = path.join(work, 'source');
    await run(ctx, tools(ctx, [t.platform]).hbuilder, ['project', 'open', '--path', source], { log: path.join(work, 'build.log'), stage: '打开暂存工程' });
    const result = await run(ctx, tools(ctx, [t.platform]).hbuilder, ['publish', platform, '--type', 'appResource', '--project', source], { log: path.join(work, 'build.log'), env: commandEnv(ctx, t), stage: '导出 ' + platform + ' 应用资源' });
    if (!/导出.*成功|export.*success/i.test(result))
        throw new Error(`HBuilder 资源导出未确认成功；禁止复用旧资源。${result.slice(-1200)}`);
    const dir = path.join(source, 'unpackage/resources', platform, t.dcloudAppid!);
    requireFile(dir, '刚导出的应用资源');
    return dir;
}
export async function copyNative(ctx: Context, t: Target, dest: string): Promise<void> {
    ctx.runtime?.stageChanged?.('准备原生工程');
    if (t.platform === 'android' && !t.platformConfig.nativeProject) {
        await prepareAndroidNative(ctx, t, dest);
        return;
    }
    if (!t.platformConfig.nativeProject) throw new Error('此平台需要配置 nativeProject');
    const src = localPath(ctx, t.platformConfig.nativeProject);
    await fs.promises.cp(src, dest, {
        recursive: true,
        dereference: true,
        filter: f => {
            ctx.runtime?.signal?.throwIfAborted();
            return !path.relative(src, f).split(path.sep).some(p => ['build', '.gradle', 'oh_modules', '.hvigor'].includes(p));
        }
    });
}
