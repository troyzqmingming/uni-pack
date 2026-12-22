// One-time publication of the exact version authorized by the maintainer.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const repository = 'troyzqmingming/uni-pack';
const tag = 'v0.3.0';
const commit = '378b4a067409066e1b943642737fc45f3bbf6baa';
const runId = '51012188852';
const filename = 'local-uni-pack-0.3.0.tgz';
assert.equal(process.env.GITHUB_REPOSITORY, repository);
assert.equal(process.env.GITHUB_REF, 'refs/heads/codex/publish-v0.3.0');
assert.ok(process.env.GITHUB_TOKEN);
const base = 'https://api.github.com/repos/' + repository;
const headers = {
  Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2026-03-10',
};
async function api(endpoint, options = {}) {
  const response = await fetch(base + endpoint, {
    ...options, headers: { ...headers, ...options.headers },
    signal: AbortSignal.timeout(30000),
  });
  assert.ok(response.ok, `GitHub API ${response.status}: ${endpoint}`);
  return response;
}

const deadline = Date.now() + 22 * 60 * 1000;
while (true) {
  const run = await (await api('/actions/runs/' + runId)).json();
  assert.equal(run.head_sha, commit);
  assert.equal(run.head_branch, tag);
  assert.equal(run.event, 'push');
  assert.equal(run.path, '.github/workflows/release.yml');
  console.log(`Version CI: ${run.status}, ${run.conclusion ?? 'pending'}`);
  if (run.status === 'completed') {
    assert.equal(run.conclusion, 'success', 'Version CI must pass before publication');
    break;
  }
  assert.ok(Date.now() < deadline, 'Timed out waiting for version CI');
  await new Promise(resolve => setTimeout(resolve, 15000));
}
const tagged = await (await api('/commits/' + tag)).json();
assert.equal(tagged.sha, commit, 'Version tag changed');
const matches = [];
for (let page = 1; ; page++) {
  const releases = await (await api(`/releases?per_page=100&page=${page}`)).json();
  matches.push(...releases.filter(release => release.tag_name === tag));
  if (releases.length < 100) break;
}
assert.equal(matches.length, 1, 'Expected exactly one existing version draft');
const draft = matches[0];
assert.equal(draft.draft, true, 'Never modify an already published release');
assert.equal(draft.target_commitish, commit);
const archive = draft.assets.find(asset => asset.name === filename);
const checksum = draft.assets.find(asset => asset.name === filename + '.sha256');
assert.ok(archive?.size > 0 && checksum?.size > 0, 'Missing release assets');
assert.equal(draft.assets.length, 2, 'Unexpected release assets');
const bytes = Buffer.from(await (await api('/releases/assets/' + archive.id, {
  headers: { Accept: 'application/octet-stream' },
})).arrayBuffer());
assert.equal(bytes.length, archive.size);
const checksumText = await (await api('/releases/assets/' + checksum.id, {
  headers: { Accept: 'application/octet-stream' },
})).text();
assert.equal(checksumText.trim(), crypto.createHash('sha256').update(bytes).digest('hex') + '  ' + filename);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'uni-pack-publish-'));
try {
  const file = path.join(temp, filename);
  fs.writeFileSync(file, bytes);
  const metadataResult = spawnSync('tar', ['-xOf', file, 'package/package.json'], { encoding: 'utf8' });
  assert.equal(metadataResult.status, 0, 'Cannot read package metadata');
  const metadata = JSON.parse(metadataResult.stdout);
  assert.equal(metadata.name, '@local/uni-pack');
  assert.equal(metadata.version, '0.3.0');
  assert.equal(metadata.private, true);
  const listing = spawnSync('tar', ['-tzf', file], { encoding: 'utf8' });
  assert.equal(listing.status, 0);
  assert.ok(listing.stdout.split('\n').includes('package/LICENSE'));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
// Recheck immediately before the only write operation.
const latest = await (await api('/releases/' + draft.id)).json();
assert.equal(latest.draft, true);
assert.equal(latest.target_commitish, commit);
assert.deepEqual(latest.assets.map(asset => [asset.id, asset.name, asset.size]),
  draft.assets.map(asset => [asset.id, asset.name, asset.size]));
const body = `## uni-pack 0.3.0 试用版

本地 uni-app / uni-app x 打包工具，支持按平台、渠道和 dev/prod 环境组织构建。

### 安装

\`\`\`sh
npm install -D "https://github.com/${repository}/releases/download/${tag}/${filename}"
npm exec --no -- uni-pack --version
\`\`\`

要求 macOS、Node.js >= 20.19.0，并自行准备对应平台 SDK、编译器和签名材料。请阅读仓库 README、GUIDE 和 VERIFICATION。

### 验证与限制

- 130 项本地回归测试通过；发布 CI 在 Node.js 20.19.0 / 24 上测试通过。
- 实际 tgz 安装、离线锁文件恢复、CLI、模拟 Web 构建及跨项目停止隔离通过。
- 最新环境绑定配置变更尚未重新验收完整 APK/HAP/IPA；iOS 生产签名 IPA 尚未实包验收。
- 原生平台生产使用前，请在自己的 SDK、签名和设备环境完成真实构建与安装验收。

下载 tgz 与 .sha256 文件可校验完整性。此包通过 GitHub Release 分发，不发布到 npm registry。

Commit: ${commit}
`;
const published = await (await api('/releases/' + draft.id, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'v0.3.0 — 试用版', body, prerelease: true, draft: false }),
})).json();
assert.equal(published.draft, false);
assert.equal(published.prerelease, true);
console.log('Published: ' + published.html_url);
