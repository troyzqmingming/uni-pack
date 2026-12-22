import fs from 'node:fs';
import path from 'node:path';
import { run, signing, treeFiles, writeJSON } from '../core.js';
import { tools } from '../toolchain.js';
import { publishResource } from './shared.js';
import { prepareIOSNative } from '../ios-project.js';
import { iosSimulator } from '../ios-sdk.js';
import { iosRuntimeDependencies } from '../validation.js';
import type { Artifact, Context, Target } from '../types.js';
export async function buildIOS(ctx: Context, t: Target, work: string): Promise<Artifact[]> {
    const bin = tools(ctx, [t.platform]), native = path.join(work, 'ios-native');
    const resource = await publishResource(ctx, t, work, 'app-ios');
    const p = await prepareIOSNative(ctx, t, native, resource);
    const s = signing(ctx, t), simulator = iosSimulator(t);
    // SDK templates must reference these values rather than hard-coding identity in Info.plist.
    const selector = p.workspace ? ['-workspace', path.join(native, p.workspace)] : ['-project', path.join(native, p.project!)];
    const common = [
        ...selector,
        '-scheme',
        p.scheme!,
        '-configuration',
        'Release',
        `PRODUCT_BUNDLE_IDENTIFIER=${t.applicationId}`,
        `MARKETING_VERSION=${t.versionName}`,
        `CURRENT_PROJECT_VERSION=${t.versionCode}`,
        `INFOPLIST_KEY_CFBundleDisplayName=${t.appName}`,
        `UNIPACK_APP_NAME=${t.appName}`, `UNIPACK_BUNDLE_ID=${t.applicationId}`,
        `UNIPACK_DCLOUD_APP_ID=${t.dcloudAppid}`, `UNIPACK_CHANNEL=${t.channel}`,
        `UNIPACK_RUNTIME_VERSION=${ctx.config.compilerVersion.split('.').slice(0, 2).join('.')}`
    ];
    const derived = path.join(work, 'derived');
    if (simulator) {
        await run(ctx, bin.xcodebuild, [
            ...common,
            '-sdk',
            'iphonesimulator',
            '-destination',
            'generic/platform=iOS Simulator',
            '-derivedDataPath',
            derived,
            'CODE_SIGNING_ALLOWED=NO',
            'build'
        ], { cwd: native, log: path.join(work, 'build.log'), stage: '编译 iOS 模拟器应用' });
        const products = path.join(derived, 'Build/Products/Release-iphonesimulator');
        const apps = fs.readdirSync(products).filter(f => f.endsWith('.app')).map(f => path.join(products, f));
        if (apps.length !== 1)
            throw new Error('未找到唯一 iOS 模拟器 APP');
        await verifyIOS(ctx, t, apps[0], p.managed);
        return [
            {
                file: apps[0],
                kind: 'app',
                signing: 'unsigned-simulator',
                verified: { applicationId: t.applicationId, versionCode: t.versionCode }
            }
        ];
    }
    const archive = path.join(work, 'app.xcarchive');
    await run(ctx, bin.xcodebuild, [
        ...common,
        '-sdk',
        'iphoneos',
        '-destination',
        'generic/platform=iOS',
        '-archivePath',
        archive,
        `DEVELOPMENT_TEAM=${s!.teamId}`,
        `CODE_SIGN_IDENTITY=${s!.identity}`,
        `PROVISIONING_PROFILE_SPECIFIER=${s!.provisioningProfile}`,
        'CODE_SIGN_STYLE=Manual',
        'archive'
    ], { cwd: native, log: path.join(work, 'build.log'), stage: '归档 iOS 发布应用' });
    const exportPlist = path.join(work, 'ExportOptions.plist'), exportDir = path.join(work, 'exported');
    const opts = {
        method: s!.exportMethod || 'app-store-connect',
        teamID: s!.teamId,
        signingStyle: 'manual',
        signingCertificate: s!.identity,
        provisioningProfiles: { [t.applicationId!]: s!.provisioningProfile }
    };
    writeJSON(exportPlist + '.json', opts);
    await run(ctx, tools(ctx, [t.platform]).plutil, ['-convert', 'xml1', '-o', exportPlist, exportPlist + '.json']);
    await run(ctx, bin.xcodebuild, ['-exportArchive', '-archivePath', archive, '-exportOptionsPlist', exportPlist, '-exportPath', exportDir], { log: path.join(work, 'build.log'), stage: '导出 iOS IPA' });
    const ipas = treeFiles(exportDir).filter(f => f.endsWith('.ipa'));
    if (ipas.length !== 1)
        throw new Error('未找到唯一 IPA');
    const apps = fs.readdirSync(path.join(archive, 'Products/Applications')).filter(f => f.endsWith('.app'));
    if (apps.length !== 1)
        throw new Error('归档中没有唯一应用');
    const app = path.join(archive, 'Products/Applications', apps[0]);
    await verifyIOS(ctx, t, app, p.managed);
    await run(ctx, bin.codesign, ['--verify', '--deep', '--strict', app]);
    const unpacked = path.join(work, 'verify-ipa');
    await run(ctx, bin.unzip, ['-q', ipas[0], '-d', unpacked], { stage: '校验最终 IPA' });
    const payload = path.join(unpacked, 'Payload');
    const finalApps = fs.readdirSync(payload).filter(f => f.endsWith('.app'));
    if (finalApps.length !== 1) throw new Error('IPA 中没有唯一应用');
    await verifyIOS(ctx, t, path.join(payload, finalApps[0]), p.managed);
    await run(ctx, bin.codesign, ['--verify', '--deep', '--strict', path.join(payload, finalApps[0])]);
    return [
        {
            file: ipas[0],
            kind: 'ipa',
            signing: 'release',
            verified: { applicationId: t.applicationId, versionCode: t.versionCode }
        },
        {
            file: archive,
            kind: 'xcarchive',
            signing: 'release',
            verified: { applicationId: t.applicationId }
        }
    ];
}
async function verifyIOS(ctx: Context, t: Target, app: string, managed: boolean): Promise<void> {
    const info = JSON.parse(await run(ctx, tools(ctx, [t.platform]).plutil, ['-convert', 'json', '-o', '-', path.join(app, 'Info.plist')], { stage: '校验 iOS 应用信息', stream: false }));
    if (info.CFBundleIdentifier !== t.applicationId || String(info.CFBundleVersion) !== String(t.versionCode) || info.CFBundleShortVersionString !== t.versionName || (info.CFBundleDisplayName || info.CFBundleName) !== t.appName)
        throw new Error('iOS 应用标识/名称/版本与配置不符；请检查原生模板的 Info.plist 构建变量');
    if (managed && info['uniapp-x']?.appid !== t.dcloudAppid) throw new Error('iOS SDK 启动 AppID 与打包资源不符');
    const binaries = [path.join(app, info.CFBundleExecutable || 'UniPack')];
    const frameworks = path.join(app, 'Frameworks');
    if (fs.existsSync(frameworks)) for (const file of fs.readdirSync(frameworks).filter(f => f.endsWith('.framework'))) binaries.push(path.join(frameworks, file, path.basename(file, '.framework')));
    for (const binary of binaries.filter(f => fs.existsSync(f))) {
        const output = await run(ctx, tools(ctx, ['ios']).xcrun, ['otool', '-L', binary], { stream: false, capture: 'stdout', stage: '校验 iOS 动态库加载路径' });
        for (const relative of iosRuntimeDependencies(output)) if (!fs.existsSync(path.join(frameworks, relative))) throw new Error(`iOS 安装包缺少运行时依赖：${relative}`);
    }
}
