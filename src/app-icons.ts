import fs from 'node:fs';
import path from 'node:path';
import { localPath, readJSON } from './core.js';
import type { Context, Target } from './types.js';

function manifestIcon(source: string, relative: unknown): string {
    if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) throw new Error('应用图标必须为项目内的 PNG 相对路径');
    const file = path.resolve(source, relative), base = fs.realpathSync(source);
    if (!file.startsWith(path.resolve(source) + path.sep) || !fs.realpathSync(file).startsWith(base + path.sep)) throw new Error('应用图标路径越界');
    return file;
}
function png(file: string, size?: number): Buffer {
    const bytes = fs.readFileSync(file);
    if (!file.toLowerCase().endsWith('.png') || bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('应用图标必须为 PNG: ' + file);
    if (size && (bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size)) throw new Error(`应用图标尺寸必须为 ${size}x${size}: ${file}`);
    return bytes;
}
export function applyAndroidIcons(ctx: Context, t: Target, source: string, native: string): boolean {
    const manifest = readJSON(path.join(source, 'manifest.json'));
    const icons = manifest['app-android']?.distribute?.icons ?? manifest.app?.distribute?.icons?.android;
    const selected: { file: string; density: string; size?: number }[] = [];
    if (t.icon) selected.push({ file: localPath(ctx, t.icon), density: 'xxxhdpi' });
    else for (const [density, size] of Object.entries({ hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 })) {
        if (icons?.[density]) selected.push({ file: manifestIcon(source, icons[density]), density, size });
    }
    if (!selected.length) return false;
    const validated = selected.map(icon => ({ ...icon, bytes: png(icon.file, icon.size) }));
    const file = path.join(native, 'app/src/main/AndroidManifest.xml');
    const xml = fs.readFileSync(file, 'utf8');
    if (!/<application\b/.test(xml)) throw new Error('AndroidManifest.xml 缺少 application 节点');
    for (const icon of validated) {
        const dest = path.join(native, 'app/src/main/res', 'mipmap-' + icon.density, 'uni_pack_icon.png');
        fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, icon.bytes);
    }
    const next = xml.replace(/<application\b[^>]*>/, tag => tag.replace(/\s+android:(?:icon|roundIcon)\s*=\s*(['"])[\s\S]*?\1/g, '').replace('<application', '<application android:icon="@mipmap/uni_pack_icon" android:roundIcon="@mipmap/uni_pack_icon"'));
    fs.writeFileSync(file, next);
    return true;
}
export function applyIOSIcon(ctx: Context, t: Target, source: string, native: string): boolean {
    const manifest = readJSON(path.join(source, 'manifest.json'));
    const relative = manifest['app-ios']?.distribute?.icons?.appstore ?? manifest.app?.distribute?.icons?.ios?.appstore;
    if (!t.icon && !relative) return false;
    const file = t.icon ? localPath(ctx, t.icon) : manifestIcon(source, relative);
    const bytes = png(file, 1024), catalog = path.join(native, 'App/Assets.xcassets/AppIcon.appiconset');
    fs.mkdirSync(catalog, { recursive: true });
    fs.writeFileSync(path.join(catalog, 'AppIcon.png'), bytes);
    fs.writeFileSync(path.join(catalog, 'Contents.json'), JSON.stringify({ images: [{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }], info: { author: 'uni-pack', version: 1 } }, null, 2) + '\n');
    return true;
}
