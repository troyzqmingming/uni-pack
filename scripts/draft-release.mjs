import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function validateTag(tag, metadata) {
    assert.match(metadata.version, /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/, 'Invalid package version');
    assert.equal(metadata.name, '@local/uni-pack', 'Unexpected package name');
    assert.equal(metadata.private, true, 'npm registry publication must remain disabled');
    assert.equal(tag, 'v' + metadata.version, 'Tag must exactly match package.json version');
}

export function releaseFiles(archive) {
    assert.ok(fs.statSync(archive).isFile(), 'Missing package archive');
    const hash = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    const checksum = archive + '.sha256';
    fs.writeFileSync(checksum, hash + '  ' + path.basename(archive) + '\n');
    return [archive, checksum];
}

/** Only unpublished drafts can be created/refreshed. No request publishes a release. */
export async function updateDraft({ repository, tag, commit, files, token, request = fetch }) {
    assert.match(repository, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
    assert.match(commit, /^[a-f0-9]{40}$/);
    assert.ok(token, 'GITHUB_TOKEN is required');
    const base = 'https://api.github.com/repos/' + repository;
    const headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2026-03-10' };
    async function api(url, options = {}) {
        const response = await request(url, { ...options, redirect: 'error', headers: { ...headers, ...options.headers } });
        assert.ok(response.ok, 'GitHub request failed: ' + response.status + ' ' + (options.method || 'GET') + ' ' + new URL(url).pathname);
        return response.status === 204 ? undefined : response.json();
    }
    // The tag endpoint is documented for published releases; list with auth to find drafts too.
    const matching = [];
    for (let page = 1; ; page++) {
        const batch = await api(base + '/releases?per_page=100&page=' + page);
        assert.ok(Array.isArray(batch), 'Expected a release listing');
        matching.push(...batch.filter(release => release.tag_name === tag));
        if (batch.length < 100) break;
    }
    assert.ok(matching.length <= 1, 'Multiple releases exist for the same tag; resolve the drafts manually');
    const existing = matching[0];
    if (existing) {
        assert.equal(existing.draft, true, 'Published release cannot be overwritten');
        assert.equal(existing.target_commitish, commit, 'Existing draft targets another commit');
    }
    const filename = path.basename(files[0]);
    const download = 'https://github.com/' + repository + '/releases/download/' + tag + '/' + filename;
    const body = 'Precompiled uni-pack package. Publish this draft after reviewing the checks.\n\n'
        + 'Install in a business project (available only after publication):\n\n'
        + '    npm install -D "' + download + '"\n'
        + '    npm exec --no -- uni-pack check\n\n'
        + 'SDK environment variables and project packaging/ configuration are still required.\n'
        + 'Commit: ' + commit + '\n';
    const release = await api(existing ? base + '/releases/' + existing.id : base + '/releases', {
        method: existing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag_name: tag, target_commitish: commit, name: tag, draft: true, prerelease: tag.includes('-'), body })
    });
    assert.equal(release.draft, true, 'Expected an unpublished draft');
    async function stillDraft() {
        const latest = await api(base + '/releases/' + release.id);
        assert.equal(latest.draft, true, 'Release was published during the workflow; asset changes stopped');
    }
    const upload = new URL(release.upload_url.split('{')[0]);
    assert.equal(upload.origin, 'https://uploads.github.com');
    assert.equal(upload.pathname, '/repos/' + repository + '/releases/' + release.id + '/assets');
    for (const file of files) {
        const name = path.basename(file);
        const old = release.assets?.find(asset => asset.name === name);
        if (old) {
            await stillDraft();
            await api(base + '/releases/assets/' + old.id, { method: 'DELETE' });
        }
        await stillDraft();
        const target = new URL(upload);
        target.searchParams.set('name', name);
        const bytes = fs.readFileSync(file);
        await api(target.href, { method: 'POST', headers: { 'Content-Type': name.endsWith('.tgz') ? 'application/gzip' : 'text/plain', 'Content-Length': String(bytes.length) }, body: bytes });
    }
    return release.html_url;
}

async function main() {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const metadata = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    assert.equal(lock.version, metadata.version, 'Lockfile version must match package.json');
    assert.equal(lock.packages?.['']?.version, metadata.version, 'Lockfile root version must match package.json');
    assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Release script is only run by GitHub Actions');
    assert.equal(process.env.GITHUB_EVENT_NAME, 'push', 'Only a tag push can create a draft');
    assert.ok(process.env.GITHUB_REF?.startsWith('refs/tags/'), 'Expected a version tag');
    const tag = process.env.GITHUB_REF.slice('refs/tags/'.length);
    validateTag(tag, metadata);
    const git = args => {
        const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
        assert.equal(result.status, 0, 'Cannot resolve release commit');
        return result.stdout.trim();
    };
    const commit = git(['rev-parse', 'HEAD']);
    assert.equal(git(['rev-parse', process.env.GITHUB_REF + '^{commit}']), commit, 'Checkout does not match tag');
    if (process.argv[2] === '--check' && process.argv.length === 3) {
        console.log('Validated ' + tag + ' at ' + commit);
        return;
    }
    assert.equal(process.argv.length, 3, 'Usage: draft-release.mjs --check | <npm-pack.json>');
    const records = JSON.parse(fs.readFileSync(path.resolve(process.argv[2]), 'utf8'));
    assert.equal(records.length, 1);
    assert.equal(records[0].name, metadata.name);
    assert.equal(records[0].version, metadata.version);
    const filename = records[0].filename;
    assert.equal(filename, 'local-uni-pack-' + metadata.version + '.tgz');
    const archive = path.join(path.dirname(path.resolve(process.argv[2])), filename);
    const files = releaseFiles(archive);
    const url = await updateDraft({ repository: process.env.GITHUB_REPOSITORY, tag, commit, files, token: process.env.GITHUB_TOKEN });
    console.log('Draft ready for manual review: ' + url);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]))
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
