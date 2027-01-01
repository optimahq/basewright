// A release of several packages, end to end: release.sh and publish.sh
// (actions/release) on a bare "origin" and a fresh clone that plays the runner,
// with a stub gh; the version and range changes (scripts/bump-packages.mjs);
// the checks of a PR (actions/pr-checks/dangerfile.mjs); and actions/publish-npm
// with a stub npm.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { acceptsRange, bumpPackages, raiseRange, rangeProblems } from '../scripts/bump-packages.mjs'
import { PACKAGES_FILE, readPackages } from '../scripts/release-plan.mjs'
import { releasesOf } from '../scripts/release-title.mjs'
import { REPO_ROOT, ROOT, gitRepo, isolatedEnv, tempDir, writeFile } from './helpers.mjs'

const json = value => `${JSON.stringify(value, null, 2)}\n`
const contractManifest = { name: '@x/contract', version: '1.0.0' }
const clientManifest = {
  name: '@x/client',
  version: '0.3.0',
  peerDependencies: { '@x/contract': '^1.0.0', react: '^19.0.0' },
  devDependencies: { '@x/contract': '*' },
}
const FILES = {
  [PACKAGES_FILE]: json([
    { name: 'contract', path: 'packages/contract', majorTag: true },
    { name: 'client', path: 'packages/client' },
  ]),
  'package.json': json({ name: 'root', private: true, workspaces: ['packages/*'] }),
  'package-lock.json': json({
    name: 'root',
    lockfileVersion: 3,
    packages: {
      '': { name: 'root', workspaces: ['packages/*'] },
      'node_modules/@x/contract': { resolved: 'packages/contract', link: true },
      'packages/client': clientManifest,
      'packages/contract': contractManifest,
    },
  }),
  'packages/contract/package.json': json(contractManifest),
  'packages/client/package.json': json(clientManifest),
}
const BOTH = 'feat: release contract v1.1.0, client v0.4.0'

// main released as contract 1.0.0 and client 0.3.0, and dev ahead of it with
// COMMITS ([message, ...folders]), both pushed.
function releasePr(t, { title = BOTH, commits = [['feat: route', 'contract', 'client']] } = {}) {
  const env = isolatedEnv(t)
  const origin = tempDir(t)
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', origin], { env })
  const { dir, git } = gitRepo(t, env, FILES)
  git('remote', 'add', 'origin', origin)
  for (const tag of ['contract-v1.0.0', 'client-v0.3.0', 'contract-v1']) git('tag', tag)
  git('push', '--quiet', '--tags', 'origin', 'main')
  git('switch', '--quiet', '-c', 'dev')
  commits.forEach(([message, ...folders], index) => {
    for (const folder of folders) writeFile(dir, `packages/${folder}/index.ts`, `${index}\n`)
    git('add', '-A')
    git('commit', '--quiet', '-m', message)
  })
  git('push', '--quiet', 'origin', 'dev')
  return { env, origin, dir, git, title, head: git('rev-parse', 'HEAD').trim() }
}

const originGit = (ctx, ...args) =>
  execFileSync('git', ['--git-dir', ctx.origin, ...args], { env: ctx.env, encoding: 'utf8' }).trim()
const refs = ctx => originGit(ctx, 'for-each-ref', '--format=%(refname) %(objectname)')
const manifest = (ctx, name) =>
  JSON.parse(originGit(ctx, 'show', `main:packages/${name}/package.json`))

