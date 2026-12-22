import fs from 'node:fs';
import path from 'node:path';
import JSON5 from 'json5';
import { parseDocument } from 'yaml';
import type { Context, Target, EnvironmentBinding } from './types.js';

export interface EnvironmentPlan {
    file: string;
    format: 'json' | 'yaml';
    key: string[];
    source: EnvironmentBinding['source'];
    previous: string;
    value: string;
    verify: { file: string; export: string }[];
}
export interface EnvironmentVerification {
    value: string;
    modules: { file: string; export: string; value: string }[];
}
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
/** Bindings operate only on regular project files that survive workspace copying. */
function bindingPath(ctx: Context, root: string, file: string, required: boolean): string {
    const parts = file.split(/[\\/]/);
    const output = path.relative(ctx.root, path.resolve(ctx.root, ctx.config.outputDir));
    if (path.isAbsolute(file) || file.includes('\\') || parts.some(p => !p || p === '.' || p === '..' ||
        ['packaging', 'node_modules', '.git', '.offline', '.pack', 'unpackage', '.gradle', 'oh_modules', '.hvigor'].includes(p)) ||
        file === output || file.startsWith(output + '/') ||
        /\.(?:keystore|jks|p12|p7b|cer|mobileprovision|pem)$/.test(file) ||
        ['pack.local.json', 'pack.signing.env', 'offline.android.local.json'].includes(parts.at(-1)!))
        throw new Error(`环境绑定文件必须是参与编译的项目相对路径: ${file}`);
    let current = root;
    for (const part of parts) {
        current = path.join(current, part);
        const stat = fs.lstatSync(current, { throwIfNoEntry: false });
        if (stat?.isSymbolicLink()) throw new Error(`环境绑定文件不允许符号链接: ${file}`);
    }
    if (required && !fs.statSync(current, { throwIfNoEntry: false })?.isFile())
        throw new Error(`缺少环境绑定文件: ${file}`);
    return current;
}
function readYaml(text: string) {
    const doc = parseDocument(text, { uniqueKeys: true });
    if (doc.errors.length) throw new Error('环境绑定 YAML 无效');
    return { doc, data: doc.toJS({ maxAliasCount: 0 }) };
}
function property(data: unknown, keys: string[]): unknown {
    let value: unknown = data;
    for (const key of keys) {
        if (forbidden.has(key)) throw new Error('环境绑定字段不允许原型键');
        if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key))
            throw new Error(`环境绑定字段不存在: ${keys.join('.')}`);
        value = (value as Record<string, unknown>)[key];
    }
    return value;
}
/** A single literal export, parsed as data. Never import or execute project modules. */
function moduleLiteral(text: string, name: string): unknown {
    const prefix = String.raw`\s*(?:(?://[^\n]*(?:\n|$)|/\*[\s\S]*?\*/)\s*)*`;
    const expression = new RegExp('^' + prefix + 'export\\s+const\\s+' + name + '\\s*(?::\\s*string\\s*)?=\\s*([\\s\\S]*?)\\s*;?' + prefix + '$');
    const match = text.match(expression);
    if (!match) throw new Error(`环境模块必须仅包含直接字面量导出: ${name}`);
    try { return JSON5.parse(match[1]); }
    catch { throw new Error(`环境模块必须导出静态 JSON5 字面量: ${name}`); }
}
function sourceValue(ctx: Context, binding: EnvironmentBinding, root: string): string {
    const source = binding.source;
    const file = bindingPath(ctx, root, source.file, true);
    const text = fs.readFileSync(file, 'utf8');
    let data: unknown;
    try {
        data = source.format === 'module' ? moduleLiteral(text, source.export!) :
            source.format === 'yaml' ? readYaml(text).data : JSON5.parse(text);
    } catch { throw new Error(`无法读取环境引用 ${source.file}；需要静态 JSON/YAML 或单一字面量导出`); }
    const value = property(data, source.key || []);
    if (typeof value !== 'string' || !value.trim()) throw new Error(`环境引用必须指向非空字符串: ${source.file}`);
    return value;
}
function readBinding(ctx: Context, binding: EnvironmentBinding, root: string) {
    const file = bindingPath(ctx, root, binding.file, true);
    const text = fs.readFileSync(file, 'utf8');
    const yaml = binding.format === 'yaml' ? readYaml(text) : undefined;
    let data: any;
    try { data = yaml ? yaml.data : JSON5.parse(text); }
    catch { throw new Error(`环境绑定配置无效: ${binding.file}`); }
    const value = property(data, binding.key);
    if (typeof value !== 'string') throw new Error(`环境绑定字段必须是已存在的字符串: ${binding.key.join('.')}`);
    return { file, document: yaml?.doc, data, value };
}
export function environmentPlan(ctx: Context, t: Target): EnvironmentPlan | undefined {
    const binding = t.environmentBinding;
    if (!binding) return undefined;
    const targetFile = bindingPath(ctx, ctx.root, binding.file, true);
    const sourceFile = bindingPath(ctx, ctx.root, binding.source.file, true);
    const targetStat = fs.statSync(targetFile), sourceStat = fs.statSync(sourceFile);
    if (targetStat.dev === sourceStat.dev && targetStat.ino === sourceStat.ino) {
        if (binding.source.format !== binding.format)
            throw new Error('同文件环境绑定必须使用相同的 JSON/YAML 格式');
        const sourceKey = binding.source.key || [];
        const overlaps = (a: string[], b: string[]) => a.every((key, index) => b[index] === key);
        if (overlaps(sourceKey, binding.key) || overlaps(binding.key, sourceKey))
            throw new Error('同文件环境绑定的源字段与目标字段不能相同或互相包含');
    }
    const current = readBinding(ctx, binding, ctx.root);
    const value = sourceValue(ctx, binding, ctx.root);
    if (t.businessEnvironment !== undefined && t.businessEnvironment !== value) throw new Error('业务环境引用在构建期间发生变化');
    for (const check of binding.verify || []) {
        bindingPath(ctx, ctx.root, check.file, false);
        if (!/\.(?:uts|ts|js)$/.test(check.file)) throw new Error('环境验证模块必须是 uts/ts/js 文件');
        if ([binding.file, binding.source.file].includes(check.file)) throw new Error('环境验证模块不能覆盖引用源或目标配置');
    }
    return { file: binding.file, format: binding.format, key: binding.key, source: binding.source, previous: current.value, value, verify: binding.verify || [] };
}
export function applyEnvironment(ctx: Context, t: Target, source: string): void {
    const plan = environmentPlan(ctx, t);
    if (!plan) return;
    const binding = t.environmentBinding!;
    if (sourceValue(ctx, binding, source) !== plan.value) throw new Error('暂存环境引用与选中的环境不一致');
    const current = readBinding(ctx, binding, source);
    if (current.document) {
        current.document.setIn(plan.key, plan.value);
        fs.writeFileSync(current.file, String(current.document));
    } else {
        const parent = property(current.data, plan.key.slice(0, -1)) as Record<string, unknown>;
        parent[plan.key.at(-1)!] = plan.value;
        fs.writeFileSync(current.file, JSON.stringify(current.data, null, 2) + '\n');
    }
}
/** Checks source configuration after compiler hooks; this is not a binary endpoint audit. */
export function verifyEnvironment(ctx: Context, t: Target, source: string): EnvironmentVerification | undefined {
    const binding = t.environmentBinding;
    if (!binding) return undefined;
    const expected = t.businessEnvironment;
    if (sourceValue(ctx, binding, source) !== expected || readBinding(ctx, binding, source).value !== expected)
        throw new Error(`业务环境校验失败: ${binding.file} 与环境引用不一致`);
    const modules = (binding.verify || []).map(check => {
        const file = bindingPath(ctx, source, check.file, true);
        let value: unknown;
        try { value = moduleLiteral(fs.readFileSync(file, 'utf8'), check.export); } catch { /* reported below */ }
        if (value !== expected) throw new Error(`业务环境校验失败: ${check.file} 的 ${check.export} 与环境引用不一致`);
        return { ...check, value: expected! };
    });
    return { value: expected!, modules };
}
