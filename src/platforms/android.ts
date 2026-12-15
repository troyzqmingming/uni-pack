import fs from 'node:fs';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { localPath, run, signing, treeFiles, writeJSON } from '../core.js';
import { androidBuildTools } from '../android-sdk.js';
import { tools } from '../toolchain.js';
import { validateAndroidBadging, validateAndroidCertificate } from '../validation.js';
import { commandEnv, copyNative, publishResource } from './shared.js';
import type { Artifact, Context, Target } from '../types.js';
export async function buildAndroid(ctx: Context, t: Target, work: string, offline = false): Promise<Artifact[]> {
    const bin = tools(ctx, [t.platform]), source = path.join(work, 'source'), native = path.join(work, 'android');
    const resource = await publishResource(ctx, t, work, 'app-android');
    const pluginRoot = path.join(source, 'unpackage/resources/app-android/uni_modules');
    if (!t.platformConfig.nativeProject && fs.existsSync(pluginRoot) && treeFiles(pluginRoot).some(f => f.endsWith('.kt')))
        throw new Error('发现生成的原生 UTS 插件；需使用已集成插件的 nativeProject，禁止静默遗漏');
    await copyNative(ctx, t, native);
    const assets = 'app/src/main/assets/apps';
    const resourceDestination = path.join(native, assets, t.dcloudAppid!);
    fs.rmSync(resourceDestination, { recursive: true, force: true });
    ctx.runtime?.stageChanged?.('复制 Android 应用资源');
    await fs.promises.cp(resource, resourceDestination, { recursive: true, filter: () => {
            ctx.runtime?.signal?.throwIfAborted();
            return true;
        } });
    let s = signing(ctx, t)!;
    let store: string;
    let signingEnv: NodeJS.ProcessEnv = {};
    if (s.type === 'demo') {
        store = fs.existsSync(path.join(ctx.root, '.offline/demo.keystore')) ? path.join(ctx.root, '.offline/demo.keystore') : path.join(ctx.root, '.pack/signing/demo.keystore');
        fs.mkdirSync(path.dirname(store), { recursive: true });
        if (!fs.existsSync(store)) {
            await run(ctx, path.join(bin.java, 'bin/keytool'), [
                '-genkeypair',
                '-keystore',
                store,
                '-storepass:env',
                'UNI_PACK_STORE_PASSWORD',
                '-keypass:env',
                'UNI_PACK_KEY_PASSWORD',
                '-alias',
                'demo',
                '-keyalg',
                'RSA',
                '-keysize',
                '2048',
                '-validity',
                '3650',
                '-dname',
                'CN=Local Packaging Demo,O=Demo,C=CN'
            ], { env: { UNI_PACK_STORE_PASSWORD: 'android', UNI_PACK_KEY_PASSWORD: 'android' } });
            fs.chmodSync(store, 0o600);
        }
        s = {
            type: 'demo',
            alias: 'demo',
            storePasswordEnv: 'UNI_PACK_STORE_PASSWORD',
            keyPasswordEnv: 'UNI_PACK_KEY_PASSWORD'
        };
        signingEnv = { UNI_PACK_STORE_PASSWORD: 'android', UNI_PACK_KEY_PASSWORD: 'android' };
    }
    else
        store = localPath(ctx, s.storeFile!);
    const buildTools = androidBuildTools(ctx, t);
    const config = {
        buildToolsVersion: path.basename(buildTools),
        sdkDirectory: bin.dcloudAndroidSdk,
        applicationId: t.applicationId,
        channels: [t.channel],
        appNames: { [t.channel]: t.appName },
        signing: { ...s, storeFile: store },
        demo: s.type === 'demo'
    };
    writeJSON(path.join(work, 'offline.android.json'), config, 0o600);
    fs.copyFileSync(path.join(source, ctx.config.sourceDir || '.', 'manifest.json'), path.join(work, 'manifest.json'));
    fs.writeFileSync(path.join(native, 'local.properties'), 'sdk.dir=' + bin.androidSdk + '\n');
    const gradleProps = path.join(native, 'gradle.properties');
    const previousProperties = fs.existsSync(gradleProps) ? fs.readFileSync(gradleProps, 'utf8') : '';
    fs.writeFileSync(gradleProps, previousProperties + '\norg.gradle.java.installations.fromEnv=UVUE_COMPILE_JAVA_HOME\norg.gradle.java.installations.auto-download=false\n');
    if (t.icon) {
        const iconDest = path.join(native, 'app/src/main/res/drawable');
        fs.mkdirSync(iconDest, { recursive: true });
        if (!t.icon.toLowerCase().endsWith('.png'))
            throw new Error('Android 自定义图标目前要求 PNG');
        fs.copyFileSync(localPath(ctx, t.icon), path.join(iconDest, 'uni_pack_icon.png'));
        const mf = path.join(native, 'app/src/main/AndroidManifest.xml');
        fs.writeFileSync(mf, fs.readFileSync(mf, 'utf8').replace('<application', '<application android:icon="@drawable/uni_pack_icon"'));
    }
    const init = path.join(work, 'uni-pack.init.gradle');
    fs.writeFileSync(init, `allprojects { p -> p.afterEvaluate { if (p.plugins.hasPlugin('com.android.application')) { def c = new groovy.json.JsonSlurper().parse(new File(System.getenv('UNI_PACK_CONFIG'))); p.android.buildToolsVersion = c.buildToolsVersion; p.android.defaultConfig.applicationId = c.applicationId; p.android.defaultConfig.versionCode = ${t.versionCode}; p.android.defaultConfig.versionName = '${t.versionName}'; p.android.defaultConfig.resValue 'string', 'app_name', c.appNames['${t.channel}']; p.android.defaultConfig.manifestPlaceholders += [channel:'${t.channel}',dcloudAppId:'${t.dcloudAppid}']; def s=p.android.signingConfigs.maybeCreate('uniPack'); s.storeFile=new File(c.signing.storeFile); s.storePassword=System.getenv(c.signing.storePasswordEnv); s.keyAlias=c.signing.alias; s.keyPassword=System.getenv(c.signing.keyPasswordEnv); p.android.buildTypes.release.signingConfig=s; p.android.productFlavors.all { it.applicationIdSuffix = ''; it.applicationId = c.applicationId; it.resValue 'string','app_name',c.appNames['${t.channel}'] } } } }\n`);
    const args = ['--no-daemon', '-p', native, '-I', init];
    if (offline)
        args.push('--offline');
    args.push(':app:assembleRelease');
    await run(ctx, bin.gradle, args, {
        env: { ...commandEnv(ctx, t), ...signingEnv, UNI_PACK_CONFIG: path.join(work, 'offline.android.json') },
        log: path.join(work, 'build.log'),
        stage: '编译 Android APK'
    });
    const apkFiles = treeFiles(path.join(native, 'app/build/outputs/apk')).filter(f => f.endsWith('.apk') && !f.includes('androidTest'));
    if (apkFiles.length !== 1)
        throw new Error(`预期一个 APK，实际 ${apkFiles.length}；请使用只生成目标变体的原生模板`);
    const apk = apkFiles[0];
    const signature = await run(ctx, path.join(buildTools, 'apksigner'), ['verify', '--print-certs', apk], { log: path.join(work, 'build.log'), stage: '校验 APK 签名' });
    const certificate = await run(ctx, path.join(bin.java, 'bin/keytool'), ['-exportcert', '-rfc', '-keystore', store, '-storepass:env', s.storePasswordEnv!, '-alias', s.alias!], { env: signingEnv, stage: '核对 APK 签名证书', stream: false, capture: 'stdout' });
    const expectedCertificate = new X509Certificate(certificate.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0] || certificate);
    validateAndroidCertificate(signature, expectedCertificate.fingerprint256);
    const badging = await run(ctx, path.join(buildTools, 'aapt2'), ['dump', 'badging', apk], { stage: '校验 APK 包名、名称和版本', stream: false });
    validateAndroidBadging(badging, t);
    const xml = await run(ctx, path.join(buildTools, 'aapt2'), ['dump', 'xmltree', apk, '--file', 'AndroidManifest.xml'], { stage: '校验 APK 渠道元数据', stream: false });
    if (!xml.includes('DCLOUD_CHANNEL') || !xml.includes(`"${t.channel}"`))
        throw new Error('APK 渠道元数据不符');
    const entries = await run(ctx, bin.unzip, ['-Z1', apk], { stage: '校验 APK 应用资源', stream: false });
    if (!entries.includes(`assets/apps/${t.dcloudAppid}/www/`))
        throw new Error('APK 缺少项目资源');
    return [
        {
            file: apk,
            kind: 'apk',
            signing: s.type === 'demo' ? 'demo' : 'release',
            verified: {
                applicationId: t.applicationId,
                appName: t.appName,
                versionCode: t.versionCode,
                channel: t.channel,
                certificateSHA256: signature.match(/SHA-256 digest: (.+)/)?.[1]
            }
        }
    ];
}