// SCRIPT of actions/release in CLONE, by default a fresh one at the PR's head.
function run(t, ctx, script, { clone, ...extraEnv } = {}) {
  if (!clone) {
    clone = tempDir(t)
    execFileSync('git', ['clone', '--quiet', ctx.origin, clone], { env: ctx.env })
    execFileSync('git', ['checkout', '--quiet', '--detach', ctx.head], { cwd: clone, env: ctx.env })
  }
  const temp = tempDir(t)
  const outputFile = join(temp, 'output')
  writeFileSync(outputFile, '')
  const result = spawnSync('bash', [join(ROOT, 'actions', 'release', script)], {
    cwd: clone,
    encoding: 'utf8',
    env: {
      ...ctx.env,
      AUTO_BASE_BRANCH: 'dev',
      AUTO_RELEASE_BRANCH: 'main',
      GITHUB_OUTPUT: outputFile,
      RUNNER_TEMP: temp,
      HEAD_SHA: ctx.head,
      PR_TITLE: ctx.title,
      ...extraEnv,
    },
  })
  const output = Object.fromEntries(
    readFileSync(outputFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  )
  return { status: result.status, log: result.stdout + result.stderr, output, clone }
}

test('release: one commit bumps every package, its ranges and the lockfile, and has every tag', t => {
  const ctx = releasePr(t)
  const result = run(t, ctx, 'release.sh')
  assert.equal(result.status, 0, result.log)
  const { sha } = result.output
  assert.equal(result.output.tag, '')
  assert.deepEqual(JSON.parse(result.output.packages), [
    { name: 'contract', path: 'packages/contract', version: '1.1.0', tag: 'contract-v1.1.0' },
    { name: 'client', path: 'packages/client', version: '0.4.0', tag: 'client-v0.4.0' },
  ])

  // Only contract asks for a moving major tag.
  for (const ref of ['main', 'dev', 'contract-v1.1.0', 'client-v0.4.0', 'contract-v1']) {
    assert.equal(originGit(ctx, 'rev-parse', `${ref}^{commit}`), sha, ref)
  }
  assert.equal(originGit(ctx, 'tag', '--list', 'client-v0', 'v*'), '')
  assert.equal(originGit(ctx, 'rev-parse', 'main^'), ctx.head)
  assert.equal(
    originGit(ctx, 'log', '-1', '--format=%s', 'main'),
    'chore(release): contract 1.1.0, client 0.4.0',
  )

  const client = manifest(ctx, 'client')
  assert.equal(manifest(ctx, 'contract').version, '1.1.0')
  assert.equal(client.version, '0.4.0')
  assert.deepEqual(client.peerDependencies, { '@x/contract': '^1.1.0', react: '^19.0.0' })
  assert.deepEqual(client.devDependencies, { '@x/contract': '*' })
  const lock = JSON.parse(originGit(ctx, 'show', 'main:package-lock.json')).packages
  assert.deepEqual(lock['packages/client'], client)
  assert.equal(lock['packages/contract'].version, '1.1.0')
})

test('release: a re-run has the same output and creates nothing', t => {
  const ctx = releasePr(t)
  const first = run(t, ctx, 'release.sh')
  const before = refs(ctx)
  const again = run(t, ctx, 'release.sh')
  assert.equal(again.status, 0, again.log)
  assert.match(again.log, /client-v0\.4\.0 already exists/)
  assert.deepEqual(again.output, first.output)
  assert.equal(refs(ctx), before)

  // A missing major tag is the one thing it repairs.
  ctx.git('push', '--quiet', 'origin', ':refs/tags/contract-v1')
  assert.match(run(t, ctx, 'release.sh').log, /Moved contract-v1 to contract-v1\.1\.0/)
  assert.equal(refs(ctx), before)
})

test('release: only the package that changed, and the other one is untouched', t => {
  const ctx = releasePr(t, {
    title: 'fix: release contract v1.0.1',
    commits: [['fix: shape', 'contract']],
  })
  const result = run(t, ctx, 'release.sh')
  assert.equal(result.status, 0, result.log)
  assert.deepEqual(
    JSON.parse(result.output.packages).map(({ tag }) => tag),
    ['contract-v1.0.1'],
  )
  assert.deepEqual(manifest(ctx, 'client'), clientManifest)
  assert.equal(originGit(ctx, 'tag', '--list', 'client-*'), 'client-v0.3.0')
})

test('release: pushes everything or nothing', t => {
  const moved = releasePr(t)
  moved.git('commit', '--quiet', '--allow-empty', '-m', 'fix: later')
  moved.git('push', '--quiet', 'origin', 'dev')
  const wrongTitle = releasePr(t, { title: 'feat: release client v0.4.0' })
  const halfTagged = releasePr(t)
  halfTagged.git('tag', 'contract-v1.1.0')
  halfTagged.git('push', '--quiet', 'origin', 'contract-v1.1.0')
  const unknown = releasePr(t, { title: 'feat: release server v1.0.0' })

  for (const [ctx, pattern] of [
    [moved, /moved during the release, so nothing was pushed/],
    [wrongTitle, /its head computes 'feat: release contract v1\.1\.0, client v0\.4\.0'/],
    [halfTagged, /already exist, but not client-v0\.4\.0/],
    [unknown, /names 'server', which this repo does not release/],
  ]) {
    const before = refs(ctx)
    const result = run(t, ctx, 'release.sh')
    assert.equal(result.status, 1, result.log)
    assert.match(result.log, pattern)
    assert.equal(refs(ctx), before)
    assert.equal(result.output.packages, undefined)
  }
})

test('releasesOf: what either kind of title names', t => {
  const { dir } = gitRepo(t, isolatedEnv(t), FILES)
  const tagsOf = title => releasesOf(title, dir).map(({ tag, major }) => [tag, major])
  assert.deepEqual(tagsOf('feat: release v1.4.0'), [['v1.4.0', 'v1']])
  assert.deepEqual(tagsOf(BOTH), [
    ['contract-v1.1.0', 'contract-v1'],
    ['client-v0.4.0', ''],
  ])
  assert.deepEqual(tagsOf('feat: something else'), [])
})

test('ranges: raised with their operator; `*` and links stay; others are refused', t => {
  for (const [range, expected] of [
    ['^1.0.0', '^2.0.0'],
    ['~1.2', '~2.0.0'],
    ['1.0.0', '2.0.0'],
    ['*', '*'],
    ['workspace:^', 'workspace:^'],
    ['>=1 <3', null],
    ['^1.0.0 || ^2.0.0', null],
  ]) {
    assert.equal(raiseRange(range, '2.0.0'), expected, range)
  }

  const range = { ...clientManifest, peerDependencies: { '@x/contract': '>=1 <3' } }
  const { dir, git } = gitRepo(t, isolatedEnv(t), {
    ...FILES,
    'packages/client/package.json': json(range),
  })
  const releases = [
    { path: 'packages/contract', version: '1.1.0' },
    { path: 'packages/client', version: '0.4.0' },
  ]
  assert.throws(() => bumpPackages(releases, dir), /">=1 <3", which a release cannot raise/)
  assert.equal(git('status', '--porcelain'), '', 'nothing was written')
})

test('acceptsRange: as npm reads a range', () => {
  for (const [range, version, expected] of [
    ['^1.0.0', '1.9.0', true],
    ['^1.0.0', '2.0.0', false],
    ['^1', '2.0.0', false],
    ['^0.1.0', '0.1.9', true],
    ['^0.1.0', '0.2.0', false],
    ['^0.0.3', '0.0.4', false],
    ['~1.2.0', '1.2.5', true],
    ['~1.2.0', '1.3.0', false],
    ['1.0.0', '1.0.1', false],
    ['*', '9.0.0', true],
    ['workspace:^', '9.0.0', true],
    ['>=1 <3', '2.0.0', null],
  ]) {
    assert.equal(acceptsRange(range, version), expected, `${range} ${version}`)
  }
})

test('rangeProblems: a released package another one refuses, unless that is released too', t => {
  const problems = (range, version, { withClient = false } = {}) => {
    const client = { ...clientManifest, peerDependencies: { '@x/contract': range } }
    const { dir } = gitRepo(t, isolatedEnv(t), {
      ...FILES,
      'packages/client/package.json': json(client),
    })
    const [contract, other] = readPackages(dir)
    const plan = [{ ...contract, version }, ...(withClient ? [{ ...other, version: '1.0.0' }] : [])]
    return rangeProblems(plan, [contract, other], dir)
  }
  assert.deepEqual(problems('^1.0.0', '1.1.0'), [])
  const [refused] = problems('^1.0.0', '2.0.0')
  assert.match(refused, /`contract` goes to v2\.0\.0, but `client` accepts only `\^1\.0\.0`/)
  assert.deepEqual(problems('^1.0.0', '2.0.0', { withClient: true }), [])
  assert.match(problems('>=1 <3', '1.1.0', { withClient: true })[0], /which a release cannot read/)
})

// ---- the PR checks -----------------------------------------------------------
// dangerfile.mjs as Danger runs it, its globals stubbed, on CTX's PR: what it
// reports.
function danger(ctx, kind, { title, head, labels }) {
  const pr = {
    title,
    body: 'Text.',
    head: { ref: head },
    base: { ref: kind === 'release' ? 'main' : 'dev', repo: { name: 'r', owner: { login: 'o' } } },
    author_association: 'OWNER',
    assignees: [{ login: 'me' }],
    labels: labels.map(name => ({ name })),
    number: 1,
  }
  const script = `
    const out = { fail: [], warn: [], message: [] }
    for (const kind of Object.keys(out)) globalThis[kind] = text => out[kind].push(text)
    globalThis.danger = { github: { pr: ${JSON.stringify(pr)} }, git: { commits: [] } }
    const { default: run } = await import(${JSON.stringify(join(ROOT, 'actions/pr-checks/dangerfile.mjs'))})
    await run()
    console.log(JSON.stringify(out))`
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ctx.dir,
    encoding: 'utf8',
    env: {
      ...ctx.env,
      PR_KIND: kind,
      AUTO_BASE_BRANCH: 'dev',
      AUTO_RELEASE_BRANCH: 'main',
      BASE_REF: pr.base.ref,
      HEAD_SHA: ctx.git('rev-parse', 'HEAD').trim(),
      RELEASE_TITLE: title,
    },
  })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

