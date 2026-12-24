import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'

const repo = 'Palmetto-Interactive-LLC/Sweetgrass'
const main = 'refs/heads/main'
const bot = 'membl-runners[bot]'
export const assets = [
  'beads-server-darwin-arm64', 'beads-server-darwin-x64',
  'beads-server-linux-x64', 'beads-server-win32-x64.exe',
]

class ReleaseError extends Error {}

function requireThat(condition, reason) {
  if (!condition) throw new ReleaseError(reason)
}

function versionParts(pkg) {
  const number = '(0|[1-9][0-9]*)'
  requireThat(pkg.name === 'sweetgrass' && typeof pkg.version === 'string' &&
    new RegExp('^' + [number, number, number].join('\\.') + '$').test(pkg.version),
    'The npm package must have an exact stable major.minor.patch version.')
  const parts = pkg.version.split('.').map(Number)
  requireThat(parts.every(Number.isSafeInteger), 'Version components exceed npm limits.')
  return parts
}

// No version input or automatic bump. Compare the reviewed npm package with
// the first parent of the squash merge, never with the frontend manifest.
export function releaseTag(current, previous) {
  const before = versionParts(previous)
  const after = versionParts(current)
  const changed = after.findIndex((part, i) => part !== before[i])
  requireThat(changed !== -1 && after[changed] > before[changed],
    'The main commit must explicitly increase npm/package.json version.')
  return 'v' + current.version
}

export async function verify(mode, ctx, tag, api) {
  const sha = ctx.GITHUB_SHA
  requireThat(['deliver', 'authorize', 'tag', 'publish'].includes(mode) &&
    ctx.GITHUB_REPOSITORY === repo && ctx.GITHUB_REF === main &&
    ctx.GITHUB_REF_PROTECTED === 'true' && /^[a-f0-9]{40}$/.test(sha),
    'A protected Sweetgrass main commit is required.')
  if (mode === 'deliver') {
    requireThat(ctx.GITHUB_EVENT_NAME === 'push', 'Delivery must run on push.')
  } else {
    requireThat(ctx.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      ctx.GITHUB_RUN_ATTEMPT === '1' && ctx.GITHUB_ACTOR === bot && ctx.TRIGGERED_BY === bot,
      'Use a fresh Release request in Membl.')
    const runs = await api('/actions/workflows/deliver.yml/runs?branch=main&event=push&per_page=1')
    const last = runs.workflow_runs[0]
    requireThat(last?.head_sha === sha && last.head_branch === 'main' &&
      last.head_repository?.full_name === repo && last.event === 'push' &&
      last.status === 'completed' && last.conclusion === 'success',
      'The latest main delivery must have succeeded for this commit.')
  }

  const pulls = await api('/commits/' + sha + '/pulls')
  requireThat(pulls.some(pr => pr.merged_at && pr.merge_commit_sha === sha &&
    pr.base.ref === 'main' && pr.base.repo.full_name === repo), 'A merged main PR is required.')
  const head = await api('/git/ref/heads/main')
  requireThat(head.object.sha === sha, 'Main has moved since the release request.')

  if (mode === 'tag') {
    // Creating a ref is atomic. An existing tag must never be reused or moved.
    await api('/git/refs', { ref: 'refs/tags/' + tag, sha })
  } else if (mode === 'publish') {
    const ref = await api('/git/ref/tags/' + tag)
    const release = await api('/releases/tags/' + tag)
    requireThat(ref.object.sha === sha && release.tag_name === tag &&
      release.draft === false && release.prerelease === false &&
      assets.every(name => release.assets.some(file =>
        file.name === name && file.state === 'uploaded' && file.size > 0)),
      'The approved tag and all four published binaries must match before npm publication.')
  }
}

async function github(path, body) {
  const response = await fetch('https://api.github.com/repos/' + repo + path, {
    headers: { authorization: 'Bearer ' + process.env.GH_TOKEN, 'content-type': 'application/json' },
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(30000),
  })
  requireThat(response.ok, 'GitHub could not verify this release or the tag already exists.')
  return response.json()
}

requireThat(typeof import.meta.main === 'boolean', 'The release gate needs Node 24.2 or later.')
if (import.meta.main) {
  try {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
    requireThat(git('rev-parse', 'HEAD') === process.env.GITHUB_SHA, 'Unexpected checkout.')
    const current = JSON.parse(readFileSync('npm/package.json', 'utf8'))
    const previous = JSON.parse(git('show', 'HEAD^1:npm/package.json'))
    const tag = releaseTag(current, previous)
    await verify(process.argv[2], process.env, tag, github)
    appendFileSync(process.env.GITHUB_OUTPUT, 'tag=' + tag + '\n')
  } catch (error) {
    console.error('::error::' + (error instanceof ReleaseError ? error.message : 'Release verification failed.'))
    process.exitCode = 1
  }
}
