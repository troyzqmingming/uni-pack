import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { merge, readJSON, sourceRoot } from './core.js';
import { tools } from './toolchain.js';
import type { Context, Target } from './types.js';

export const iosSimulator = (t: Target): boolean => t.env !== 'prod' && t.platformConfig.simulator !== false;
export function readPlist(ctx: Context, file: string): any {
    const text = fs.readFileSync(file, 'utf8');
    if (text.trimStart().startsWith('{')) return JSON.parse(text);
    return JSON.parse(execFileSync(tools(ctx, ['ios']).plutil, ['-convert', 'json', '-o', '-', file], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
}
export function iosSDK(ctx: Context, t: Target): string {
    const manifest = merge(readJSON(path.join(sourceRoot(ctx), 'manifest.json')), t.manifest || {});
    if (ctx.config.framework !== 'uni-app-x' || manifest['uni-app-x']?.vapor !== true)
        throw new Error('iOS 自动生成目前支持 uni-app x 蒸汽模式；其他模式请配置已集成 SDK 的 nativeProject');
    const sdk = tools(ctx, ['ios']).dcloudIosSdk;
    if (!sdk) throw new Error('缺少 iOS SDK：设置 UNIPACK_DCLOUD_IOS_SDK 或 UNIPACK_UNI_APP_X_SDK_ROOT');
    for (const file of ['SDK/ExtApiSrc/uni-form-index.swift', 'SDK/ExtApiSrc/UTSOC.mm', 'SDK/libs/DCloudUniappRuntime.xcframework/Info.plist'])
        if (!fs.existsSync(path.join(sdk, file))) throw new Error(`iOS SDK 结构不受支持或不完整：${path.join(sdk, file)}`);
    return sdk;
}

// Module names are capabilities, not SDK-version pins. Unknown modules fail closed.
const base = ['getAppAuthorizeSetting', 'getAppBaseInfo', 'getDeviceInfo', 'getSystemInfo', 'getSystemSetting', 'openAppAuthorizeSetting', 'prompt', 'rpx2px', 'storage', 'theme', 'getElementById', 'crash', 'privacy', 'dialogPage', 'event', 'exit', 'actionSheet', 'modal', 'form'];
const runtimeComponents = ['list-view', 'rich-text', 'swiper'];
const simple = ['previewImage', 'video', 'getProvider', 'network', 'getNetworkType', 'websocket', 'vibrate', 'clipboard', 'scanCode', 'arrayBufferToBase64', 'base64ToArrayBuffer', 'getBatteryInfo', 'accelerometer', 'gyroscope', 'compass', 'brightness', 'keepScreenOn', 'makePhoneCall', 'createRequestPermissionListener', 'getWindowInfo'];
export function moduleSources(sdk: string, manifest: any, resource: string): string[] {
    const declarations = manifest['app-ios']?.distribute?.modules || {};
    const other = manifest.modules || {};
    if (typeof declarations !== 'object' || Array.isArray(declarations) || typeof other !== 'object' || Array.isArray(other)) throw new Error('iOS modules 清单必须是对象');
    const modules = [...new Set([...Object.keys(declarations), ...Object.keys(other)])];
    for (const module of modules)
        if (!simple.map(v => 'uni-' + v).includes(module) && !base.map(v => 'uni-' + v).includes(module) && !runtimeComponents.map(v => 'uni-' + v).includes(module))
            throw new Error(`iOS 尚不支持自动集成模块 ${module}；请使用已集成该模块的 nativeProject`);
    if (fs.existsSync(path.join(resource, 'uni_modules')) && fs.readdirSync(path.join(resource, 'uni_modules')).length)
        throw new Error('iOS 首版不支持自动集成第三方 UTS 插件；请提供已集成插件的 nativeProject');
    const groups = [...base, ...modules.map(m => m.slice(4))];
    const available = fs.readdirSync(path.join(sdk, 'SDK/ExtApiSrc'));
    for (const module of modules.filter(m => !runtimeComponents.includes(m.slice(4)))) if (!available.some(f => f.startsWith(module + '-') && f.endsWith('.swift')))
        throw new Error(`iOS SDK 缺少模块源码：${module}`);
    const files = available.filter(f => f === 'UTSOC.mm' || groups.some(g => f.startsWith('uni-' + g + '-')) && f.endsWith('.swift'));
    // VDOM sources must never be compiled into a Vapor framework.
    return files.filter(f => !f.startsWith('uni-form-dom1-')).sort();
}
export interface IOSLibrary { name: string; source: string; dynamic: boolean; minimum: string }
function dynamicBinary(file: string): boolean {
    const b = fs.readFileSync(file);
    const offset = b.readUInt32BE(0) === 0xcafebabe ? b.readUInt32BE(16) : 0;
    if (b.subarray(offset, offset + 8).toString() === '!<arch>\n') return false;
    const magic = b.readUInt32BE(offset);
    if ([0xcffaedfe, 0xcefaedfe].includes(magic)) return b.readUInt32LE(offset + 12) === 6;
    if ([0xfeedfacf, 0xfeedface].includes(magic)) return b.readUInt32BE(offset + 12) === 6;
    throw new Error(`无法识别 iOS 库类型：${file}`);
}
export function sdkLibraries(ctx: Context, sdk: string, sources: string[], simulator: boolean): IOSLibrary[] {
    const root = path.join(sdk, 'SDK/libs');
    const names = new Set(['DCloudUniappRuntime', 'DCloudUTSFoundation', 'DCloudUniExtComponent', 'SDWebImage']);
    for (const source of sources) {
        const text = fs.readFileSync(path.join(sdk, 'SDK/ExtApiSrc', source), 'utf8');
        for (const m of text.matchAll(/\bimport\s+([A-Za-z][A-Za-z0-9_]*)/g))
            if (fs.existsSync(path.join(root, m[1] + '.xcframework')) || fs.existsSync(path.join(root, m[1] + '.framework'))) names.add(m[1]);
    }
    const libraries: IOSLibrary[] = [];
    for (const name of names) {
        let dir = path.join(root, name + '.framework');
        const xc = path.join(root, name + '.xcframework');
        if (fs.existsSync(xc)) {
            const info = readPlist(ctx, path.join(xc, 'Info.plist'));
            const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
            const slices = info.AvailableLibraries.filter((v: any) => v.SupportedPlatform === 'ios' && (v.SupportedPlatformVariant === 'simulator') === simulator && v.SupportedArchitectures?.includes(simulator ? arch : 'arm64'));
            if (slices.length !== 1) throw new Error(`${name} 缺少唯一 ${simulator ? '模拟器 ' + arch : '真机 arm64'} SDK 切片`);
            dir = path.join(xc, slices[0].LibraryIdentifier, slices[0].LibraryPath);
            if (!dir.startsWith(xc + path.sep) || !dir.endsWith('.framework')) throw new Error(`不支持的 SDK 库路径：${name}`);
        }
        if (!fs.existsSync(dir)) throw new Error(`iOS SDK 缺少依赖库 ${name}`);
        const info = readPlist(ctx, path.join(dir, 'Info.plist'));
        const binary = path.join(dir, name);
        const minimums = [info.MinimumOSVersion || '15.0'];
        const modules = path.join(dir, 'Modules', name + '.swiftmodule');
        if (fs.existsSync(modules)) for (const file of fs.readdirSync(modules).filter(f => f.endsWith('.swiftinterface'))) {
            const text = fs.readFileSync(path.join(modules, file), 'utf8');
            const version = text.match(/-target\s+\S+-apple-ios([\d.]+)/)?.[1];
            if (version) minimums.push(version);
        }
        libraries.push({ name, source: dir, dynamic: dynamicBinary(binary), minimum: maxVersion(minimums) });
    }
    return libraries;
}
export function maxVersion(versions: string[]): string {
    return [...versions].sort((a, b) => {
        const aa = a.split('.').map(Number), bb = b.split('.').map(Number);
        for (let i = 0; i < Math.max(aa.length, bb.length); i++) if ((aa[i] || 0) !== (bb[i] || 0)) return (aa[i] || 0) - (bb[i] || 0);
        return 0;
    }).at(-1)!;
}
