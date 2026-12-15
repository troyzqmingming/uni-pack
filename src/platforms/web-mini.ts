import fs from 'node:fs';
import path from 'node:path';
import { merge, readJSON, run, treeFiles, writeJSON } from '../core.js';
import { requireFile, tools } from '../toolchain.js';
import { commandEnv } from './shared.js';
import type { Artifact, Context, Target } from '../types.js';
export async function buildWebMini(ctx: Context, t: Target, work: string): Promise<Artifact[]> {
    const source = path.join(work, 'source'), bin = tools(ctx, [t.platform]), web = t.platform === 'web';
    let output: string;
    if (ctx.config.framework === 'uni-app-x') {
        const text = await run(ctx, bin.hbuilder, ['publish', web ? 'h5' : t.platform, '--project', source], { env: commandEnv(ctx, t), log: path.join(work, 'build.log'), stage: '编译 ' + t.platform });
        if (/发行失败|编译失败|error TS\d|Build failed/i.test(text))
            throw new Error('HBuilder 编译失败: ' + text.slice(-1200));
        const candidates = (web ? ['web', 'h5'] : [t.platform]).map(p => path.join(source, 'unpackage/dist/build', p)).filter(p => fs.existsSync(p));
        if (candidates.length !== 1)
            throw new Error('没有找到唯一的本次编译发行目录');
        output = candidates[0];
    }
    else {
        const uni = path.join(ctx.root, 'node_modules/@dcloudio/vite-plugin-uni/bin/uni.js');
        requireFile(uni, 'uni Vite CLI');
        output = path.join(work, 'compiled');
        await run(ctx, process.execPath, [uni, 'build', '-p', web ? 'h5' : t.platform], {
            cwd: source,
            env: {
                ...commandEnv(ctx, t),
                UNI_INPUT_DIR: path.resolve(source, ctx.config.sourceDir || '.'),
                UNI_OUTPUT_DIR: output
            },
            log: path.join(work, 'build.log'),
            stage: '编译 ' + t.platform
        });
    }
    requireFile(output, '新生成的发行目录');
    const files = treeFiles(output);
    if (!files.length)
        throw new Error('编译产物为空');
    let verified: Record<string, unknown> = { fileCount: files.length };
    if (web)
        requireFile(path.join(output, 'index.html'), 'Web index.html');
    else {
        requireFile(path.join(output, 'app.json'), '小程序 app.json');
        // Some compilers omit developer-tool metadata; create the matching platform descriptor.
        const descriptors: Record<string, string> = {
            'mp-weixin': 'project.config.json',
            'mp-qq': 'project.config.json',
            'mp-alipay': 'mini.project.json',
            'mp-baidu': 'project.swan.json',
            'mp-toutiao': 'project.config.json'
        };
        const descriptor = descriptors[t.platform];
        if (descriptor) {
            writeJSON(path.join(output, descriptor), merge(fs.existsSync(path.join(output, descriptor)) ? readJSON(path.join(output, descriptor)) : {}, { appid: t.appid, projectname: ctx.config.project }));
            if (readJSON(path.join(output, descriptor)).appid !== t.appid)
                throw new Error('小程序 AppID 写入验证失败');
        }
        verified = { ...verified, appid: t.appid };
    }
    return [{
            file: output,
            kind: 'directory',
            signing: 'not-applicable',
            verified
        }];
}
