import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { localPath, signing, secret, run } from '../core.js';
import { requireTools, requireFile, tools } from '../toolchain.js';
import type { Context, Target } from '../types.js';
export interface HarmonyProfile {
    type: string;
    'bundle-info'?: {
        'bundle-name'?: string;
        'development-certificate'?: string;
        'distribution-certificate'?: string;
    };
    'debug-info'?: {
        'device-ids'?: unknown[];
    };
}
export interface HarmonyBuildPlan {
    product: 'default' | 'release';
    buildMode: 'debug' | 'release';
    args: string[];
}
export interface HarmonyProfileInfo {
    type: 'debug' | 'release';
    deviceCount: number;
}
export function validateHarmonyProfile(profile: HarmonyProfile, target: Pick<Target, 'env' | 'applicationId'>): HarmonyProfileInfo {
    if (!['debug', 'release'].includes(profile.type))
        throw new Error('鸿蒙 Profile 类型必须为 debug 或 release');
    if (profile['bundle-info']?.['bundle-name'] !== target.applicationId)
        throw new Error('鸿蒙 Profile 包名与当前目标不匹配');
    if (target.env === 'dev' && profile.type !== 'debug')
        throw new Error('鸿蒙 dev 真机包必须使用调试 Profile，不能使用发布 Profile');
    if (target.env === 'prod' && profile.type !== 'release')
        throw new Error('鸿蒙 prod 包必须使用发布 Profile，不能使用调试 Profile');
    const devices = profile['debug-info']?.['device-ids'];
    const deviceCount = Array.isArray(devices) ? devices.length : 0;
    if (profile.type === 'debug' && !deviceCount)
        throw new Error('鸿蒙调试 Profile 未绑定真机设备 UDID');
    return { type: profile.type as 'debug' | 'release', deviceCount };
}
export function inspectHarmonyProfile(ctx: Context, target: Target): HarmonyProfileInfo {
    const material = signing(ctx, target);
    if (!material?.profile || !material.certificate)
        throw new Error('鸿蒙签名缺少 Profile 或证书');
    const bin = tools(ctx, ['harmony']);
    requireTools(bin, 'openssl');
    requireFile(bin.openssl, 'OpenSSL');
    const result = spawnSync(bin.openssl, ['cms', '-verify', '-noverify', '-inform', 'DER', '-in', localPath(ctx, material.profile)], { encoding: 'utf8', timeout: 10000 });
    if (result.status !== 0)
        throw new Error('鸿蒙 Profile 无法解析或签名内容校验失败');
    let profile: HarmonyProfile;
    try {
        profile = JSON.parse(result.stdout);
    }
    catch {
        throw new Error('鸿蒙 Profile 内容不是有效 JSON');
    }
    const info = validateHarmonyProfile(profile, target);
    const pem = profile['bundle-info']![info.type === 'debug' ? 'development-certificate' : 'distribution-certificate'];
    if (!pem)
        throw new Error('鸿蒙 Profile 缺少对应类型的公钥证书');
    const expected = new X509Certificate(pem);
    const bytes = fs.readFileSync(localPath(ctx, material.certificate));
    const blocks = bytes.toString('utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
    const certificates = blocks ? blocks.map(block => new X509Certificate(block)) : [new X509Certificate(bytes)];
    if (!certificates.some(cert => cert.fingerprint256 === expected.fingerprint256))
        throw new Error('鸿蒙证书与 Profile 绑定的签名证书不匹配');
    const now = Date.now();
    if (now < Date.parse(expected.validFrom) || now > Date.parse(expected.validTo))
        throw new Error('鸿蒙签名证书尚未生效或已过期');
    return info;
}
export function harmonyBuildPlan(target: Pick<Target, 'env'>, profile?: HarmonyProfileInfo): HarmonyBuildPlan {
    const debug = target.env === 'dev' || profile?.type === 'debug';
    return debug
        ? {
            product: 'default',
            buildMode: 'debug',
            args: [
                '--mode',
                'module',
                '-p',
                'product=default',
                '-p',
                'module=entry@default',
                '-p',
                'buildMode=debug',
                'assembleHap',
                '--no-daemon'
            ]
        }
        : {
            product: 'release',
            buildMode: 'release',
            args: ['--mode', 'project', '-p', 'product=release', '-p', 'buildMode=release', 'assembleApp', '--no-daemon']
        };
}
/** Use the official SDK signer without placing plaintext passwords in Hvigor config or OS argv. */
export async function signHarmonyArchive(ctx: Context, target: Target, work: string, input: string, java: string, jar: string): Promise<string> {
    const material = signing(ctx, target)!;
    const output = input.replace(/-unsigned\.(hap|app)$/, '-signed.$1');
    if (output === input)
        throw new Error('待签名鸿蒙产物必须为 unsigned HAP/APP');
    const args = [
        '-jar',
        jar,
        'sign-app',
        '-mode',
        'localSign',
        '-keystoreFile',
        localPath(ctx, material.storeFile!),
        '-keystorePwd',
        secret(ctx, material.storePasswordEnv),
        '-keyAlias',
        material.alias!,
        '-keyPwd',
        secret(ctx, material.keyPasswordEnv),
        '-signAlg',
        'SHA256withECDSA',
        '-profileFile',
        localPath(ctx, material.profile!),
        '-appCertFile',
        localPath(ctx, material.certificate!),
        '-inFile',
        input,
        '-outFile',
        output
    ];
    const argumentFile = path.join(work, path.basename(output) + '.args');
    const quote = (value: string) => '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"';
    fs.writeFileSync(argumentFile, args.map(quote).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
    try {
        await run(ctx, java, ['@' + argumentFile], { log: path.join(work, 'build.log'), stage: '签名鸿蒙 ' + path.extname(input).slice(1).toUpperCase() });
        if (!fs.existsSync(output))
            throw new Error('SDK 签名工具未生成签名产物');
    }
    finally {
        fs.rmSync(argumentFile, { force: true });
    }
    return output;
}
