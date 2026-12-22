import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { executeCommand } from './runtime.js';
import { environmentPlan } from './environment.js';
import type { RunOptions } from './runtime.js';
import JSON5 from 'json5';
import { Ajv } from 'ajv';
import type { Config, Context, Target, Selection, Layer, Local, Signing } from './types.js';
export const PACKAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TOOL_VERSION: string = readJSON(path.join(PACKAGE, 'package.json')).version;
const ajv = new Ajv({ allErrors: true, strict: false });
const validators = new Map<string, ReturnType<Ajv['compile']>>();
function schemaValidator(name: string) {
    let validator = validators.get(name);
    if (!validator) {
        validator = ajv.compile(readJSON(path.join(PACKAGE, name)));
        validators.set(name, validator);
    }
    return validator;
}
export const REGISTRY: Record<string, string[]> = {
    android: ['xiaomi', 'yyb'],
    ios: ['appstore'],
    harmony: ['appgallery'],
    web: ['default'],
    'mp-weixin': ['weixin'],
    'mp-alipay': ['alipay'],
    'mp-toutiao': ['toutiao'],
    'mp-baidu': ['baidu'],
    'mp-qq': ['qq'],
    'mp-kuaishou': ['kuaishou'],
    'mp-jd': ['jd'],
    'mp-lark': ['lark'],
};
export function readJSON<T = any>(file: string): T { return JSON5.parse(fs.readFileSync(file, 'utf8')); }
export function writeJSON(file: string, value: unknown, mode?: number): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode });
}
export function merge(...layers: any[]): any {
    const result: any = {};
    for (const layer of layers)
        for (const [key, value] of Object.entries(layer || {})) {
            if (['__proto__', 'prototype', 'constructor'].includes(key))
                throw new Error(`禁止配置键: ${key}`);
            result[key] = value && typeof value === 'object' && !Array.isArray(value)
                ? merge(typeof result[key] === 'object' ? result[key] : {}, value) : value;
        }
    return result;
}
export function inside(base: string, candidate: string): boolean {
    const relative = path.relative(path.resolve(base), path.resolve(candidate));
    return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
export function localPath(ctx: Context, value: string): string {
    value = value.replace(/\$\{(UNIPACK_[A-Z0-9_]+)\}/g, (_match, key: string) => {
        const resolved = process.env[key];
        if (!resolved)
            throw new Error(`路径引用的环境变量未设置: ${key}`);
        return resolved;
    });
    if (value.startsWith('~/'))
        return path.join(os.homedir(), value.slice(2));
    return path.resolve(ctx.root, value);
}
export function sourceRoot(ctx: Context): string { return path.resolve(ctx.root, ctx.config.sourceDir || '.'); }
export function validate(config: Config): void {
    const check = schemaValidator('pack.schema.json');
    if (!check(config))
        throw new Error('打包配置无效: ' + ajv.errorsText(check.errors, { separator: '; ' }));
    for (const [name, platform] of Object.entries(config.platforms)) {
        if (!Object.hasOwn(REGISTRY, name))
            throw new Error(`未知平台: ${name}`);
        for (const key of ['nativeProject', 'scheme', 'workspace', 'project', 'resourceDirectory', 'simulator']) {
            const allowed = key === 'nativeProject' ? ['android', 'ios'] : ['ios'];
            if (Object.hasOwn(platform, key) && !allowed.includes(name))
                throw new Error(`平台 ${name} 不使用配置字段 ${key}，请删除多余配置`);
        }
        if (name === 'ios') {
            if (platform.project !== undefined && platform.workspace !== undefined)
                throw new Error('iOS project 与 workspace 只能配置一个');
            for (const key of ['project', 'workspace', 'resourceDirectory'] as const) {
                const value = platform[key];
                if (value !== undefined && (!value.trim() || path.isAbsolute(value) || !inside('/native', path.resolve('/native', value))))
                    throw new Error(`iOS ${key} 必须是原生工程内的相对子路径`);
            }
        }
        for (const channel of Object.keys(platform.channels))
            if (!/^[a-z][a-z0-9_]*$/.test(channel))
                throw new Error(`非法渠道: ${channel}`);
    }
    // Do not allow keys that could turn public runtime configuration into a secret store.
    for (const vars of [
        config.vars,
        ...Object.values(config.environments).map(e => e.vars),
        ...Object.values(config.platforms).flatMap(p => [
            p.vars,
            ...Object.values(p.channels).map(c => c.vars),
            ...Object.values(p.environments || {}).map(e => e.vars)
        ])
    ]) {
        for (const key of Object.keys(vars || {}))
            if (['ENV', 'PLATFORM', 'CHANNEL', 'BUSINESS_ENV'].includes(key))
                throw new Error(`vars 不允许覆盖构建标识: ${key}`);
            else if (/password|private.?key|secret|access.?token/i.test(key))
                throw new Error(`vars 是公开参数，不允许保存秘密: ${key}`);
    }
}
/** Resolve existing ancestors too, so a missing leaf cannot hide an external symlink. */
function confined(base: string, candidate: string, label: string): string {
    if (candidate !== base && !inside(base, candidate)) throw new Error(`${label} 路径越界`);
    let existing = candidate;
    while (!fs.existsSync(existing)) {
        const parent = path.dirname(existing);
        if (parent === existing) throw new Error(`${label} 路径无效`);
        existing = parent;
    }
    const actual = path.join(fs.realpathSync(existing), path.relative(existing, candidate));
    if (actual !== base && !inside(base, actual)) throw new Error(`${label} 不允许通过符号链接越界`);
    return actual;
}
export function configDirectory(root: string): string {
    root = fs.realpathSync(root);
    for (const name of ['pack.config.json', 'pack.local.json', 'pack.signing.env'])
        if (fs.lstatSync(path.join(root, name), { throwIfNoEntry: false }))
            throw new Error(`不再读取根目录 ${name}，请迁移到 packaging/，只保留一份配置`);
    const directory = path.join(root, 'packaging');
    // packaging must be a real project-owned directory, not an alias to another location.
    const entry = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (entry && (!entry.isDirectory() || entry.isSymbolicLink()))
        throw new Error('packaging/ 必须是实际目录，不允许使用符号链接');
    for (const name of ['pack.config.json', 'pack.local.json', 'pack.signing.env'])
        if (fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false })?.isSymbolicLink())
            throw new Error(`packaging/${name} 不允许使用符号链接越界或替代实际配置文件`);
    return directory;
}
export function load(root: string): Context {
    root = fs.realpathSync(root);
    const directory = configDirectory(root);
    const file = path.join(directory, 'pack.config.json');
    if (!fs.existsSync(file)) throw new Error('缺少 packaging/pack.config.json；请在目标项目执行 uni-pack init');
    for (const name of ['pack.config.json', 'pack.local.json', 'pack.signing.env'])
        confined(directory, path.join(directory, name), `packaging/${name}`);
    const config: Config = readJSON(file);
    validate(config);
    const local: Local = fs.existsSync(path.join(directory, 'pack.local.json')) ? readJSON(path.join(directory, 'pack.local.json')) : {};
    if (local && Object.hasOwn(local, 'tools'))
        throw new Error('pack.local.json 不再允许本机工具 tools，请迁移到工具链环境变量');
    const checkLocal = schemaValidator('pack.local.schema.json');
    if (!checkLocal(local)) throw new Error('本机签名配置无效（密码必须通过环境变量引用）: ' + ajv.errorsText(checkLocal.errors));
    const names = new Set(Object.values(local.signing || {}).flatMap(s => [s.storePasswordEnv, s.keyPasswordEnv]).filter((v): v is string => Boolean(v)));
    for (const name of names)
        if (/^(UNIPACK_|NODE_|PATH$|HOME$|SHELL$|TMPDIR$|JAVA_HOME$|ANDROID_(?:HOME|SDK_ROOT|SDK_HOME|USER_HOME|NDK_HOME)$|GRADLE_|HBUILDERV_|DEVECO_|UVUE_|VSCODE_|LD_|DYLD_|UNI_PACK_(?:ENV|PLATFORM|CHANNEL|CONFIG)$)/.test(name))
            throw new Error(`签名密码变量不能使用工具链或进程变量名: ${name}`);
    const secrets: Record<string, string> = {};
    const envFile = path.join(directory, 'pack.signing.env');
    if (fs.existsSync(envFile)) {
        for (const [key, value] of Object.entries(parseEnv(fs.readFileSync(envFile, 'utf8')))) {
            if (!names.has(key)) throw new Error(`pack.signing.env 只允许声明 signing 引用的密码变量: ${key}`);
            if (value !== undefined) secrets[key] = value;
        }
    }
    const ctx: Context = { root, config, local, secrets };
    for (const [name, value] of [['sourceDir', config.sourceDir || '.'], ['outputDir', config.outputDir]]) {
        if (path.isAbsolute(value)) throw new Error(`${name} 必须是项目相对路径`);
        const resolved = path.resolve(root, value);
        const actual = confined(root, resolved, name);
        for (const candidate of [resolved, actual]) {
            const first = path.relative(root, candidate).split(path.sep)[0];
            if (['packaging', '.git', '.pack', 'node_modules', '.offline'].includes(first))
                throw new Error(`${name} 不能使用保留目录 ${first}`);
        }
        if (name === 'outputDir' && resolved === root) throw new Error('outputDir 必须是项目内的子目录');
    }
    const source = sourceRoot(ctx), output = path.resolve(root, config.outputDir);
    if (source !== root && (source === output || inside(source, output) || inside(output, source)))
        throw new Error('outputDir 与 sourceDir 不能重叠');
    return ctx;
}
export function supported(ctx: Context, platform: string): void {
    if (ctx.config.framework === 'uni-app-x' && platform.startsWith('mp-') && platform !== 'mp-weixin') {
        throw new Error(`${ctx.config.framework} ${ctx.config.compilerVersion} 的已验证 CLI 能力未开放 ${platform}；可使用 uni-app 工程构建该目标`);
    }
}
function layer(value: Layer): Layer {
    return Object.fromEntries(Object.entries(value).filter(([k]) => [
        'appName',
        'applicationId',
        'appid',
        'dcloudAppid',
        'versionName',
        'versionCode',
        'icon',
        'signing',
        'vars',
        'manifest',
        'environmentBinding'
    ].includes(k)));
}
/** Read identity from the project's manifest for every resolution, never copy it into pack config. */
function projectLayer(ctx: Context, platform: string, overrides?: Record<string, unknown>): Layer {
    const manifest = merge(readJSON(path.join(sourceRoot(ctx), 'manifest.json')), overrides);
    const distribute = manifest['app-plus']?.distribute || {};
    let applicationId: unknown;
    if (platform === 'android')
        applicationId = manifest['app-android']?.distribute?.packagename ?? distribute.android?.packagename;
    if (platform === 'ios')
        applicationId = manifest['app-ios']?.distribute?.appid ?? manifest['app-ios']?.distribute?.bundleIdentifier ?? distribute.ios?.appid;
    if (platform === 'harmony')
        applicationId = manifest['app-harmony']?.distribute?.bundleName;
    const rawCode = manifest.versionCode;
    const values: Record<string, unknown> = {
        appName: manifest.name,
        dcloudAppid: manifest.appid,
        versionName: manifest.versionName,
        versionCode: rawCode === undefined ? undefined : (typeof rawCode === 'number' || (typeof rawCode === 'string' && /^\d+$/.test(rawCode)) ? Number(rawCode) : NaN),
        applicationId,
        appid: platform.startsWith('mp-') ? manifest[platform]?.appid : undefined,
    };
    return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Layer;
}
export function resolveTarget(ctx: Context, platform: string, channel: string, env: string): Target {
    const p = ctx.config.platforms[platform];
    if (!p?.enabled)
        throw new Error(`平台未启用: ${platform}`);
    if (!p.channels[channel]?.enabled)
        throw new Error(`渠道未启用: ${platform}/${channel}`);
    if (!['dev', 'prod'].includes(env))
        throw new Error('--env 必须是 dev 或 prod');
    supported(ctx, platform);
    const overrides = merge(layer(ctx.config), layer(p), layer(p.channels[channel]), ctx.config.environments[env as 'dev'], p.environments?.[env as 'dev']);
    const effective = merge(projectLayer(ctx, platform, overrides.manifest), overrides);
    const t: Target = {
        ...effective,
        platform,
        channel,
        env,
        vars: effective.vars || {},
        platformConfig: p
    };
    if (typeof t.appName !== 'string' || !t.appName.trim())
        throw new Error('项目 manifest.json 和打包配置均未声明有效的应用名称（name/appName）');
    if (['android', 'ios', 'harmony'].includes(platform) && !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(t.applicationId || ''))
        throw new Error(`项目 manifest.json 和打包配置缺少有效应用标识: ${platform}/${channel}`);
    if (platform.startsWith('mp-') && !t.appid)
        throw new Error(`${platform}/${channel} 的项目 manifest.json 和打包配置缺少小程序 AppID`);
    if (env === 'prod' && ['android', 'ios', 'harmony'].includes(platform) && /(^|\.)example(\.|$)/.test(t.applicationId!))
        throw new Error('生产包不能使用 com.example 等示例应用标识');
    if (['android', 'ios', 'harmony'].includes(platform) && !/^__UNI__[a-zA-Z0-9]+$/.test(t.dcloudAppid || ''))
        throw new Error('项目 manifest.json 或打包配置需声明有效的 DCloud AppID');
    if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$/.test(t.versionName))
        throw new Error('项目 manifest.json 或打包配置需声明有效的 versionName');
    if (!Number.isInteger(t.versionCode) || t.versionCode < 1 || t.versionCode > 2100000000)
        throw new Error('项目 manifest.json 或打包配置需声明有效的 versionCode（1..2100000000 的整数）');
    t.businessEnvironment = environmentPlan(ctx, t)?.value;
    return t;
}
export function select(ctx: Context, args: Selection): Target[] {
    if (!args.env || !['dev', 'prod'].includes(args.env))
        throw new Error('必须显式指定 --env dev|prod');
    if (args.all && (args.platform || args.channel))
        throw new Error('--all 与 --platform/--channel 互斥');
    if (!args.all && !args.platform)
        throw new Error('必须指定 --platform 或 --all；--channel 不能单独使用');
    const platforms = args.all ? Object.keys(ctx.config.platforms).filter(p => ctx.config.platforms[p].enabled) : args.platform!.split(',').map(p => p.trim());
    if (platforms.some(p => !p) || new Set(platforms).size !== platforms.length)
        throw new Error('--platform 平台列表不能为空或重复');
    if (platforms.length > 1 && args.channel)
        throw new Error('--channel 仅适用于单个平台；多平台构建使用各平台全部启用渠道');
    const result: Target[] = [];
    for (const platform of platforms) {
        const p = ctx.config.platforms[platform];
        if (!p?.enabled)
            throw new Error(`平台未启用: ${platform}`);
        const channels = args.channel ? [args.channel] : Object.keys(p.channels).filter(c => p.channels[c].enabled);
        for (const channel of channels)
            result.push(resolveTarget(ctx, platform, channel, args.env));
    }
    if (!result.length)
        throw new Error('没有可构建的目标');
    // Multiple distribution channels may intentionally share one project application identity.
    return result;
}
/** Filename timestamps use the project/user timezone, independent of the host timezone. */
export function buildTimestamp(date = new Date()): string {
    if (!Number.isFinite(date.getTime()))
        throw new Error('无效构建时间');
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return ['year', 'month', 'day', 'hour', 'minute', 'second'].map(key => values[key]).join('') + String(date.getUTCMilliseconds()).padStart(3, '0');
}
export function artifactStem(target: Target, timestamp: string): string {
    if (!/^\d{17}$/.test(timestamp))
        throw new Error('产物时间必须为 YYYYMMDDHHmmssSSS');
    const name = target.appName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().replace(/[. ]+$/g, '');
    if (!name || name === '.' || name === '..')
        throw new Error('应用名称无法生成有效产物文件名');
    return `${name}-${target.platform}-${target.channel}-${target.env}-${target.versionName}-${timestamp}`;
}
export function outputDirectory(ctx: Context, t: Target): string {
    const output = path.resolve(ctx.root, ctx.config.outputDir);
    const dir = path.join(output, t.env, t.platform, t.channel, t.versionName);
    if (!inside(output, dir))
        throw new Error('输出路径越界');
    let current = dir;
    while (inside(ctx.root, current)) {
        if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink())
            throw new Error(`输出路径不允许符号链接: ${current}`);
        current = path.dirname(current);
    }
    return dir;
}
export function signing(ctx: Context, t: Target): Signing | undefined { return ctx.local.signing?.[t.signing || ''] || (t.signing === 'demo' ? { type: 'demo' } : undefined); }
export function secret(ctx: Context, name?: string): string {
    const value = name ? (process.env[name] ?? ctx.secrets?.[name]) : undefined;
    if (!value)
        throw new Error(`缺少签名密码环境变量: ${name || '(未配置)'}`);
    return value;
}
export function redact(ctx: Context, value: string): string {
    for (const s of Object.values(ctx.local.signing || {}))
        for (const key of [s.storePasswordEnv, s.keyPasswordEnv]) {
            const password = key ? (process.env[key] ?? ctx.secrets?.[key]) : undefined;
            if (password) value = value.split(password).join('[REDACTED]');
        }
    return value;
}
export async function run(ctx: Context, executable: string, args: string[], options: RunOptions = {}): Promise<string> {
    const secrets = Object.values(ctx.local.signing || {}).flatMap(s => [s.storePasswordEnv, s.keyPasswordEnv]).flatMap(key => { const value = key ? (process.env[key] ?? ctx.secrets?.[key]) : undefined; return value ? [value] : []; });
    const signingEnv = Object.fromEntries(Object.values(ctx.local.signing || {}).flatMap(s => [s.storePasswordEnv, s.keyPasswordEnv]).flatMap(key => {
        const value = key ? (process.env[key] ?? ctx.secrets?.[key]) : undefined;
        return key && value !== undefined ? [[key, value]] : [];
    }));
    return executeCommand(ctx.root, executable, args, { ...options, env: { ...signingEnv, ...options.env } }, ctx.runtime, secrets);
}
export function hash(file: string): string { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
export function treeFiles(root: string): string[] {
    return fs.readdirSync(root, { withFileTypes: true }).flatMap(e => e.isDirectory() ? treeFiles(path.join(root, e.name)) : e.isFile() ? [path.join(root, e.name)] : []);
}
export function importConfig(root: string): Config {
    const src = fs.existsSync(path.join(root, 'manifest.json')) ? root : path.join(root, 'src');
    const manifest = readJSON(path.join(src, 'manifest.json'));
    const pkg = fs.existsSync(path.join(root, 'package.json')) ? readJSON(path.join(root, 'package.json')) : {};
    const framework = fs.existsSync(path.join(src, 'main.uts')) || manifest['uni-app-x'] ? 'uni-app-x' : 'uni-app';
    const platforms: Config['platforms'] = {
        android: {
            enabled: true,
            environments: { dev: { signing: 'demo' }, prod: { signing: 'release' } },
            channels: Object.fromEntries((['xiaomi', 'yyb']).map((c: string) => [c, { enabled: true, label: c === 'xiaomi' ? '小米' : c === 'yyb' ? '应用宝' : c }]))
        },
        web: { enabled: true, channels: { default: { enabled: true } } },
    };
    return {
        schemaVersion: 1,
        ...(src !== root ? { sourceDir: 'src' } : {}),
        project: (pkg.name || 'my-app').replace(/[^a-zA-Z0-9_-]/g, '-'),
        framework,
        compilerVersion: 'SET_COMPILER_VERSION',
        outputDir: 'unpackage/release',
        platforms,
        environments: { dev: { vars: {} }, prod: { vars: {} } }
    };
}
