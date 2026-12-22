import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { load, select, writeJSON, outputDirectory } from '../dist/core.js';
import { makeWorkspace } from '../dist/workspace.js';
import { environmentPlan, verifyEnvironment } from '../dist/environment.js';
import { build } from '../dist/build.js';

function fixture(t, format = 'yaml') {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-binding-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const config = { schemaVersion: 1, project: 'binding', framework: 'uni-app', compilerVersion: 'fixture', outputDir: 'release',
        platforms: { web: { enabled: true, channels: { default: { enabled: true } } } }, environments: { dev: {}, prod: {} },
        environmentBinding: { file: 'config.' + format, format, key: ['environment'], source: { file: 'environments/dev.uts', format: 'module', export: 'settings', key: ['environment'] }, verify: [{ file: 'common/environment.uts', export: 'APP_ENV' }] } };
    const binding = config.environmentBinding;
    delete config.environmentBinding;
    for (const env of ['dev', 'prod']) {
        config.environments[env].environmentBinding = structuredClone(binding);
        config.environments[env].environmentBinding.source.file = 'environments/' + env + '.uts';
    }
    fs.mkdirSync(path.join(root, 'environments'));
    fs.writeFileSync(path.join(root, 'environments/dev.uts'), "export const settings = { environment: 'testing' }\n");
    fs.writeFileSync(path.join(root, 'environments/prod.uts'), "export const settings = { environment: 'production' }\n");
    writeJSON(path.join(root, 'manifest.json'), { name: 'Test', appid: '__UNI__TEST', versionName: '1.0.0', versionCode: 1 });
    writeJSON(path.join(root, 'packaging/pack.config.json'), config);
    fs.writeFileSync(path.join(root, binding.file), format === 'yaml' ? '# keep this comment\nenvironment: testing\nother: unchanged\n' : '{"environment":"testing","other":"unchanged"}');
    fs.mkdirSync(path.join(root, 'common'));
    fs.writeFileSync(path.join(root, 'common/environment.uts'), "export const APP_ENV = 'testing'\n");
    writeJSON(path.join(root, 'node_modules/@dcloudio/vite-plugin-uni/package.json'), { version: 'fixture' });
    const compiler = path.join(root, 'node_modules/@dcloudio/vite-plugin-uni/bin/uni.js');
    fs.mkdirSync(path.dirname(compiler));
    fs.writeFileSync(compiler, `const fs=require('fs');const v=JSON.parse(fs.readFileSync('config.json')).environment;if(v!==process.env.UNI_PACK_BUSINESS_ENV)process.exit(9);fs.writeFileSync('common/environment.uts',"export const APP_ENV = '"+v+"'\\n");fs.mkdirSync(process.env.UNI_OUTPUT_DIR,{recursive:true});fs.writeFileSync(process.env.UNI_OUTPUT_DIR+'/index.html',v);`);
    const ctx = load(root);
    return { root, config, ctx, compiler, target: env => select(ctx, { platform: 'web', env })[0] };
}
test('YAML bindings apply per target in isolated workspaces and preserve comments and source', t => {
    const f = fixture(t), before = fs.readFileSync(path.join(f.root, 'config.yaml'), 'utf8');
    for (const env of ['prod', 'dev', 'prod']) {
        const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-bound-work-'));
        t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
        const target = f.target(env);
        makeWorkspace(f.ctx, target, outside);
        const source = path.join(outside, 'source');
        assert.match(fs.readFileSync(path.join(source, 'config.yaml'), 'utf8'), new RegExp('environment: ' + target.businessEnvironment));
        assert.match(fs.readFileSync(path.join(source, 'config.yaml'), 'utf8'), /# keep this comment/);
        fs.writeFileSync(path.join(source, 'common/environment.uts'), `// generated\nexport const APP_ENV: string = '${target.businessEnvironment}'\n`);
        assert.equal(verifyEnvironment(f.ctx, target, source).value, target.businessEnvironment);
        assert.equal(fs.readFileSync(path.join(f.root, 'config.yaml'), 'utf8'), before);
    }
});
test('JSON build hook receives referenced environment; artifacts and both reports record verification', async t => {
    const f = fixture(t, 'json');
    for (const env of ['prod', 'dev']) {
        const target = f.target(env), report = await build(f.ctx, [target]);
        const entry = report.targets[0];
        assert.equal(entry.businessEnvironment, target.businessEnvironment);
        assert.equal(entry.environmentBinding.previous, 'testing');
        assert.equal(entry.environmentVerification.modules[0].value, target.businessEnvironment);
        const output = outputDirectory(f.ctx, target), artifactReport = JSON.parse(fs.readFileSync(path.join(output, 'build-report.json')));
        assert.equal(artifactReport.businessEnvironment, target.businessEnvironment);
        assert.equal(artifactReport.environmentVerification.value, target.businessEnvironment);
        assert.equal(fs.readFileSync(path.join(output, artifactReport.artifacts[0].name, 'index.html'), 'utf8'), target.businessEnvironment);
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, 'config.json'))).environment, 'testing');
    assert.match(fs.readFileSync(path.join(f.root, 'common/environment.uts'), 'utf8'), /testing/);
});
test('post-hook mismatches stop publication and preserve previous artifact', async t => {
    const f = fixture(t, 'json'), target = f.target('prod');
    await build(f.ctx, [target]);
    const report = path.join(outputDirectory(f.ctx, target), 'build-report.json'), before = fs.readFileSync(report, 'utf8');
    fs.appendFileSync(f.compiler, `fs.writeFileSync('common/environment.uts',"export const APP_ENV = 'testing'");`);
    await assert.rejects(() => build(f.ctx, [target], { overwrite: true }), /业务环境校验失败/);
    assert.equal(fs.readFileSync(report, 'utf8'), before);
    assert.equal(fs.existsSync(path.join(f.root, '.pack/build.lock')), false);
});
test('check and dry-run expose references without editing project files or requiring SDK', t => {
    const f = fixture(t), before = fs.readFileSync(path.join(f.root, 'config.yaml'), 'utf8');
    for (const args of [['check'], ['build', '--dry-run']]) {
        const r = spawnSync(process.execPath, ['dist/cli.js', ...args, '--project', f.root, '--platform', 'web', '--env', 'prod', '--json'], { encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        const target = JSON.parse(r.stdout).targets[0];
        assert.equal(target.businessEnvironment, 'production');
        assert.equal(target.environmentBinding.previous, 'testing');
    }
    assert.equal(fs.readFileSync(path.join(f.root, 'config.yaml'), 'utf8'), before);
});
test('invalid schema, missing fields, malformed YAML and aliases fail early', t => {
    const f = fixture(t), binding = f.ctx.config.environments.prod.environmentBinding;
    for (const text of ['other: testing', 'environment: false', 'environment: testing\nenvironment: production', 'environment: [bad', 'first: &x testing\nenvironment: *x']) {
        fs.writeFileSync(path.join(f.root, 'config.yaml'), text);
        assert.throws(() => f.target('prod'));
    }
    fs.writeFileSync(path.join(f.root, 'config.yaml'), 'environment: testing');
    binding.key = ['__proto__', 'environment']; assert.throws(() => f.target('prod'), /原型键/);
    binding.key = ['environment'];
    delete binding.source.file; writeJSON(path.join(f.root, 'packaging/pack.config.json'), f.ctx.config);
    assert.throws(() => load(f.root), /打包配置无效/);
});
test('binding paths reject traversal, excluded directories, symlinks and missing files', t => {
    const f = fixture(t), binding = f.ctx.config.environments.prod.environmentBinding;
    for (const file of ['../config.yaml', '/tmp/config.yaml', 'packaging/pack.config.json', 'node_modules/config.yaml', 'release/config.yaml', 'missing.yaml', 'common/key.pem']) {
        binding.file = file; assert.throws(() => f.target('prod'));
    }
    fs.symlinkSync(path.join(f.root, 'config.yaml'), path.join(f.root, 'alias.yaml'));
    binding.file = 'alias.yaml'; assert.throws(() => f.target('prod'), /符号链接/);
    binding.file = 'config.yaml'; binding.verify[0].file = '../outside.uts'; assert.throws(() => f.target('prod'));
});
test('verification rejects changed config, missing modules, commented exports and ambiguous exports', t => {
    const f = fixture(t), target = f.target('dev'), file = path.join(f.root, 'common/environment.uts');
    for (const text of ["/*\nexport const APP_ENV = 'testing'\n*/", "export const APP_ENV = 'production'", "export const APP_ENV = 'testing'\nexport const APP_ENV = 'testing'", "export const APP_ENV = getEnvironment()"]){
        fs.writeFileSync(file, text); assert.throws(() => verifyEnvironment(f.ctx, target, f.root), /业务环境校验失败/);
    }
    fs.unlinkSync(file); assert.throws(() => verifyEnvironment(f.ctx, target, f.root), /缺少环境绑定文件/);
    fs.writeFileSync(path.join(f.root, 'config.yaml'), 'environment: production');
    assert.throws(() => verifyEnvironment(f.ctx, target, f.root), /业务环境校验失败/);
});
test('nested binding fields resolve; projects without bindings retain behavior', t => {
    const f = fixture(t, 'json'); f.ctx.config.environments.prod.environmentBinding.key = ['app', 'environment'];
    writeJSON(path.join(f.root, 'config.json'), { app: { environment: 'testing', other: true } });
    assert.equal(environmentPlan(f.ctx, f.target('prod')).value, 'production');
    delete f.ctx.config.environments.prod.environmentBinding;
    assert.equal(environmentPlan(f.ctx, f.target('prod')), undefined);
    assert.equal(verifyEnvironment(f.ctx, f.target('prod'), f.root), undefined);
});

test('explicit references accept arbitrary export/field names and environment labels', t => {
    const f = fixture(t), binding = f.ctx.config.environments.prod.environmentBinding;
    fs.writeFileSync(path.join(f.root, 'environments/prod.uts'), "// arbitrary business names\nexport const deployment = { active: { tier: 'qa.eu-west-7' } };\n");
    binding.source.export = 'deployment'; binding.source.key = ['active', 'tier'];
    assert.equal(f.target('prod').businessEnvironment, 'qa.eu-west-7');
    for (const [format, text, keys] of [['json', '{"selected":"custom"}', ['selected']], ['yaml', 'selected: custom', ['selected']], ['module', "export const deployment = 'custom';", []]]) {
        binding.source.format = format; binding.source.key = keys;
        if (format === 'module') binding.source.export = 'deployment'; else delete binding.source.export;
        fs.writeFileSync(path.join(f.root, 'environments/prod.uts'), text);
        assert.equal(f.target('prod').businessEnvironment, 'custom');
    }
});
test('module references never execute code or resolve directories and reject changed source', t => {
    const f = fixture(t), binding = f.ctx.config.environments.prod.environmentBinding;
    fs.writeFileSync(path.join(f.root, 'environments/prod.uts'), "export const settings = (() => { throw new Error('should never execute') })()");
    assert.throws(() => f.target('prod'), /无法读取环境引用/);
    binding.source.file = 'environments'; assert.throws(() => f.target('prod'), /缺少环境绑定文件/);
    binding.source.file = 'environments/prod.uts';
    fs.writeFileSync(path.join(f.root, binding.source.file), "export const settings = {environment:'first'}");
    const target = f.target('prod');
    fs.writeFileSync(path.join(f.root, binding.source.file), "export const settings = {environment:'second'}");
    assert.throws(() => environmentPlan(f.ctx, target), /构建期间发生变化/);
});

test('invalidated references fail before taking a build lock', async t => {
    const f = fixture(t), target = f.target('prod');
    fs.writeFileSync(path.join(f.root, 'environments/prod.uts'), "export const settings = {environment:'changed'}");
    await assert.rejects(() => build(f.ctx, [target]), /构建期间发生变化/);
    assert.equal(fs.existsSync(path.join(f.root, '.pack/build.lock')), false);
});

test('same YAML file supplies bindings without an intermediate file or changing the editor selection', t => {
    const f = fixture(t);
    const original = '# single source\nenvironment: testing\nbuildEnvironments:\n  dev: testing\n  prod: custom-production\nother: unchanged\n';
    fs.writeFileSync(path.join(f.root, 'config.yaml'), original);
    for (const env of ['prod', 'dev', 'prod']) {
        const binding = f.ctx.config.environments[env].environmentBinding;
        binding.source = { file: 'config.yaml', format: 'yaml', key: ['buildEnvironments', env] };
        const target = f.target(env), expected = env === 'prod' ? 'custom-production' : 'testing';
        assert.equal(target.businessEnvironment, expected);
        const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-shared-yaml-'));
        t.after(() => fs.rmSync(work, { recursive: true, force: true }));
        makeWorkspace(f.ctx, target, work);
        const source = path.join(work, 'source'), yaml = fs.readFileSync(path.join(source, 'config.yaml'), 'utf8');
        assert.match(yaml, new RegExp('environment: ' + expected));
        assert.match(yaml, /prod: custom-production/);
        assert.match(yaml, /# single source/);
        assert.equal(fs.existsSync(path.join(source, 'common/build-environments.json')), false);
        fs.writeFileSync(path.join(source, 'common/environment.uts'), `export const APP_ENV = '${expected}'\n`);
        assert.equal(verifyEnvironment(f.ctx, target, source).value, expected);
        assert.equal(fs.readFileSync(path.join(f.root, 'config.yaml'), 'utf8'), original);
        fs.writeFileSync(path.join(source, 'config.yaml'), yaml.replace('prod: custom-production', 'prod: changed'));
        if (env === 'prod') assert.throws(() => verifyEnvironment(f.ctx, target, source), /业务环境校验失败/);
    }
});
test('same JSON file bindings reach the compiler and keep all referenced fields', async t => {
    const f = fixture(t, 'json');
    const config = { environment: 'testing', buildEnvironments: { prod: 'production' }, other: true };
    fs.writeFileSync(path.join(f.root, 'config.json'), JSON.stringify(config));
    f.ctx.config.environments.prod.environmentBinding.source = { file: 'config.json', format: 'json', key: ['buildEnvironments', 'prod'] };
    const target = f.target('prod'), report = await build(f.ctx, [target]);
    assert.equal(report.targets[0].environmentVerification.value, 'production');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.root, 'config.json'))), config);
});
test('same-file bindings reject self references, overlapping keys and inconsistent formats', t => {
    const f = fixture(t), binding = f.ctx.config.environments.prod.environmentBinding;
    binding.source = { file: 'config.yaml', format: 'yaml', key: ['environment'] };
    assert.throws(() => f.target('prod'), /源字段与目标字段/);
    for (const key of [[], ['environment', 'nested']]) {
        binding.source.key = key; assert.throws(() => f.target('prod'), /源字段与目标字段/);
    }
    binding.source.key = ['other']; binding.source.format = 'json';
    assert.throws(() => f.target('prod'), /相同的 JSON\/YAML 格式/);
    binding.source.format = 'yaml';
    fs.linkSync(path.join(f.root, 'config.yaml'), path.join(f.root, 'same.yaml'));
    binding.source.file = 'same.yaml'; binding.source.key = ['environment'];
    assert.throws(() => f.target('prod'), /源字段与目标字段/);
});
