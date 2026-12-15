import fs from 'node:fs';
import path from 'node:path';
import { localPath, readJSON, run, signing, treeFiles, writeJSON } from '../core.js';
import { harmonyBuildPlan, inspectHarmonyProfile, signHarmonyArchive } from '../signing/harmony.js';
import { requireFile, tools } from '../toolchain.js';
import { validateHarmonyMetadata } from '../validation.js';
import { commandEnv } from './shared.js';
import type { Artifact, Context, Target, HarmonyModuleMetadata } from '../types.js';
export async function buildHarmony(ctx: Context, t: Target, work: string): Promise<Artifact[]> {
    const bin = tools(ctx, [t.platform]), source = path.join(work, 'source');
    let native = path.join(work, 'harmony-native');
    writeJSON(path.join(source, '.hbuilderx/launch.json'), {
        version: '1.0',
        configurations: [{ type: 'uni-app:app-harmony', distPathDev: path.join(work, 'harmony-dev'), distPathBuild: native }]
    });
    const result = await run(ctx, bin.hbuilder, ['pack', 'app-harmony', '--project', source], { log: path.join(work, 'build.log'), env: commandEnv(ctx, t), stage: '导出鸿蒙原生工程' });
    if (!result.includes('安装包制作成功'))
        throw new Error('鸿蒙本地编译未确认成功: ' + result.slice(-1200));
    if (!fs.existsSync(path.join(native, 'AppScope/app.json5')))
        native = path.join(source, 'unpackage/dist/build/app-harmony');
    requireFile(path.join(native, 'AppScope/app.json5'), '本次编译生成的鸿蒙原生工程');
    ctx.runtime?.stageChanged?.('配置鸿蒙原生工程');
    const appFile = path.join(native, 'AppScope/app.json5');
    const app = readJSON(appFile);
    Object.assign(app.app, { bundleName: t.applicationId, versionName: t.versionName, versionCode: t.versionCode });
    writeJSON(appFile, app);
    for (const file of treeFiles(native).filter(f => /\/resources\/[^/]+\/element\/string.json$/.test(f))) {
        const strings = readJSON(file);
        for (const item of strings.string || [])
            if (['app_name', 'EntryAbility_label'].includes(item.name))
                item.value = t.appName;
        writeJSON(file, strings);
    }
    if (t.icon) {
        if (!t.icon.toLowerCase().endsWith('.png'))
            throw new Error('鸿蒙自定义图标目前要求 PNG');
        const icon = path.join(native, 'AppScope/resources/base/media/uni_pack_icon.png');
        fs.copyFileSync(localPath(ctx, t.icon), icon);
        app.app.icon = '$media:uni_pack_icon';
        writeJSON(appFile, app);
    }
    const s = signing(ctx, t), signed = s?.type === 'harmony';
    const profileInfo = signed ? inspectHarmonyProfile(ctx, t) : undefined;
    const plan = harmonyBuildPlan(t, profileInfo);
    // Hvigor expects IDE-encrypted passwords. Compile unsigned, then use its official SDK signer.
    const profileFile = path.join(native, 'build-profile.json5'), nativeProfile = readJSON(profileFile);
    nativeProfile.app.signingConfigs = [];
    for (const product of nativeProfile.app.products)
        delete product.signingConfig;
    writeJSON(profileFile, nativeProfile);
    const env = {
        ...commandEnv(ctx, t),
        DEVECO_SDK_HOME: path.join(bin.deveco, 'sdk'),
        JAVA_HOME: path.join(bin.deveco, 'jbr/Contents/Home')
    };
    await run(ctx, path.join(bin.deveco, 'tools/node/bin/node'), [path.join(bin.deveco, 'tools/hvigor/bin/hvigorw.js'), ...plan.args], {
        cwd: native,
        env,
        log: path.join(work, 'build.log'),
        stage: '编译鸿蒙 ' + plan.buildMode + ' 产物'
    });
    let files = treeFiles(path.join(native, 'entry/build', plan.product, 'outputs')).filter(f => f.endsWith('-unsigned.hap'));
    if (files.length !== 1)
        throw new Error('未找到唯一鸿蒙 HAP 产物');
    const signingJava = path.join(bin.deveco, 'jbr/Contents/Home/bin/java'), signingJar = path.join(bin.deveco, 'sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar');
    if (signed)
        files = [await signHarmonyArchive(ctx, t, work, files[0], signingJava, signingJar)];
    if (signed)
        await run(ctx, path.join(bin.deveco, 'jbr/Contents/Home/bin/java'), [
            '-jar',
            path.join(bin.deveco, 'sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar'),
            'verify-app',
            '-inFile',
            files[0],
            '-outCertChain',
            path.join(work, 'verified-cert.cer'),
            '-outProfile',
            path.join(work, 'verified-profile.p7b')
        ], { log: path.join(work, 'build.log'), stage: '校验鸿蒙 HAP 签名' });
    const metadata: HarmonyModuleMetadata = JSON.parse(await run(ctx, bin.unzip, ['-p', files[0], 'module.json'], { stage: '校验鸿蒙包名和版本', stream: false }));
    validateHarmonyMetadata(metadata, t, plan.buildMode);
    let apps = plan.buildMode === 'debug' ? [] : treeFiles(path.join(native, 'build/outputs/release')).filter(f => f.endsWith('-unsigned.app'));
    if (plan.buildMode === 'release' && apps.length !== 1)
        throw new Error('未找到唯一鸿蒙 APP 产物');
    if (signed && apps.length) {
        apps = [await signHarmonyArchive(ctx, t, work, apps[0], signingJava, signingJar)];
        await run(ctx, signingJava, [
            '-jar',
            signingJar,
            'verify-app',
            '-inFile',
            apps[0],
            '-outCertChain',
            path.join(work, 'verified-app-cert.cer'),
            '-outProfile',
            path.join(work, 'verified-app-profile.p7b')
        ], { log: path.join(work, 'build.log'), stage: '校验鸿蒙 APP 签名' });
    }
    return [...files, ...apps].map(file => ({
        file,
        kind: path.extname(file).slice(1),
        signing: profileInfo?.type || 'unsigned-simulator',
        verified: {
            applicationId: metadata.app.bundleName,
            versionName: metadata.app.versionName,
            versionCode: metadata.app.versionCode,
            buildMode: plan.buildMode,
            profileType: profileInfo?.type,
            allowedDeviceCount: profileInfo?.deviceCount
        }
    }));
}
