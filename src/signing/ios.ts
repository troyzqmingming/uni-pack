import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { signing } from '../core.js';
import { requireFile, requireTools, tools } from '../toolchain.js';
import type { Context, Target } from '../types.js';

export function validateIOSProfile(p: any, t: Target, s: { teamId?: string; exportMethod?: string }, identities: string): void {
    const expires = Date.parse(p.ExpirationDate);
    if (!Number.isFinite(expires) || expires <= Date.now()) throw new Error('iOS 描述文件已过期或没有有效到期时间');
    if (p.CreationDate && Date.parse(p.CreationDate) > Date.now()) throw new Error('iOS 描述文件尚未生效');
    if (!p.TeamIdentifier?.includes(s.teamId)) throw new Error('iOS 描述文件 Team ID 不匹配');
    const prefix = p.ApplicationIdentifierPrefix?.[0] || s.teamId;
    const appId = p.Entitlements?.['application-identifier'];
    const expected = `${prefix}.${t.applicationId}`;
    if (typeof appId !== 'string' || !(appId === expected || appId.endsWith('.*') && expected.startsWith(appId.slice(0, -1)))) throw new Error('iOS 描述文件 Bundle ID 不匹配');
    const method = s.exportMethod || 'app-store-connect', dev = p.Entitlements?.['get-task-allow'] === true;
    if (method === 'app-store-connect' && (dev || p.ProvisionedDevices || p.ProvisionsAllDevices)) throw new Error('App Store 导出需要 App Store 发布描述文件');
    if (['ad-hoc', 'release-testing'].includes(method) && (dev || !p.ProvisionedDevices?.length)) throw new Error('Ad Hoc 导出需要绑定设备的发布描述文件');
    if (['development', 'debugging'].includes(method) && (!dev || !p.ProvisionedDevices?.length)) throw new Error('开发导出需要绑定设备的开发描述文件');
    if (!['app-store-connect', 'ad-hoc', 'release-testing', 'development', 'debugging', 'enterprise'].includes(method)) throw new Error(`不支持的 iOS exportMethod：${method}`);
    if (method === 'enterprise' && !p.ProvisionsAllDevices) throw new Error('enterprise 导出需要企业描述文件');
    const valid = (p.DeveloperCertificates || []).some((data: string) => {
        const cert = new X509Certificate(Buffer.from(data.replace(/\s/g, ''), 'base64'));
        return Date.parse(cert.validFrom) <= Date.now() && Date.parse(cert.validTo) > Date.now() && identities.toUpperCase().includes(cert.fingerprint.replace(/:/g, '').toUpperCase());
    });
    if (!valid) throw new Error('iOS 描述文件绑定的证书与本机有效签名身份不匹配或缺少私钥');
}
export function inspectIOSSigning(ctx: Context, target: Target): void {
    const material = signing(ctx, target)!, bin = tools(ctx, ['ios']);
    requireTools(bin, 'security', 'iosProfiles');
    requireFile(bin.security, 'security'); requireFile(bin.iosProfiles, 'iOS 描述文件安装目录');
    const all = execFileSync(bin.security, ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8', timeout: 10000 });
    const identities = all.split('\n').filter(line => /^\s*\d+\)\s+/.test(line) && (line.includes(`"${material.identity}"`) || /^[A-Fa-f0-9]{40}$/.test(material.identity!) && line.toUpperCase().includes(material.identity!.toUpperCase()) || ['Apple Development', 'Apple Distribution'].includes(material.identity!) && line.includes(`"${material.identity}:`)));
    if (!identities.length) throw new Error('钥匙串中没有指定的有效 iOS 签名身份（需要证书及私钥）');
    const matches: any[] = [];
    for (const name of fs.readdirSync(bin.iosProfiles).filter(n => n.endsWith('.mobileprovision'))) {
        let profile: any;
        try {
            const xml = execFileSync(bin.security, ['cms', '-D', '-i', path.join(bin.iosProfiles, name)], { encoding: 'utf8', timeout: 10000 });
            const input = xml.replace(/<(date|data)>([\s\S]*?)<\/\1>/g, '<string>$2</string>');
            profile = JSON.parse(execFileSync(bin.plutil, ['-convert', 'json', '-o', '-', '-'], { input, encoding: 'utf8' }));
        } catch { continue; }
        if ([profile.Name, profile.UUID].includes(material.provisioningProfile)) matches.push(profile);
    }
    if (matches.length !== 1) throw new Error('未找到唯一匹配的已安装 iOS 描述文件；建议用 UUID 配置 provisioningProfile');
    validateIOSProfile(matches[0], target, material, identities.join('\n'));
}
