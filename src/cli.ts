#!/usr/bin/env node
import { environmentPlan } from './environment.js';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { load, validate, select, importConfig, writeJSON, REGISTRY, TOOL_VERSION, PACKAGE, supported, configDirectory, buildTimestamp, artifactStem } from './core.js';
import { doctor } from './preflight.js';
import { install } from './install.js';
import { build } from './build.js';
import { stopBuild } from './stop.js';
import { iosNativePlan, iosNativePreview } from './ios-project.js';
export async function main(argv = process.argv.slice(2)): Promise<void> {
    const { values: v, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        strict: true,
        options: {
            project: { type: 'string' },
            platform: { type: 'string' },
            channel: { type: 'string' },
            env: { type: 'string' },
            artifact: { type: 'string' },
            device: { type: 'string' },
            all: { type: 'boolean' },
            overwrite: { type: 'boolean' },
            'offline-deps': { type: 'boolean' },
            'keep-work': { type: 'boolean' },
            'dry-run': { type: 'boolean' },
            timeout: { type: 'string' },
            heartbeat: { type: 'string' },
            quiet: { type: 'boolean' },
            json: { type: 'boolean' },
            help: { type: 'boolean' },
            version: { type: 'boolean' },
        }
    });
    const say = (data: unknown) => process.stdout.write(typeof data === 'string' && !v.json ? data + '\n' : JSON.stringify(data, null, 2) + '\n');
    if (v.version) {
        say(TOOL_VERSION);
        return;
    }
    const command = positionals[0];
    if (v.help || !command) {
        say(`uni-pack <命令> [参数]

  init        初始化 packaging/ 打包配置（拒绝覆盖）
  platforms   查看平台及渠道
  check       检查配置
  doctor      检查工具链和签名，必填 --platform
  build       打包，必填 --env 和 --platform/--all
  install     安装，必填 --artifact 和 --device
  stop        停止当前项目所有平台构建并清理构建锁

选择：--platform P --channel C --env dev|prod --all
构建：--dry-run --overwrite --offline-deps --keep-work
进度：--timeout 秒 --heartbeat 秒 --quiet
通用：--project DIR --json --help --version

配置：只读取目标项目 packaging/；工具链路径只读取环境变量。

--platform 支持逗号分隔的多平台，如 android,harmony。
--channel 仅用于单个平台；省略渠道即全部启用渠道。
--all 与 --platform/--channel 互斥。
check/doctor 默认 dev；build 必须指定环境。
--dry-run 仅预览；--offline-deps 仅 Android。
--overwrite 新包验证成功后替换同版本目录并删除旧包。
--keep-work 不适用于 prod 或鸿蒙签名构建。
默认实时显示工具日志，每 10 秒提示状态；每条命令超时 1800 秒。
Ctrl+C 停止构建和子进程，保存日志与报告并释放构建锁。

文件名：应用名-平台-渠道-环境-版本-时间.扩展名
时间：北京时间 YYYYMMDDHHmmssSSS。
文档：README.md（随 uni-pack 工具包安装）`);
        return;
    }
    if (positionals.length > 1)
        throw new Error('存在多余的位置参数');
    const root = path.resolve(v.project || process.cwd());
    if (command === 'init') {
        const directory = configDirectory(root);
        const file = path.join(directory, 'pack.config.json');
        if (fs.existsSync(file))
            throw new Error('pack.config.json 已存在，拒绝覆盖');
        const ignoreFile = path.join(root, '.gitignore');
        if (fs.lstatSync(ignoreFile, { throwIfNoEntry: false })?.isSymbolicLink())
            throw new Error('init 不允许通过符号链接修改 .gitignore');
        const config = importConfig(root);
        validate(config);
        writeJSON(file, config);
        for (const name of ['README.md', 'pack.local.example.json', 'pack.signing.env.example']) {
            const destination = path.join(directory, name);
            if (!fs.lstatSync(destination, { throwIfNoEntry: false }))
                fs.copyFileSync(path.join(PACKAGE, 'templates/packaging', name), destination);
        }
        fs.mkdirSync(path.join(directory, 'cert'), { recursive: true });
        const ignore = path.join(root, '.gitignore');
        const previous = fs.existsSync(ignore) ? fs.readFileSync(ignore, 'utf8') : '';
        const entries = [
            'pack.signing.env',
            'pack.local.json',
            '/packaging/cert/',
            '.pack/',
            '.offline/',
            'unpackage/',
            'node_modules/'
        ];
        const missing = entries.filter(s => !previous.split(/\r?\n/).includes(s));
        if (missing.length)
            fs.appendFileSync(ignore, '\n' + missing.join('\n') + '\n');
        say({ created: file });
        return;
    }
    if (command === 'stop') {
        const result = await stopBuild(root, message => {
            if (!v.quiet)
                process.stderr.write(message + '\n');
        });
        say(v.json ? result : result.message);
        return;
    }
    const ctx = load(root);
    if (command === 'platforms') {
        say(Object.entries(REGISTRY).map(([platform, channels]) => {
            let reason: string | undefined;
            try {
                supported(ctx, platform);
            }
            catch (e) {
                reason = (e as Error).message;
            }
            return {
                platform,
                channels: Object.keys(ctx.config.platforms[platform]?.channels || {}),
                enabledChannels: Object.entries(ctx.config.platforms[platform]?.channels || {}).filter(([, c]) => c.enabled).map(([name]) => name),
                defaultChannels: channels,
                enabled: ctx.config.platforms[platform]?.enabled || false,
                supported: !reason,
                reason
            };
        }));
        return;
    }
    if (command === 'check') {
        const targets = select(ctx, {
            all: !v.platform,
            platform: v.platform,
            channel: v.channel,
            env: v.env || 'dev'
        });
        say({
            status: 'valid',
            framework: ctx.config.framework,
            targets: targets.map(t => ({
                platform: t.platform,
                channel: t.channel,
                env: t.env,
                applicationId: t.applicationId,
                appid: t.appid,
                appName: t.appName,
                businessEnvironment: t.businessEnvironment,
                environmentBinding: environmentPlan(ctx, t)
            }))
        });
        return;
    }
    if (command === 'doctor') {
        if (!v.platform)
            throw new Error('doctor 必须指定 --platform');
        const targets = select(ctx, { platform: v.platform, channel: v.channel, env: v.env || 'dev' });
        for (const t of targets)
            doctor(ctx, t);
        say({
            status: 'ready',
            platform: v.platform,
            env: v.env || 'dev',
            targets: targets.map(t => t.channel),
            ios: targets.filter(t => t.platform === 'ios').map(t => iosNativePlan(ctx, t))
        });
        return;
    }
    if (command === 'build') {
        const targets = select(ctx, v);
        if (v['keep-work'] && targets.some(t => t.env === 'prod'))
            throw new Error('生产构建不允许 --keep-work，防止暂存签名资料残留');
        const seconds = (value: string | undefined, fallback: number, name: string) => {
            if (value === undefined)
                return fallback * 1000;
            if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 86400)
                throw new Error(`${name} 必须是 1..86400 的整数秒`);
            return Number(value) * 1000;
        };
        const timeoutMs = seconds(v.timeout, 1800, '--timeout'), heartbeatMs = seconds(v.heartbeat, 10, '--heartbeat');
        if (v['dry-run']) {
            const timestamp = buildTimestamp();
            say({
                dryRun: true,
                buildTime: timestamp,
                timeZone: 'Asia/Shanghai',
                targets: targets.map(({ platformConfig, manifest, ...target }) => ({ ...target, environmentBinding: environmentPlan(ctx, { ...target, platformConfig }), artifactStem: artifactStem({ ...target, platformConfig }, timestamp), ...(target.platform === 'ios' ? { native: iosNativePreview(ctx, { ...target, platformConfig, manifest }) } : {}) }))
            });
            return;
        }
        const controller = new AbortController();
        const interrupt = () => {
            process.exitCode = 130;
            controller.abort(new Error('SIGINT'));
        };
        const terminate = () => {
            process.exitCode = 143;
            controller.abort(new Error('SIGTERM'));
        };
        process.on('SIGINT', interrupt);
        process.on('SIGTERM', terminate);
        try {
            const result = await build(ctx, targets, {
                overwrite: v.overwrite,
                offlineDeps: v['offline-deps'],
                keepWork: v['keep-work'],
                signal: controller.signal,
                timeoutMs,
                heartbeatMs
            }, message => {
                if (!v.quiet)
                    process.stderr.write(message + '\n');
            });
            if (v.json)
                say(result);
            else
                say(`构建报告: ${result.reportFile}`);
        }
        finally {
            process.off('SIGINT', interrupt);
            process.off('SIGTERM', terminate);
        }
        return;
    }
    if (command === 'install') {
        if (!v.artifact || !v.device)
            throw new Error('install 必须指定 --artifact 和 --device');
        await install(ctx, path.resolve(root, v.artifact), v.device);
        say({ status: 'installed', device: v.device, artifact: v.artifact });
        return;
    }
    throw new Error('未知命令: ' + command);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]))
    main().catch(error => {
        const message = error instanceof Error ? error.message : String(error);
        if (process.argv.includes('--json'))
            process.stderr.write(JSON.stringify({ status: 'failed', error: message }) + '\n');
        else
            process.stderr.write('错误: ' + message + '\n');
        if (!process.exitCode)
            process.exitCode = 1;
    });
