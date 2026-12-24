import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { assets, releaseTag, verify } from './release-gate.mjs'

const manifest = version => ({ name: 'sweetgrass', version })
const repo = 'Palmetto-Interactive-LLC/Sweetgrass'
const sha = 'a'.repeat(40)
const tag = 'v2.0.0'
const ctx = {
  GITHUB_ACTOR: 'membl-runners[bot]', TRIGGERED_BY: 'membl-runners[bot]',
  GITHUB_REF: 'refs/heads/main', GITHUB_REF_PROTECTED: 'true', GITHUB_RUN_ATTEMPT: '1',
  GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: sha,
}

function fixture() {
  const delivery = {
    head_sha: sha, head_branch: 'main', head_repository: { full_name: repo },
    status: 'completed', conclusion: 'success', event: 'push',
  }
  const pulls = [{ merged_at: 'today', merge_commit_sha: sha, base: { ref: 'main', repo: { full_name: repo } } }]
  const release = { tag_name: tag, draft: false, prerelease: false,
    assets: assets.map(name => ({ name, size: 123, state: 'uploaded' })) }
  const head = { object: { sha } }
  const ref = { object: { sha } }
  const writes = []
  async function api(path, body) {
    if (path === '/git/refs') return writes.push(body)
    assert.equal(body, undefined)
    if (path === '/commits/' + sha + '/pulls') return pulls
    if (path === '/git/ref/heads/main') return head
    if (path === '/git/ref/tags/' + tag) return ref
    if (path === '/releases/tags/' + tag) return release
    assert.equal(path, '/actions/workflows/deliver.yml/runs?branch=main&event=push&per_page=1')
    return { workflow_runs: [delivery] }
  }
  return { api, delivery, pulls, release, head, ref, writes }
}

test('an explicit stable version increase is the sole tag source', () => {
  const previous = manifest('1.10.9')
  assert.equal(releaseTag(manifest('2.0.0'), previous), tag)
  assert.equal(releaseTag(manifest('1.10.10'), previous), 'v1.10.10')
  for (const bad of ['1.10.9', '1.9.0', 'v2.0.0', '02.0.0', '2.0.0-rc.1', 'latest', '1.0.1\n']) {
    assert.throws(() => releaseTag(manifest(bad), previous))
  }
  assert.throws(() => releaseTag({ version: '2.0.0', name: 'another' }, previous))
})

test('delivery and authorization are read-only, only tag creates the exact Git ref', async () => {
  const { api, writes } = fixture()
  await verify('deliver', { ...ctx, GITHUB_EVENT_NAME: 'push', GITHUB_ACTOR: 'owner' }, tag, api)
  await verify('authorize', ctx, tag, api)
  assert.deepEqual(writes, [])
  await verify('tag', ctx, tag, api)
  await verify('publish', ctx, tag, api)
  assert.deepEqual(writes, [{ ref: 'refs/tags/' + tag, sha }])
})

test('untrusted or stale requests cannot write, even on a rerun of a downstream job', async () => {
  for (const change of [
    { GITHUB_ACTOR: 'owner' }, { TRIGGERED_BY: 'owner' }, { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_REF_PROTECTED: 'false' },
    { GITHUB_REF: 'refs/tags/v2.0.0' }, { GITHUB_REPOSITORY: 'another/repo' },
  ]) {
    await assert.rejects(verify('tag', { ...ctx, ...change }, tag, assert.fail), /protected|fresh/)
  }
  for (const change of [
    f => { f.delivery.conclusion = 'failure' }, f => { f.delivery.status = 'queued' },
    f => { f.delivery.head_sha = 'old' }, f => { f.delivery.event = 'pull_request' },
    f => { f.pulls[0].merged_at = null }, f => { f.pulls[0].merge_commit_sha = 'old' },
    f => { f.head.object.sha = 'new' },
  ]) {
    const f = fixture()
    change(f)
    await assert.rejects(verify('tag', ctx, tag, f.api), /delivery|merged|moved/)
    assert.deepEqual(f.writes, [])
  }
})

test('npm waits for the exact published GitHub release with every native asset', async () => {
  for (const change of [
    f => { f.ref.object.sha = 'old' }, f => { f.release.draft = true },
    f => { f.release.assets.pop() }, f => { f.release.assets[0].state = 'pending' },
  ]) {
    const f = fixture()
    change(f)
    await assert.rejects(verify('publish', ctx, tag, f.api), /binaries/)
  }
})

test('workflow wiring leaves publication exclusively behind Membl', () => {
  const workflow = readFileSync('.github/workflows/release.yml', 'utf8')
  const deliver = readFileSync('.github/workflows/deliver.yml', 'utf8')
  const installer = readFileSync('npm/scripts/postinstall.js', 'utf8')
  assert.match(workflow, /workflow_dispatch: \{\}/)
  assert.doesNotMatch(workflow, /push:|inputs\.version|npm version/)
  assert.match(workflow, /needs: authorize/)
  assert.match(workflow, /needs: build/)
  assert.match(workflow, /needs: release/)
  for (const mode of ['authorize', 'tag', 'publish']) assert.ok(workflow.includes('release-gate.mjs ' + mode))
  for (const name of assets) {
    assert.ok(installer.includes(name))
    assert.ok(workflow.includes('artifact: ' + name))
  }
  assert.match(deliver, /release-gate.mjs deliver/)
  assert.doesNotMatch(deliver, /npm publish|contents: write|NPM_TOKEN/)
})
