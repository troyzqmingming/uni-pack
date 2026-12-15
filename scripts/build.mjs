import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Maintenance command for the source checkout. Runtime packages contain dist already.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const compiler = path.join(root, 'node_modules/typescript/bin/tsc');
const config = path.join(root, 'tsconfig.json');
if (process.argv.length > 2) {
    process.stderr.write('build 不接受参数；业务打包请使用 uni-pack build。\n');
    process.exit(1);
}
if (!fs.existsSync(config) || !fs.existsSync(path.join(root, 'src/cli.ts'))) {
    process.stderr.write('build 只用于工具源码仓库；已安装的工具请直接使用 uni-pack。\n');
    process.exit(1);
}
if (!fs.existsSync(compiler)) {
    process.stderr.write('缺少 TypeScript 编译器，请先在工具仓库执行 npm ci。\n');
    process.exit(1);
}
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'uni-pack-compile-'));
try {
    const output = path.join(temporary, 'dist');
    const result = spawnSync(process.execPath, [compiler, '--project', config, '--outDir', output], {
        cwd: root,
        stdio: 'inherit'
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        process.exitCode = result.status || 1;
    } else {
        const cli = path.join(output, 'cli.js');
        if (!fs.existsSync(cli)) throw new Error('编译结果缺少 dist/cli.js');
        fs.chmodSync(cli, 0o755);
        const destination = path.join(root, 'dist');
        fs.rmSync(destination, { recursive: true, force: true });
        // Copy rather than rename: the OS temporary directory may be on another volume.
        fs.cpSync(output, destination, { recursive: true });
    }
} finally {
    fs.rmSync(temporary, { recursive: true, force: true });
}
