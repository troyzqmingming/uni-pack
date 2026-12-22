import fs from 'node:fs';
import path from 'node:path';
import type { Context } from './types.js';
/** Tool locations come exclusively from the invoking shell, never project files. */
export function envPath(...names: string[]): string {
    for (const name of names) {
        const value = process.env[name];
        if (value === undefined) continue;
        if (!value.trim() || !path.isAbsolute(value))
            throw new Error(`环境变量 ${name} 必须是非空绝对路径`);
        return path.normalize(value);
    }
    return '';
}
const under = (base: string, suffix: string) => base ? path.join(base, suffix) : '';
export function tools(ctx: Context, platforms?: string[]): Record<string, string> {
    const toolsRoot = () => envPath('UNIPACK_TOOLS_DIR');
    const cacheRoot = () => envPath('UNIPACK_CACHE_HOME');
    const sdkRoot = () => envPath('UNIPACK_UNI_APP_X_SDK_ROOT') || under(toolsRoot(), 'uni-app-x');
    const sdkDirectory = (platform = 'android') => {
        const direct = platform === 'ios' ? envPath('UNIPACK_DCLOUD_IOS_SDK') : envPath('UNIPACK_DCLOUD_ANDROID_SDK', 'UNIPACK_ANDROID_VAPOR_SDK');
        if (direct) return direct;
        const base = sdkRoot();
        if (!base || !/^[0-9]+\.[0-9]+(?:\.[0-9A-Za-z_-]+)*$/.test(ctx.config.compilerVersion)) return '';
        const versions = [ctx.config.compilerVersion, ctx.config.compilerVersion.split('.').slice(0, 2).join('.')];
        const candidates = versions.map(version => under(base, `${platform}/${version}`));
        return candidates.find(file => fs.existsSync(file)) || candidates[0];
    };
    const resolve: Record<string, () => string> = {
        hbuilder: () => envPath('UNIPACK_HBUILDER_CLI'),
        extensions: () => ctx.config.framework === 'uni-app-x' ? envPath('UNIPACK_HBUILDER_EXTENSIONS_HOME', 'HBUILDERV_EXTENSIONS_HOME') : '',
        androidSdk: () => envPath('UNIPACK_ANDROID_SDK_ROOT', 'ANDROID_SDK_ROOT', 'ANDROID_HOME') || under(toolsRoot(), 'android-sdk'),
        dcloudAndroidSdk: () => sdkDirectory(),
        dcloudIosSdk: () => sdkDirectory('ios'),
        gradle: () => envPath('UNIPACK_GRADLE_BIN') || under(envPath('UNIPACK_GRADLE_HOME', 'GRADLE_HOME') || under(toolsRoot(), 'gradle'), 'bin/gradle'),
        gradleCache: () => envPath('UNIPACK_GRADLE_USER_HOME', 'GRADLE_USER_HOME') || under(cacheRoot(), 'gradle'),
        androidUserHome: () => envPath('UNIPACK_ANDROID_USER_HOME', 'ANDROID_USER_HOME') || under(cacheRoot(), 'android-user'),
        java: () => envPath('UNIPACK_JAVA_HOME', 'JAVA_HOME'),
        compileJava: () => envPath('UNIPACK_COMPILE_JAVA_HOME'),
        deveco: () => envPath('UNIPACK_DEVECO_HOME'),
        xcodebuild: () => envPath('UNIPACK_XCODEBUILD'),
        xcrun: () => envPath('UNIPACK_XCRUN'),
        unzip: () => envPath('UNIPACK_UNZIP'),
        openssl: () => envPath('UNIPACK_OPENSSL'),
        plutil: () => envPath('UNIPACK_PLUTIL'),
        codesign: () => envPath('UNIPACK_CODESIGN'),
        security: () => envPath('UNIPACK_SECURITY'),
        iosProfiles: () => envPath('UNIPACK_IOS_PROFILES_HOME'),
    };
    const selected = new Set<string>();
    for (const platform of platforms || []) {
        if (ctx.config.framework === 'uni-app-x' || ['android', 'ios', 'harmony'].includes(platform))
            for (const name of ['hbuilder', 'extensions']) selected.add(name);
        const keys: Record<string, string[]> = {
            android: ['androidSdk', 'gradle', 'gradleCache', 'androidUserHome', 'java', 'compileJava', 'unzip', ...(ctx.config.framework === 'uni-app-x' ? ['dcloudAndroidSdk'] : [])],
            harmony: ['deveco', 'unzip', 'openssl'],
            ios: ['xcodebuild', 'xcrun', 'plutil', 'codesign', 'security', 'iosProfiles', 'unzip', 'dcloudIosSdk'],
        };
        for (const name of keys[platform] || []) selected.add(name);
    }
    return Object.fromEntries(Object.entries(resolve).map(([name, read]) => [name, !platforms || selected.has(name) ? read() : '']));
}
export function requireTools(bin: Record<string, string>, ...names: string[]): void {
    const variables: Record<string, string> = {
        hbuilder: 'UNIPACK_HBUILDER_CLI', extensions: 'UNIPACK_HBUILDER_EXTENSIONS_HOME',
        androidSdk: 'UNIPACK_ANDROID_SDK_ROOT 或 UNIPACK_TOOLS_DIR',
        dcloudAndroidSdk: 'UNIPACK_DCLOUD_ANDROID_SDK / UNIPACK_ANDROID_VAPOR_SDK 或 UNIPACK_UNI_APP_X_SDK_ROOT',
        gradle: 'UNIPACK_GRADLE_BIN / UNIPACK_GRADLE_HOME 或 UNIPACK_TOOLS_DIR',
        gradleCache: 'UNIPACK_GRADLE_USER_HOME 或 UNIPACK_CACHE_HOME',
        androidUserHome: 'UNIPACK_ANDROID_USER_HOME 或 UNIPACK_CACHE_HOME',
        java: 'UNIPACK_JAVA_HOME / JAVA_HOME', compileJava: 'UNIPACK_COMPILE_JAVA_HOME',
        deveco: 'UNIPACK_DEVECO_HOME', xcodebuild: 'UNIPACK_XCODEBUILD', xcrun: 'UNIPACK_XCRUN',
        unzip: 'UNIPACK_UNZIP',
        openssl: 'UNIPACK_OPENSSL', plutil: 'UNIPACK_PLUTIL', codesign: 'UNIPACK_CODESIGN',
        security: 'UNIPACK_SECURITY', iosProfiles: 'UNIPACK_IOS_PROFILES_HOME',
    };
    for (const name of names)
        if (!bin[name]) throw new Error(`缺少工具链环境变量: ${variables[name] || name}`);
}
export function requireFile(file: string, label: string): void {
    if (!file || !fs.existsSync(file))
        throw new Error(`缺少 ${label}: ${file || '(未配置)'}；请检查工具链环境变量或 packaging/ 项目配置`);
}