test('the work PR check says what the PR releases, from the files it changes', t => {
  const ctx = releasePr(t)
  ctx.git('switch', '--quiet', '-c', 'feat/hook')
  const pr = { title: 'feat: hook', head: 'feat/hook', labels: ['feat'] }
  writeFile(ctx.dir, 'README.md', 'docs\n')
  ctx.git('commit', '--quiet', '-am', 'feat: docs')
  assert.match(danger(ctx, 'work', pr).message[0], /releases nothing/)

  ctx.git('mv', 'packages/client/index.ts', 'packages/client/hook.ts')
  ctx.git('commit', '--quiet', '-m', 'feat: hook')
  const moved = danger(ctx, 'work', pr)
  assert.deepEqual(moved.fail, [])
  assert.match(moved.message[0], /include `client`: this PR asks for a minor version/)

  // Out of one package and into another: both change.
  ctx.git('mv', 'packages/client/hook.ts', 'packages/contract/hook.ts')
  ctx.git('commit', '--quiet', '-m', 'feat: move')
  assert.match(danger(ctx, 'work', pr).message[0], /include `contract` and `client`/)

  writeFile(ctx.dir, PACKAGES_FILE, '[]')
  assert.match(danger(ctx, 'work', pr).fail[0], /at least one package/)
})

