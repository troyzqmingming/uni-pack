import fs from 'node:fs';
import path from 'node:path';
import { run, signing, treeFiles, writeJSON } from '../core.js';
import { tools } from '../toolchain.js';
import { copyNative, publishResource } from './shared.js';
import type { Artifact, Context, Target } from '../types.js';
export async function buildIOS(ctx: Context, t: Target, work: string): Promise<Artifact[]> {
    const bin = tools(ctx, [t.platform]), native = path.join(work, 'ios-native'), p = t.platformConfig;
    const resource = await publishResource(ctx, t, work, 'app-ios');
    await copyNative(ctx, t, native);
    const resourceDirectory = path.resolve(native, p.resourceDirectory!);
    if (!resourceDirectory.startsWith(native + path.sep))
        throw new Error('iOS resourceDirectory 必须位于原生工程内');
    ctx.runtime?.stageChanged?.('复制 iOS 应用资源');
    await fs.promises.cp(resource, path.join(resourceDirectory, t.dcloudAppid!), { recursive: true, filter: () => {
            ctx.runtime?.signal?.throwIfAborted();
            return true;
        } });
    const s = signing(ctx, t), simulator = p.simulator && t.env !== 'prod';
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
        `INFOPLIST_KEY_CFBundleDisplayName=${t.appName}`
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
        await verifyIOS(ctx, t, apps[0]);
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
    await verifyIOS(ctx, t, app);
    await run(ctx, bin.codesign, ['--verify', '--deep', '--strict', app]);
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
async function verifyIOS(ctx: Context, t: Target, app: string): Promise<void> {
    const info = JSON.parse(await run(ctx, tools(ctx, [t.platform]).plutil, ['-convert', 'json', '-o', '-', path.join(app, 'Info.plist')], { stage: '校验 iOS 应用信息', stream: false }));
    if (info.CFBundleIdentifier !== t.applicationId || String(info.CFBundleVersion) !== String(t.versionCode) || (info.CFBundleDisplayName || info.CFBundleName) !== t.appName)
        throw new Error('iOS 应用标识/名称/版本与配置不符；请检查原生模板的 Info.plist 构建变量');
}
