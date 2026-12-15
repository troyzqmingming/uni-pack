import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateTag, releaseFiles, updateDraft } from '../scripts/draft-release.mjs';

const commit = 'a'.repeat(40);
const metadata = { name: '@local/uni-pack', version: '0.3.0', private: true };
function fixture(t) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uni-pack-release-test-'));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    const file = path.join(folder, 'local-uni-pack-0.3.0.tgz');
    fs.writeFileSync(file, 'release test fixture');
    return releaseFiles(file);
}
const json = (value, status = 200) => new Response(value === undefined ? null : JSON.stringify(value), { status });
const release = {
    id: 7, tag_name: 'v0.3.0', draft: true, target_commitish: commit, assets: [],
    upload_url: 'https://uploads.github.com/repos/owner/repo/releases/7/assets{?name,label}',
    html_url: 'https://github.com/owner/repo/releases/tag/v0.3.0'
};
const options = files => ({ repository: 'owner/repo', tag: 'v0.3.0', commit, token: 'fixture-token', files });

test('release tag and private npm metadata must match the packaged version', () => {
    assert.doesNotThrow(() => validateTag('v0.3.0', metadata));
    assert.throws(() => validateTag('v0.3.1', metadata), /Tag/);
    assert.throws(() => validateTag('v0.3.0', { ...metadata, private: false }), /disabled/);
});
test('checksum asset describes the exact tgz content and filename', t => {
    const [file, checksum] = fixture(t);
    assert.equal(fs.readFileSync(checksum, 'utf8'), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') + '  ' + path.basename(file) + '\n');
});
test('new release remains a draft and receives archive and checksum', async t => {
    const calls = [];
    const request = async (url, init) => {
        calls.push({ url, init });
        if (url.includes('/releases?')) return json([]);
        return json(release, init.method === 'POST' ? 201 : 200);
    };
    assert.equal(await updateDraft({ ...options(fixture(t)), request }), release.html_url);
    const created = calls.find(c => c.init.method === 'POST' && c.url.endsWith('/releases'));
    assert.equal(JSON.parse(created.init.body).draft, true);
    assert.equal(calls.filter(c => c.url.startsWith('https://uploads.github.com/')).length, 2);
    assert.ok(calls.every(c => c.init.redirect === 'error'));
});
test('published releases and drafts from another commit are never modified', async t => {
    const files = fixture(t);
    for (const value of [{ ...release, draft: false }, { ...release, target_commitish: 'b'.repeat(40) }]) {
        const calls = [];
        await assert.rejects(() => updateDraft({ ...options(files), request: async (url, init) => { calls.push(init.method || 'GET'); return json([value]); } }), /cannot be overwritten|another commit/);
        assert.deepEqual(calls, ['GET']);
    }
});
test('rerunning an unpublished draft refreshes only its expected assets', async t => {
    const files = fixture(t), calls = [];
    const draft = { ...release, assets: files.map((file, i) => ({ id: 20 + i, name: path.basename(file) })) };
    const request = async (url, init) => { calls.push({ url, method: init.method || 'GET' }); return url.includes('/releases?') ? json([draft]) : init.method === 'DELETE' ? json(undefined, 204) : json(draft); };
    await updateDraft({ ...options(files), request });
    assert.equal(calls.filter(c => c.method === 'PATCH').length, 1);
    assert.equal(calls.filter(c => c.method === 'DELETE').length, 2);
    assert.equal(calls.filter(c => c.method === 'POST').length, 2);
});
test('publication during the workflow stops subsequent asset changes', async t => {
    const calls = [];
    const request = async (url, init) => {
        calls.push({ url, method: init.method || 'GET' });
        if (url.endsWith('/releases/7') && !init.method) return json({ ...release, draft: false });
        if (url.includes('/releases?')) return json([release]);
        return json({ ...release, assets: [{ id: 20, name: 'local-uni-pack-0.3.0.tgz' }] });
    };
    await assert.rejects(() => updateDraft({ ...options(fixture(t)), request }), /published during/);
    assert.equal(calls.some(c => c.method === 'DELETE' || c.url.startsWith('https://uploads.github.com/')), false);
});
test('API authorization failures are not mistaken for a missing release', async t => {
    const calls = [];
    await assert.rejects(() => updateDraft({ ...options(fixture(t)), request: async (url, init) => { calls.push(init.method || 'GET'); return json({}, 403); } }), /403/);
    assert.deepEqual(calls, ['GET']);
});

test('draft discovery follows release pagination', async t => {
    const calls = [];
    const request = async (url, init) => {
        calls.push(url);
        if (new URL(url).searchParams.get('page') === '1') return json(Array.from({ length: 100 }, (_, i) => ({ tag_name: 'old-' + i })));
        if (new URL(url).searchParams.get('page') === '2') return json([release]);
        return json(release);
    };
    await updateDraft({ ...options(fixture(t)), request });
    assert.ok(calls.some(url => url.endsWith('page=2')));
});
test('ambiguous drafts stop before any mutation', async t => {
    const methods = [];
    await assert.rejects(() => updateDraft({ ...options(fixture(t)), request: async (url, init) => {
        methods.push(init.method || 'GET');
        return json([release, { ...release, id: 8 }]);
    } }), /Multiple releases/);
    assert.deepEqual(methods, ['GET']);
});
