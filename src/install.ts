import fs from 'node:fs';
import path from 'node:path';
import { run } from './core.js';
import { requireFile, requireTools, tools } from './toolchain.js';
import type { Context } from './types.js';
export async function install(ctx: Context, artifact: string, device: string): Promise<void> {
    if (!device)
        throw new Error('安装必须显式指定 --device');
    requireFile(artifact, '安装产物');
    const platform = artifact.endsWith('.apk') ? 'android' : artifact.endsWith('.hap') ? 'harmony' : 'ios';
    const bin = tools(ctx, [platform]);
    if (artifact.endsWith('.apk')) {
        requireTools(bin, 'androidSdk');
        const text = await run(ctx, path.join(bin.androidSdk, 'platform-tools/adb'), ['-s', device, 'install', '-r', artifact]);
        if (!/Success/.test(text))
            throw new Error('ADB 未确认安装成功: ' + text);
    }
    else if (artifact.endsWith('.hap')) {
        requireTools(bin, 'deveco', 'unzip');
        const hdc = path.join(bin.deveco, 'sdk/default/openharmony/toolchains/hdc');
        const devices = await run(ctx, hdc, ['list', 'targets']);
        if (!devices.split(/\s+/).includes(device))
            throw new Error('鸿蒙设备未连接: ' + device);
        const installed = await run(ctx, hdc, ['-t', device, 'install', '-r', artifact]);
        if (/fail|error/i.test(installed) || !/success/i.test(installed))
            throw new Error('HDC 未确认安装成功: ' + installed);
        const meta = JSON.parse(await run(ctx, bin.unzip, ['-p', artifact, 'module.json']));
        const bundle = meta.app.bundleName;
        const ability = meta.module.mainElement || 'EntryAbility';
        try {
            await run(ctx, hdc, ['-t', device, 'shell', 'aa', 'force-stop', bundle]);
        }
        catch { }
        const started = await run(ctx, hdc, ['-t', device, 'shell', 'aa', 'start', '-a', ability, '-b', bundle]);
        if (!/success/i.test(started) || /fail|error/i.test(started))
            throw new Error('鸿蒙应用启动未成功: ' + started);
    }
    else if (artifact.endsWith('.app') && fs.statSync(artifact).isDirectory()) {
        requireTools(bin, 'xcrun');
        await run(ctx, bin.xcrun, ['simctl', 'install', device, artifact]);
    }
    else
        throw new Error('仅支持 APK、HAP 或 iOS 模拟器 APP 安装；IPA 使用对应发布/设备工具');
}
