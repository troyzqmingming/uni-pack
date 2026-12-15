import { buildAndroid } from './android.js';
import { buildHarmony } from './harmony.js';
import { buildIOS } from './ios.js';
import { buildWebMini } from './web-mini.js';
import type { Artifact, Context, Target } from '../types.js';
export async function buildAdapter(ctx: Context, t: Target, work: string, offline = false): Promise<Artifact[]> {
    if (offline && t.platform !== 'android')
        throw new Error('--offline-deps 目前仅适用于 Android Gradle 依赖缓存，不等同于无需账号授权');
    if (t.platform === 'android')
        return buildAndroid(ctx, t, work, offline);
    if (t.platform === 'harmony')
        return buildHarmony(ctx, t, work);
    if (t.platform === 'ios')
        return buildIOS(ctx, t, work);
    return buildWebMini(ctx, t, work);
}
