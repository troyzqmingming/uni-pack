import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildProcessEnv } from './runtime.js';
import { localPath, PACKAGE } from './core.js';
import { requireFile, tools } from './toolchain.js';
import type { Context, Target } from './types.js';

export interface AndroidNativePlan {
    root: string;
    module: string;
    sdk?: string;
    compileSdk?: number;
    javaVersion?: number;
    gradleVersion?: string;
    applicationClass?: string;
    activityClass?: string;
    applicationTheme?: string;
    activityTheme?: string;
    buildToolsVersion?: string;
    aars: string[];
}
const read = (file: string) => fs.readFileSync(file, 'utf8');
const fail = (message: string): never => { throw new Error(`Android SDK 适配失败: ${message}；请提供包含官方示例的完整 SDK，或配置 platforms.android.nativeProject`); };
const groovy = (value: string) => "'" + value.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

function requirements(root: string, module: string): Pick<AndroidNativePlan, 'compileSdk' | 'javaVersion' | 'gradleVersion' | 'buildToolsVersion'> {
    const script = read(path.join(root, module, 'build.gradle'));
    const catalogFile = path.join(root, 'gradle/libs.versions.toml');
    const catalog = fs.existsSync(catalogFile) ? read(catalogFile) : '';
    let compileSdk = script.match(/\bcompileSdk(?:Version)?\s*(?:=|\()?\s*(\d+)/)?.[1]
        || script.match(/\bcompileSdk\s*\{\s*version\s*=\s*release\((\d+)\)/)?.[1];
    const reference = script.match(/\bcompileSdk(?:Version)?\s*(?:=|\()?\s*libs\.versions\.([\w.]+)\.get\(/)?.[1];
    if (!compileSdk && reference) compileSdk = catalog.match(new RegExp('^\\s*' + reference.replace(/\./g, '[-_.]') + '\\s*=\\s*["\'](\\d+)["\']', 'm'))?.[1];
    const javaVersion = script.match(/JavaVersion\.VERSION_(?:1_)?(\d+)/)?.[1] || script.match(/JavaLanguageVersion\.of\((\d+)\)/)?.[1];
    const wrapper = path.join(root, 'gradle/wrapper/gradle-wrapper.properties');
    const gradleVersion = fs.existsSync(wrapper) ? read(wrapper).match(/gradle-(\d+(?:\.\d+)+(?:-[A-Za-z0-9.]+)?)-(?:all|bin)\.zip/)?.[1] : undefined;
    const buildToolsVersion = script.match(/\bbuildToolsVersion\s*(?:=|\()?\s*['"]([\d.]+)['"]/)?.[1];
    return { buildToolsVersion, compileSdk: compileSdk ? Number(compileSdk) : undefined, javaVersion: javaVersion ? Number(javaVersion) : undefined, gradleVersion };
}

/** Read the SDK's explicit runtime allowlist; never sweep all optional AARs into an app. */
function runtimeAars(script: string): string[] {
    const blocks = [...script.matchAll(/fileTree\s*\(([\s\S]*?)\)/g)].map(m => m[1]).filter(s => /SDK[/\\]+libs/.test(s));
    if (!blocks.length) return [];
    const names: string[] = [];
    for (const block of blocks) {
        const include = block.match(/include\s*:\s*\[([\s\S]*?)\]/)?.[1];
        if (!include) return [];
        const files = [...include.matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1]);
        if (!files.length || files.some(file => !/^[\w.-]+\.(aar|jar)$/.test(file))) return [];
        names.push(...files);
    }
    return [...new Set(names)];
}

export function androidNativePlan(ctx: Context, target: Pick<Target, 'platformConfig'>): AndroidNativePlan {
    if (target.platformConfig.nativeProject) {
        const root = localPath(ctx, target.platformConfig.nativeProject);
        requireFile(path.join(root, 'app/build.gradle'), 'Android 原生 app/build.gradle');
        return { root, module: 'app', aars: [], ...requirements(root, 'app') };
    }
    if (ctx.config.framework !== 'uni-app-x') fail('传统 uni-app 需要已集成 SDK 的 nativeProject');
    const sdk = tools(ctx, ['android']).dcloudAndroidSdk;
    if (!sdk) fail('请设置 UNIPACK_DCLOUD_ANDROID_SDK 或 UNIPACK_ANDROID_VAPOR_SDK');
    const root = path.join(sdk, 'xvnativeproject');
    if (!fs.existsSync(root)) fail(`缺少 ${root}`);
    requireFile(path.join(root, 'build.gradle'), 'SDK 根 build.gradle');
    requireFile(path.join(root, 'settings.gradle'), 'SDK settings.gradle');
    const candidates = fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).flatMap(entry => {
        const scriptFile = path.join(root, entry.name, 'build.gradle');
        const manifestFile = path.join(root, entry.name, 'src/main/AndroidManifest.xml');
        if (!fs.existsSync(scriptFile) || !fs.existsSync(manifestFile)) return [];
        const script = read(scriptFile), manifest = read(manifestFile);
        if (!/com\.android\.application|libs\.plugins\.android\.application/.test(script)) return [];
        const aars = runtimeAars(script);
        if (!aars.some(file => /^app-runtime.*\.aar$/.test(file))) return [];
        const applicationClass = manifest.match(/<application\b[^>]*android:name\s*=\s*['"](io\.dcloud\.[\w.$]+)['"]/)?.[1];
        const activityClass = manifest.match(/<activity\b[^>]*android:name\s*=\s*['"](io\.dcloud\.[\w.$]+)['"]/)?.[1];
        if (!applicationClass || !activityClass) return [];
        const theme = (element: string, className: string) => {
            const tag = [...manifest.matchAll(new RegExp('<' + element + '\\b[^>]*>', 'g'))].find(m => m[0].includes(className))?.[0];
            return tag?.match(/android:theme\s*=\s*['"](@[\w./:]+)['"]/)?.[1];
        };
        return [{ root, module: entry.name, sdk, aars, applicationClass, activityClass, applicationTheme: theme('application', applicationClass), activityTheme: theme('activity', activityClass), ...requirements(root, entry.name) }];
    });
    if (candidates.length !== 1) fail(`期望唯一的独立运行时示例，实际找到 ${candidates.length} 个（不接受通配符 AAR 清单）`);
    const plan = candidates[0];
    if (!plan.compileSdk) fail('无法读取示例 compileSdk');
    if (!plan.javaVersion) fail('无法读取示例 Java 语言等级');
    if (!plan.gradleVersion) fail('无法读取 SDK Gradle wrapper 版本');
    const nativeModules = [...read(path.join(root, plan.module, 'build.gradle')).matchAll(/\b(?:implementation|api|compileOnly|runtimeOnly)\s*\(?\s*project\(\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
    const unknownModules = nativeModules.filter(name => !/(?:demo|sample|test)/i.test(name));
    if (unknownModules.length) fail(`示例包含无法自动剔除的原生模块 ${unknownModules.join(', ')}`);

    for (const file of plan.aars) requireFile(path.join(sdk, 'SDK/libs', file), 'SDK 示例声明的运行时文件');
    // Plugin filenames are taken from the SDK root script, including future version suffixes.
    const rootScript = read(path.join(root, 'build.gradle'));
    for (const match of rootScript.matchAll(/['"]\.\.\/plugins\/([^'"]+\.jar)['"]/g))
        requireFile(path.join(sdk, 'plugins', match[1]), 'SDK Gradle 插件');
    return plan;
}

export function androidBuildTools(ctx: Context, target?: Target): string {
    const root = path.join(tools(ctx, ['android']).androidSdk, 'build-tools');
    const configured = process.env.UNIPACK_ANDROID_BUILD_TOOLS_VERSION ?? (target ? androidNativePlan(ctx, target).buildToolsVersion : undefined);
    if (configured !== undefined && !/^\d+\.\d+\.\d+$/.test(configured)) throw new Error('UNIPACK_ANDROID_BUILD_TOOLS_VERSION 必须是稳定版本号，例如 36.0.0');
    const versions = configured ? [configured] : fs.existsSync(root) ? fs.readdirSync(root).filter(v => /^\d+\.\d+\.\d+$/.test(v)) : [];
    versions.sort((a, b) => {
        const x = a.split('.').map(Number), y = b.split('.').map(Number);
        return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
    });
    const version = versions.find(v => ['apksigner', 'aapt2'].every(name => fs.existsSync(path.join(root, v, name))));
    if (!version) throw new Error('缺少完整 Android Build Tools（apksigner/aapt2）；请安装或设置 UNIPACK_ANDROID_BUILD_TOOLS_VERSION');
    return path.join(root, version);
}

export async function prepareAndroidNative(ctx: Context, target: Target, destination: string): Promise<AndroidNativePlan> {
    const plan = androidNativePlan(ctx, target);
    if (!plan.sdk) throw new Error('自定义原生工程应由 copyNative 直接复制');
    const signal = ctx.runtime?.signal;
    const copy = async (from: string, to: string) => {
        if (fs.existsSync(from)) await fs.promises.cp(from, to, { recursive: true, dereference: true, filter: file => {
            signal?.throwIfAborted();
            return !path.relative(from, file).split(path.sep).some(p => ['build', '.gradle', '.git', 'local.properties', 'gradle-daemon-jvm.properties'].includes(p));
        } });
    };
    fs.mkdirSync(path.join(destination, 'app/src/main'), { recursive: true });
    await copy(path.join(plan.root, 'gradle'), path.join(destination, 'gradle'));
    // SDK-specific resources are retained; business assets and demo source code are never copied.
    await copy(path.join(plan.root, plan.module, 'src/main/res'), path.join(destination, 'app/src/main/res'));
    const rewrite = (script: string) => script.replace(/(['"])(\.\.\/(?:\.\.\/)?(?:plugins|SDK\/libs)(?:\/[^'"\r\n]*)?)\1/g, (_all, _quote: string, value: string) => {
        const relative = value.replace(/^\.\.\/(?:\.\.\/)?/, '');
        return groovy(path.join(plan.sdk!, relative));
    });
    const sourceApp = read(path.join(plan.root, plan.module, 'build.gradle'));
    const rootScript = read(path.join(plan.root, 'build.gradle')).replace(/^\s*alias\((libs\.plugins\.[\w.]+)\)\s+apply\s+false\s*$/gm, (line, alias: string) => sourceApp.includes(alias) ? line : '');
    fs.writeFileSync(path.join(destination, 'build.gradle'), rewrite(rootScript));
    let settings = rewrite(read(path.join(plan.root, 'settings.gradle')));
    settings = settings.replace(/^\s*include\s*(?:\([^\n]*\)|[^\n]*)\s*$/gm, '').replace(/^\s*project\(['"][^'"]+['"]\)\.projectDir\s*=.*$/gm, '');
    fs.writeFileSync(path.join(destination, 'settings.gradle'), settings + "\ninclude ':app'\n");
    let app = rewrite(read(path.join(plan.root, plan.module, 'build.gradle')));
    app = app.replace(/^\s*(?:implementation|api|compileOnly|runtimeOnly)\s*\(?\s*project\([^\n]*\)?\s*$/gm, '');
    const config = "def uniPack = new groovy.json.JsonSlurper().parse(new File(System.getenv('UNI_PACK_CONFIG')))\n";
    app += '\n' + config + `android {\n    namespace uniPack.applicationId\n    buildToolsVersion uniPack.buildToolsVersion\n    buildFeatures { resValues true }\n    defaultConfig {\n        applicationId uniPack.applicationId\n        resValue 'string', 'app_name', uniPack.appNames.values().first()\n    }\n}\n`;
    fs.writeFileSync(path.join(destination, 'app/build.gradle'), app);
    const properties = path.join(plan.root, 'gradle.properties');
    fs.writeFileSync(path.join(destination, 'gradle.properties'), (fs.existsSync(properties) ? read(properties) : '') + '\norg.gradle.configuration-cache=false\n');
    // Read the manifest shell shipped with uni-pack; runtime entry classes come from the SDK itself.
    const shell = read(path.join(PACKAGE, 'templates/android/app/src/main/AndroidManifest.xml'));
    fs.writeFileSync(path.join(destination, 'app/src/main/AndroidManifest.xml'), shell.replaceAll('__UNIPACK_APPLICATION_CLASS__', plan.applicationClass!).replaceAll('__UNIPACK_ACTIVITY_CLASS__', plan.activityClass!).replaceAll('__UNIPACK_APPLICATION_THEME__', plan.applicationTheme ? `android:theme="${plan.applicationTheme}"` : '').replaceAll('__UNIPACK_ACTIVITY_THEME__', plan.activityTheme ? `android:theme="${plan.activityTheme}"` : ''));
    // Some SDKs do not provide an app_name; generated resValue supplies it.
    const strings = path.join(destination, 'app/src/main/res/values/strings.xml');
    if (fs.existsSync(strings)) fs.writeFileSync(strings, read(strings).replace(/<string\s+name=['"]app_name['"][^>]*>[\s\S]*?<\/string>/g, ''));
    signal?.throwIfAborted();
    return plan;
}

/** Offline Android builds must integrate the network AAR selected by the resource compiler. */
export function addAndroidNetworkModule(ctx: Context, target: Target, destination: string, resource: string): void {
    // Custom native projects own their SDK integration.
    if (target.platformConfig.nativeProject) return;
    const manifest = JSON.parse(read(path.join(resource, 'www/manifest.json')));
    const declarations = [manifest.modules, manifest.app?.distribute?.modules, manifest['app-android']?.distribute?.modules];
    if (!declarations.some(value => value && typeof value === 'object' && Object.hasOwn(value, 'uni-network'))) return;
    const sdk = tools(ctx, ['android']).dcloudAndroidSdk;
    if (!sdk) fail('网络模块缺少 Android SDK');
    const aar = path.join(sdk, 'SDK/libs/uni-network-release.aar');
    requireFile(aar, 'uni-network 网络模块');
    const file = path.join(destination, 'app/build.gradle');
    const script = read(file);
    fs.writeFileSync(file, script + '\n// Selected by the compiled application manifest.\ndependencies {\n    implementation files(' + groovy(aar) + ')\n    implementation \'com.squareup.okhttp3:okhttp:3.12.12\'\n}\n');
}

/** The SDK wrapper declares the Gradle release; the machine chooses where it is installed. */
export function checkAndroidGradle(ctx: Context, plan: AndroidNativePlan): void {
    if (!plan.gradleVersion) return;
    const bin = tools(ctx, ['android']);
    const result = spawnSync(bin.gradle, ['--version'], {
        env: buildProcessEnv(process.env, { JAVA_HOME: bin.java, GRADLE_USER_HOME: bin.gradleCache }),
        encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024
    });
    const actual = result.stdout?.match(/^Gradle (\S+)/m)?.[1];
    if (result.status !== 0 || actual !== plan.gradleVersion)
        throw new Error(`原生工程要求 Gradle ${plan.gradleVersion}，环境变量指定的 Gradle ${actual || '无法读取版本'}；请调整 UNIPACK_GRADLE_HOME / UNIPACK_GRADLE_BIN`);
}
