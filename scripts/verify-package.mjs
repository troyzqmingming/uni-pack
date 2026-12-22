import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const archive = path.resolve(process.argv[2] || '');
assert.equal(process.argv.length, 3, 'Usage: node scripts/verify-package.mjs <package.tgz>');
assert.ok(fs.statSync(archive).isFile(), 'Expected an existing tgz');
const npmPath = spawnSync('which', ['npm'], { encoding: 'utf8' });
assert.equal(npmPath.status, 0, 'npm must be installed');
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uni-pack-installed-')));
const shim = path.join(temp, 'bin');
fs.mkdirSync(shim);
fs.symlinkSync(process.execPath, path.join(shim, 'node'));
fs.symlinkSync(fs.realpathSync(npmPath.stdout.trim()), path.join(shim, 'npm'));
const userConfig = path.join(temp, 'npmrc');
fs.writeFileSync(userConfig, '');
const env = {
    ...process.env,
    PATH: shim + ':/usr/bin:/bin:/usr/sbin:/sbin',
    NPM_CONFIG_USERCONFIG: userConfig,
    NPM_CONFIG_CACHE: path.join(temp, 'cache'),
    NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org',
    NPM_CONFIG_AUDIT: 'false',
    NPM_CONFIG_FUND: 'false',
};
for (const key of Object.keys(env))
    if (/^(?:UNIPACK_|npm_config_|NODE_OPTIONS$|NODE_ENV$|VSCODE_INSPECTOR|NODE_INSPECTOR)/.test(key)) delete env[key];