test('the release PR check fails for a contract major without the client', t => {
  const title = 'feat!: release contract v2.0.0'
  const ctx = releasePr(t, { title, commits: [['feat!: shape', 'contract']] })
  const pr = { title, head: 'dev', labels: ['release'] }
  const alone = danger(ctx, 'release', pr)
  assert.equal(alone.fail.length, 1)
  assert.match(alone.fail[0], /`contract` goes to v2\.0\.0, but `client` accepts only/)

  writeFile(ctx.dir, 'packages/client/index.ts', 'new\n')
  ctx.git('add', '-A')
  ctx.git('commit', '--quiet', '-m', 'fix: new shape')
  const both = 'feat!: release contract v2.0.0, client v0.3.1'
  assert.deepEqual(danger(ctx, 'release', { ...pr, title: both }).fail, [])
})

test('publish: one GitHub Release per package with its own changelog, edited on a re-run', t => {
  const ctx = releasePr(t, {
    title: BOTH,
    commits: [
      ['feat: route', 'contract'],
      ['feat: hook', 'client'],
    ],
  })
  const release = run(t, ctx, 'release.sh')
  assert.equal(release.status, 0, release.log)
  const bin = tempDir(t)
  const log = join(bin, 'log')
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
[ "$2" = view ] && exit "\${GH_VIEW_STATUS:-1}"
echo "$2 $3" >> "${log}"
while [ "$1" != --notes-file ]; do shift; done
cat "$2" >> "${log}"
`,
    { mode: 0o755 },
  )
  const env = {
    clone: release.clone,
    PATH: `${bin}:${process.env.PATH}`,
    TAG: release.output.tag,
    PACKAGES: release.output.packages,
    PR_BODY: '## Summary\nBoth.',
  }
  const published = run(t, ctx, 'publish.sh', env)
  assert.equal(published.status, 0, published.log)
  assert.match(
    readFileSync(log, 'utf8'),
    /^create contract-v1\.1\.0\n## Changes\n\n### feat\n\n- route \(\w{7}\)\s+create client-v0\.4\.0\n## Changes\n\n### feat\n\n- hook \(\w{7}\)\s+$/,
  )

  writeFileSync(log, '')
  const again = run(t, ctx, 'publish.sh', { ...env, GH_VIEW_STATUS: '0' })
  assert.equal(again.status, 0, again.log)
  assert.deepEqual(readFileSync(log, 'utf8').match(/^(create|edit) .+$/gm), [
    'edit contract-v1.1.0',
    'edit client-v0.4.0',
  ])
})

// ---- publish-npm.sh ----------------------------------------------------------
// The script in a checkout of both packages, with a stub npm. onNpm: the name@version npm already has; fail: the path whose publish fails.
function deploy(t, { onNpm = [], fail = '', ...inputs }) {
  const env = isolatedEnv(t)
  const { dir } = gitRepo(t, env, FILES)
  const bin = tempDir(t)
  const log = join(bin, 'log')
  writeFileSync(
    join(bin, 'npm'),
    `#!/bin/sh
if [ "$1" = view ]; then case " ${onNpm.join(' ')} " in *" $2 "*) exit 0 ;; *) exit 1 ;; esac; fi
echo "$1 $2 $3" >> "${log}"
[ "$1 $3" != "publish ${fail || '-'}" ]
`,
    { mode: 0o755 },
  )
  const result = spawnSync('bash', [join(ROOT, 'actions', 'publish-npm', 'publish-npm.sh')], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...env, PATH: `${bin}:${process.env.PATH}`, PACKAGES: '', TAG: '', ...inputs },
  })
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
  return {
    status: result.status,
    log: result.stdout + result.stderr,
    calls,
    published: calls.filter(call => call.startsWith('publish')).map(call => call.split(' ')[2]),
  }
}

const released = (...versions) =>
  JSON.stringify(
    [
      { name: 'contract', path: 'packages/contract', version: versions[0] },
      { name: 'client', path: 'packages/client', version: versions[1] },
    ].map(entry => ({ ...entry, tag: `${entry.name}-v${entry.version}` })),
  )
const PACKAGES = released('1.0.0', '0.3.0')

test('deploy.yml passes it both of its inputs, and it passes them on', () => {
  const workflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8')
  const step = workflow.split('uses: ./packages/ci/actions/publish-npm\n')[1]
  const action = readFileSync(join(ROOT, 'actions', 'publish-npm', 'action.yml'), 'utf8')
  for (const input of ['packages', 'tag']) {
    assert.ok(step.includes(`${input}: \${{ inputs.${input} }}`), input)
    assert.ok(action.includes(`${input.toUpperCase()}: \${{ inputs.${input} }}`), input)
  }
})

test('deploy: installs and builds once, then publishes in order', t => {
  const { status, log, calls } = deploy(t, { PACKAGES })
  assert.equal(status, 0, log)
  assert.deepEqual(calls, [
    'ci --ignore-scripts --no-audit',
    'run build --if-present',
    'publish --workspace packages/contract',
    'publish --workspace packages/client',
  ])
})

test('deploy: a version on npm is skipped, so a failed run can be run again', t => {
  const failed = deploy(t, { PACKAGES, fail: 'packages/contract' })
  assert.notEqual(failed.status, 0)
  assert.deepEqual(failed.published, ['packages/contract'], 'the client was not tried')
  const rest = deploy(t, { PACKAGES, onNpm: ['@x/contract@1.0.0'] })
  assert.equal(rest.status, 0, rest.log)
  assert.deepEqual(rest.published, ['packages/client'])
  const nothing = deploy(t, { PACKAGES, onNpm: ['@x/contract@1.0.0', '@x/client@0.3.0'] })
  assert.equal(nothing.status, 0, nothing.log)
  assert.deepEqual(nothing.calls, [])
})

test('deploy: a wrong version stops it before anything is published', t => {
  const { status, log, calls } = deploy(t, { PACKAGES: released('1.0.0', '9.9.9') })
  assert.equal(status, 1)
  assert.match(log, /packages\/client\/package\.json is at 0\.3\.0, not 9\.9\.9/)
  assert.deepEqual(calls, [])
})

test('deploy: by hand, one tag of a listed package', t => {
  const one = deploy(t, { TAG: 'client-v0.3.0' })
  assert.equal(one.status, 0, one.log)
  assert.deepEqual(one.published, ['packages/client'])
  for (const TAG of ['v0.3.0', 'client-v0', 'server-v1.0.0', 'client-v0.3.0/../x']) {
    const { status, log, calls } = deploy(t, { TAG })
    assert.equal(status, 1, TAG)
    assert.match(log, /is not <package>-vX\.Y\.Z/)
    assert.deepEqual(calls, [])
  }
})
