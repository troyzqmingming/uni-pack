import type { Target, HarmonyModuleMetadata } from './types.js';
export function validateAndroidBadging(text: string, target: Target): void {
    for (const [pattern, expected, name] of [
        [/^package: name='([^']+)'/m, target.applicationId, '包名'],
        [/^application-label:'([^']+)'/m, target.appName, '名称'],
        [/versionCode='([^']+)'/, String(target.versionCode), '版本号'],
        [/versionName='([^']+)'/, target.versionName, '版本名']
    ] as const) {
        if (text.match(pattern)?.[1] !== expected)
            throw new Error(`APK ${name}与配置不符`);
    }
}
export function validateHarmonyMetadata(metadata: Partial<HarmonyModuleMetadata>, target: Target, buildMode: string): void {
    if (metadata.app?.bundleName !== target.applicationId || metadata.app?.versionCode !== target.versionCode || metadata.app?.versionName !== target.versionName)
        throw new Error('鸿蒙包名/版本与配置不符');
    if (buildMode === 'debug' && metadata.app!.debug !== true)
        throw new Error('鸿蒙 dev 产物缺少 debug 标记');
    if (buildMode === 'release' && metadata.app!.debug === true)
        throw new Error('鸿蒙 prod 产物仍有 debug 标记');
}
export function validateAndroidCertificate(output: string, expectedFingerprint: string): void {
    const fingerprints = [...output.matchAll(/Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9:]+)/g)].map(m => m[1].replace(/:/g, '').toLowerCase());
    if (fingerprints.length !== 1 || fingerprints[0] !== expectedFingerprint.replace(/:/g, '').toLowerCase())
        throw new Error('APK 签名证书与选定 keystore 不匹配');
}