const npm = path.join(shim, 'npm');
const children = [];
const projects = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function command(cwd, args) {
    const result = spawnSync(npm, args, { cwd, env, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    assert.equal(result.status, 0, args.join(' ') + '\n' + (result.error?.message || '') + '\n' + result.stderr + result.stdout);
    return result.stdout;
}
const cli = (cwd, args) => JSON.parse(command(cwd, ['exec', '--no', '--', 'uni-pack', ...args, '--json']));
const writeJSON = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
};
function snapshot(directory) {
    const result = {};
    function walk(root) {
        for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
            const file = path.join(root, entry.name);
            if (entry.isDirectory()) walk(file);
            else result[path.relative(directory, file)] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        }
    }
    walk(directory);
    return result;
}
function configuration() {
    return {
        schemaVersion: 1, project: 'installed-smoke', framework: 'uni-app', compilerVersion: 'smoke-compiler',
        outputDir: 'unpackage/release', platforms: { web: { enabled: true, channels: { default: { enabled: true } } } },
        environments: { dev: { vars: {} }, prod: { vars: {} } }
    };
}
function fakeCompiler(root) {
    const folder = path.join(root, 'node_modules/@dcloudio/vite-plugin-uni');
    writeJSON(path.join(folder, 'package.json'), { name: '@dcloudio/vite-plugin-uni', version: 'smoke-compiler' });
    fs.mkdirSync(path.join(folder, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'bin/uni.js'),
        "const fs=require('fs');if(process.env.UNI_PACK_WAIT==='true'){console.log('verify-compiler-running '+process.pid);setInterval(()=>{},1000);}else{fs.mkdirSync(process.env.UNI_OUTPUT_DIR,{recursive:true});fs.writeFileSync(process.env.UNI_OUTPUT_DIR+'/index.html','installed package works');}");
}
function start(root) {
    const child = spawn(npm, ['exec', '--no', '--', 'uni-pack', 'build', '--platform', 'web', '--env', 'dev', '--overwrite', '--json'],
        { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const entry = { child, root, output: '', error: '' };
    child.stdout.on('data', chunk => { entry.output = (entry.output + chunk).slice(-100000); });
    child.stderr.on('data', chunk => { entry.error = (entry.error + chunk).slice(-100000); });
    entry.done = new Promise(resolve => {
        child.once('error', error => resolve({ error }));
        child.once('close', (code, signal) => resolve({ code, signal }));
    });
    children.push(entry);
    return entry;
}
async function ready(entry) {
    const until = Date.now() + 30000;
    while (Date.now() < until) {
        if (entry.error.includes('verify-compiler-running')) return;
        assert.equal(entry.child.exitCode, null, entry.output + entry.error);
        assert.equal(entry.child.signalCode, null, entry.output + entry.error);
        await delay(50);
    }
    throw new Error('Installed build did not become ready: ' + entry.error);
}
async function ended(entry) {
    let timer;
    try {
        const result = await Promise.race([entry.done, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Installed build did not stop')), 15000); })]);
        assert.ok(!result.error, String(result.error));
        assert.notEqual(result.code, 0, 'Cancelled build must not report success');
    } finally { clearTimeout(timer); }
}

try {
    assert.notEqual(spawnSync('which', ['uni-pack'], { env }).status, 0, 'Smoke environment must have no global uni-pack');
    for (const [index, existing] of [[1, true], [2, false]]) {
        const root = path.join(temp, 'business project ' + index);
        projects.push(root);
        writeJSON(path.join(root, 'package.json'), { name: 'installed-smoke-' + index, version: '1.0.0', private: true });
        writeJSON(path.join(root, 'manifest.json'), { name: 'Installed Smoke', versionName: '1.0.0', versionCode: '100' });
        fs.writeFileSync(path.join(root, 'main.ts'), '// business source\n');
        const packaging = path.join(root, 'packaging');
        if (existing) {
            writeJSON(path.join(packaging, 'pack.config.json'), configuration());
            writeJSON(path.join(packaging, 'pack.local.json'), { signing: {} });
            fs.writeFileSync(path.join(packaging, 'README.md'), 'business-owned configuration');
        }
        const before = existing ? snapshot(packaging) : undefined;
        command(root, ['install', '--save-dev', '--save-exact', archive]);
        if (existing) assert.deepEqual(snapshot(packaging), before, 'Installing a dependency changed packaging');
        else assert.equal(fs.existsSync(packaging), false, 'Installing a dependency initialized packaging');
        const installed = path.join(root, 'node_modules/@local/uni-pack');
        const metadata = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
        for (const relative of ['templates/ios/AppDelegate.swift', 'templates/ios/SceneDelegate.swift', 'templates/ios/Info.plist', 'dist/ios-project.js', 'dist/ios-sdk.js', 'dist/ios-pbx.js', 'dist/signing/ios.js'])
            assert.ok(fs.statSync(path.join(installed, relative)).isFile(), 'Missing iOS runtime/template: ' + relative);
        assert.equal(metadata.name, '@local/uni-pack');
        assert.equal(metadata.private, true);
        for (const relative of ['src', 'test', 'scripts/build.mjs', 'scripts/verify-package.mjs', 'scripts/draft-release.mjs'])
            assert.equal(fs.existsSync(path.join(installed, relative)), false, 'Runtime package includes ' + relative);
        assert.equal(fs.existsSync(path.join(root, 'node_modules/typescript')), false);
        for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(metadata.scripts?.[hook], undefined);
        assert.equal(fs.realpathSync(path.join(root, 'node_modules/.bin/uni-pack')), path.join(installed, 'dist/cli.js'));
        assert.equal(cli(root, ['--version']), metadata.version);
        if (!existing) {
            cli(root, ['init']);
            writeJSON(path.join(packaging, 'pack.config.json'), configuration());
        }
        const configured = snapshot(packaging);
        const lock = fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8');
        fs.rmSync(path.join(root, 'node_modules'), { recursive: true, force: true });
        command(root, ['ci', '--include=dev', '--offline']);
        assert.equal(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'), lock);
        assert.deepEqual(snapshot(packaging), configured, 'npm ci changed packaging');
        fakeCompiler(root);
        assert.equal(cli(root, ['check']).status, 'valid');
        assert.equal(cli(root, ['build', '--platform', 'web', '--env', 'dev', '--dry-run']).dryRun, true);
        assert.equal(cli(root, ['doctor', '--platform', 'web', '--env', 'dev']).status, 'ready');
        assert.equal(cli(root, ['build', '--platform', 'web', '--env', 'dev']).status, 'success');
        const output = path.join(root, 'unpackage/release/dev/web/default/1.0.0');
        assert.ok(fs.existsSync(path.join(output, 'build-report.json')));
        const config = configuration();
        config.environments.dev.vars.WAIT = true;
        writeJSON(path.join(packaging, 'pack.config.json'), config);
        console.log('Project ' + index + ': actual install, offline lockfile restore, local CLI and Web build passed');
    }
    const first = start(projects[0]), second = start(projects[1]);
    await Promise.all([ready(first), ready(second)]);
    const secondLock = path.join(second.root, '.pack/build.lock');
    const beforeStop = fs.readFileSync(secondLock, 'utf8');
    assert.equal(cli(first.root, ['stop']).status, 'stopped');
    await ended(first);
    assert.equal(fs.existsSync(path.join(first.root, '.pack/build.lock')), false);
    assert.equal(fs.readFileSync(secondLock, 'utf8'), beforeStop, 'Stopping project 1 touched project 2');
    process.kill(JSON.parse(beforeStop).pid, 0);
    assert.equal(second.child.exitCode, null);
    assert.equal(cli(second.root, ['stop']).status, 'stopped');
    await ended(second);
    assert.equal(fs.existsSync(secondLock), false);
    console.log('Installed-package stop and cross-project isolation passed; no source checkout/global CLI/TypeScript required');
} finally {
    for (const entry of children) {
        if (entry.child.exitCode !== null) continue;
        const lock = path.join(entry.root, '.pack/build.lock');
        try { process.kill(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, 'SIGTERM'); } catch {}
    }
    await delay(500);
    for (const entry of children) {
        if (entry.child.exitCode !== null || entry.child.signalCode !== null) continue;
        if (entry.child.exitCode === null) {
            try { process.kill(-entry.child.pid, 'SIGKILL'); } catch {}
        }
        for (const match of entry.error.matchAll(/verify-compiler-running (\d+)/g)) {
            try { process.kill(Number(match[1]), 'SIGKILL'); } catch {}
        }
    }
    fs.rmSync(temp, { recursive: true, force: true });
}
