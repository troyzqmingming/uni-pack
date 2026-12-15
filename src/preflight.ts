import fs from 'node:fs';
import path from 'node:path';
import { localPath, readJSON, secret, signing, sourceRoot, supported } from './core.js';
import { inspectHarmonyProfile } from './signing/harmony.js';
import { requireFile, requireTools, tools } from './toolchain.js';
import { androidNativePlan, androidBuildTools, checkAndroidGradle } from './android-sdk.js';
import type { Context, Target } from './types.js';
function versionPin(ctx: Context, t: Target): void {
    const bin = tools(ctx, [t.platform]);
    if (ctx.config.framework === 'uni-app-x') requireTools(bin, 'extensions');
    const extensions = bin.extensions;
    const actual = ctx.config.framework === 'uni-app-x'
        ? path.join(extensions, `dcloud.hbuilderx-uniapp-sdk-${ctx.config.compilerVersion}`) : undefined;
    if (actual && !fs.existsSync(actual))
        throw new Error(`未安装匹配的 HBuilderV 编译器 ${ctx.config.compilerVersion}；请先在 HBuilder 中安装`);
}
function checkSigning(ctx: Context, t: Target): void {
    if (!['android', 'ios', 'harmony'].includes(t.platform))
        return;
    if (t.platform === 'ios' && t.platformConfig.simulator && t.env !== 'prod')
        return;
    const s = signing(ctx, t);
    if (t.platform === 'harmony' && t.env !== 'prod' && (!t.signing || s?.type === 'demo'))
        return;
    if (!s)
        throw new Error(`${t.platform}/${t.channel} 缺少本机签名配置: ${t.signing || '(未配置)'}`);
    if (s.type === 'demo') {
        if (t.env === 'prod')
            throw new Error('生产环境禁止 Demo 签名');
        if (t.platform !== 'android')
            throw new Error('此平台不能使用 Android Demo 签名');
        return;
    }
    if (s.type !== t.platform)
        throw new Error(`签名类型 ${s.type} 与平台 ${t.platform} 不匹配`);
    if (s.type === 'android' || s.type === 'harmony') {
        if (!s.storeFile || !s.alias)
            throw new Error('签名缺少 storeFile/alias');
        requireFile(localPath(ctx, s.storeFile), '签名密钥库');
    }
    if (s.type === 'harmony') {
        if (!s.profile || !s.certificate)
            throw new Error('鸿蒙签名缺少 profile/certificate');
        requireFile(localPath(ctx, s.profile!), '鸿蒙 Profile');
        requireFile(localPath(ctx, s.certificate!), '鸿蒙证书');
        inspectHarmonyProfile(ctx, t);
    }
    if (s.type === 'android' || s.type === 'harmony') {
        secret(ctx, s.storePasswordEnv);
        secret(ctx, s.keyPasswordEnv);
    }
    if (s.type === 'ios' && (!s.teamId || !s.identity || !s.provisioningProfile))
        throw new Error('iOS 签名缺少 teamId/identity/provisioningProfile');
}
export function doctor(ctx: Context, t: Target, withSigning = true): void {
    supported(ctx, t.platform);
    const bin = tools(ctx, [t.platform]);
    requireFile(path.join(sourceRoot(ctx), 'manifest.json'), '工程 manifest.json');
    if (['android', 'ios', 'harmony'].includes(t.platform)) {
        requireTools(bin, 'unzip');
        requireFile(bin.unzip, 'unzip');
    }
    if (ctx.config.framework === 'uni-app-x' || ['android', 'ios', 'harmony'].includes(t.platform)) {
        requireTools(bin, 'hbuilder');
        requireFile(bin.hbuilder, 'HBuilder CLI');
        versionPin(ctx, t);
    }
    if (t.icon) {
        requireFile(localPath(ctx, t.icon), '应用图标');
        if (!['android', 'harmony'].includes(t.platform))
            throw new Error('icon 自动注入目前适用于 Android/鸿蒙；iOS 图标请在原生 asset catalog 中设置，小程序图标在对应平台后台设置');
    }
    if (t.platform === 'android') {
        requireTools(bin, 'gradle', 'java', 'compileJava', 'androidSdk', 'gradleCache', 'androidUserHome');
        for (const [file, name] of [
            [bin.gradle, 'Gradle'],
            [path.join(bin.java, 'bin/java'), 'Java'],
            [path.join(bin.java, 'bin/keytool'), 'keytool'],
            [path.join(bin.compileJava, 'bin/javac'), 'javac'],
            [path.join(bin.compileJava, 'bin/jlink'), 'jlink'],
        ])
            requireFile(file, name);
        const native = androidNativePlan(ctx, t);
        if (native.compileSdk) requireFile(path.join(bin.androidSdk, `platforms/android-${native.compileSdk}/android.jar`), `Android API ${native.compileSdk}（原生工程声明）`);
        androidBuildTools(ctx, t);
        checkAndroidGradle(ctx, native);
        if (native.javaVersion) {
            const release = path.join(bin.compileJava, 'release');
            requireFile(release, '编译 JDK release 元数据');
            const version = fs.readFileSync(release, 'utf8').match(/JAVA_VERSION="(?:1\.)?(\d+)/)?.[1];
            if (!version || Number(version) < native.javaVersion)
                throw new Error(`SDK 原生工程要求编译 JDK >= ${native.javaVersion}，当前 ${version || '无法识别'}`);
        }
    }
    else if (t.platform === 'harmony') {
        requireTools(bin, 'deveco');
        for (const file of [
            'tools/node/bin/node',
            'tools/hvigor/bin/hvigorw.js',
            'sdk/default/openharmony/toolchains/hdc',
            'jbr/Contents/Home/bin/java',
            'sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar'
        ])
            requireFile(path.join(bin.deveco, file), 'DevEco 工具');
    }
    else if (t.platform === 'ios') {
        requireTools(bin, 'xcodebuild', 'plutil');
        requireFile(bin.plutil, 'plutil');
        if (!(t.platformConfig.simulator && t.env !== 'prod')) {
            requireTools(bin, 'codesign');
            requireFile(bin.codesign, 'codesign');
        }
        requireFile(bin.xcodebuild, 'Xcode');
        if (!t.platformConfig.nativeProject || !t.platformConfig.scheme || !t.platformConfig.resourceDirectory)
            throw new Error('iOS 离线打包需配置已集成对应 SDK 的 nativeProject、scheme、resourceDirectory');
        if (!t.platformConfig.project && !t.platformConfig.workspace)
            throw new Error('iOS 需配置原生 project 或 workspace 相对路径');
    }
    else if (ctx.config.framework === 'uni-app') {
        requireFile(path.join(ctx.root, 'node_modules/@dcloudio/vite-plugin-uni/package.json'), '工程官方 Vite 编译器依赖（先安装工程依赖）');
        const p = readJSON(path.join(ctx.root, 'node_modules/@dcloudio/vite-plugin-uni/package.json'));
        if (p.version !== ctx.config.compilerVersion)
            throw new Error(`Vite 编译器版本不匹配: ${p.version} != ${ctx.config.compilerVersion}`);
    }
    if (t.platformConfig.nativeProject)
        requireFile(localPath(ctx, t.platformConfig.nativeProject), '原生工程');
    if (withSigning)
        checkSigning(ctx, t);
}
