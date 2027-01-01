// The release of a repo that lists its packages in .github/release-packages.json
// (scripts/release-plan.mjs): each package's version, the title, the changelog
// and the mistakes that stop it, end to end with git-cliff on throwaway repos.
// A repo without the file is release-title.test.mjs's and release.test.mjs's.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { PACKAGES_FILE, readPackages, releasePlan } from '../scripts/release-plan.mjs'
import { planTitle, releaseVersion, releasedPackages } from '../scripts/release-title.mjs'
import { REPO_ROOT, ROOT, gitRepo, isolatedEnv, tempDir, writeFile } from './helpers.mjs'

const PACKAGES = [
  { name: 'contract', path: 'packages/contract' },
  { name: 'client', path: 'packages/client' },
]
const CONTRACT = 'packages/contract/index.ts'
const CLIENT = 'packages/client/index.ts'

// A repo with both packages, and commit(message, ...files) that changes FILES.
function workspace(t, { packages = PACKAGES, tags = [] } = {}) {
  const env = isolatedEnv(t)
  const { dir, git } = gitRepo(t, env, {
    [PACKAGES_FILE]: JSON.stringify(packages),
    'packages/contract/package.json': '{ "name": "@x/contract" }',
    'packages/client/package.json': '{ "name": "@x/client" }',
    'tsconfig.base.json': '{}',
  })
  for (const tag of tags) git('tag', tag)
  let count = 0
  const commit = (message, ...files) => {
    for (const file of files) writeFile(dir, file, `${++count}\n`)
    git('add', '-A')
    git('commit', '--quiet', '-m', message)
  }
  return { dir, env, git, commit }
}

// A workspace released as contract 1.0.0 and client 0.3.0.
const released = (t, options) =>
  workspace(t, { tags: ['contract-v1.0.0', 'client-v0.3.0'], ...options })

const tags = dir => releasePlan(dir).map(entry => entry.tag)
const titleOf = dir => planTitle(releasePlan(dir))

test('a package is released only when its folder changed, each with its own bump', async t => {
  for (const [name, message, files, expected] of [
    ['a label in the client', 'fix: label', [CLIENT], ['client-v0.3.1']],
    ['a route and its hook', 'feat: a', [CONTRACT, CLIENT], ['contract-v1.1.0', 'client-v0.4.0']],
    ['breaking, client only', 'feat!: hook', [CLIENT], ['client-v1.0.0']],
    ['breaking, both', 'feat!: a', [CONTRACT, CLIENT], ['contract-v2.0.0', 'client-v1.0.0']],
    ['root files', 'docs: a', ['README.md', 'package-lock.json', 'eslint.config.mjs'], []],
  ]) {
    await t.test(name, t => {
      const { dir, commit } = released(t)
      commit(message, ...files)
      assert.deepEqual(tags(dir), expected)
    })
  }
})

test('a package with no tag starts at 0.1.0, whatever the other tags are', t => {
  const { dir, git, commit } = workspace(t, { tags: ['contract-v1.0.0', 'v9.0.0'] })
  assert.deepEqual(tags(dir), ['client-v0.1.0'])
  git('tag', 'client-v0.1.0')
  commit('feat!: a', CLIENT)
  assert.deepEqual(tags(dir), ['client-v1.0.0'])
})

test('right after a release nothing waits, and the next one counts from its tags', t => {
  const { dir, git, commit } = released(t)
  commit('feat: a', CONTRACT, CLIENT)
  commit(
    'chore(release): contract 1.1.0, client 0.4.0',
    'packages/contract/VERSION',
    'packages/client/VERSION',
  )
  assert.deepEqual(tags(dir), ['contract-v1.1.0', 'client-v0.4.0'])
  // contract's moving major tag does not count as a version.
  for (const tag of ['contract-v1.1.0', 'client-v0.4.0', 'contract-v1']) git('tag', tag)
  assert.deepEqual(releasePlan(dir), [])
  assert.equal(titleOf(dir), '')
  commit('fix: b', CONTRACT)
  assert.deepEqual(tags(dir), ['contract-v1.1.1'])
})

test('a file in `include` releases the packages that list it', t => {
  const [contract, client] = PACKAGES
  const { dir, commit } = released(t, {
    packages: [{ ...contract, include: ['tsconfig.base.json'] }, client],
  })
  commit('fix: target', 'tsconfig.base.json')
  assert.deepEqual(tags(dir), ['contract-v1.0.1'])
})

test('a name that another one ends with keeps its own tags', t => {
  const { dir, commit } = workspace(t, {
    packages: [
      { name: 'client', path: 'packages/client' },
      { name: 'api-client', path: 'packages/contract' },
    ],
    tags: ['client-v1.0.0', 'api-client-v5.0.0'],
  })
  commit('fix: a', CLIENT)
  assert.deepEqual(tags(dir), ['client-v1.0.1'])
})

test('the title names every package, led by the first type, in publishing order', t => {
  const { dir, commit } = released(t)
  commit('fix: a', CONTRACT)
  assert.equal(titleOf(dir), 'fix: release contract v1.0.1')
  commit('feat: b', CLIENT)
  assert.equal(titleOf(dir), 'feat: release contract v1.0.1, client v0.4.0')
  commit('refact!: c', CLIENT)
  const title = titleOf(dir)
  assert.equal(title, 'feat!: release contract v1.0.1, client v1.0.0')

  assert.deepEqual(releasedPackages(title), [
    { name: 'contract', version: '1.0.1' },
    { name: 'client', version: '1.0.0' },
  ])
  // Each kind of title is read by its own function only.
  assert.equal(releaseVersion(title), '')
  for (const other of ['feat: release v1.4.0', 'feat: release contract', 'feat: a', '']) {
    assert.deepEqual(releasedPackages(other), [], other)
  }
})

// actions/auto-pr/release-pr.sh in DIR on `dev`, with a stub gh that has no
// open PR: its log, the arguments of the `gh pr create` and the body it opens.
function openReleasePr(t, { dir, env, git }) {
  const temp = tempDir(t)
  const ghLog = join(temp, 'gh.log')
  const output = join(temp, 'output')
  writeFileSync(ghLog, '')
  writeFileSync(
    join(temp, 'gh'),
    '#!/bin/sh\n[ "$2" = create ] && echo "$*" > "$GH_LOG" && echo https://github.com/o/r/pull/7\nexit 0\n',
    { mode: 0o755 },
  )
  git('update-ref', 'refs/remotes/origin/main', git('rev-list', '--max-parents=0', 'HEAD').trim())
  const result = spawnSync('bash', [join(ROOT, 'actions', 'auto-pr', 'release-pr.sh')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...env,
      PATH: `${temp}:${process.env.PATH}`,
      GH_LOG: ghLog,
      GH_REPO: 'o/r',
      EDIT_TOKEN: 'x',
      AUTO_BASE_BRANCH: 'dev',
      AUTO_RELEASE_BRANCH: 'main',
      GITHUB_OUTPUT: output,
      RUNNER_TEMP: temp,
    },
  })
  const log = result.stdout + result.stderr
  const created = readFileSync(ghLog, 'utf8')
  const body = created && readFileSync(join(temp, 'auto-pr-changelog.md'), 'utf8')
  return { status: result.status, log, created, body }
}

test('the release PR: that title, and one changelog section per package', t => {
  const repo = released(t)
  repo.commit('fix: shape', CONTRACT)
  repo.commit('feat: hook', CLIENT)
  const { status, log, created, body } = openReleasePr(t, repo)
  assert.equal(status, 0, log)
  assert.match(created, /--title feat: release contract v1\.0\.1, client v0\.4\.0 /)
  assert.match(
    body,
    /^## contract v1\.0\.1\n\n### fix\n\n- shape \([0-9a-f]{7}\)\n\n## client v0\.4\.0\n\n### feat\n\n- hook \([0-9a-f]{7}\)\n$/,
  )
})

test('the release PR: none when only root files changed, or the settings file is wrong', t => {
  const root = released(t)
  root.commit('docs: a', 'README.md')
  const nothing = openReleasePr(t, root)
  assert.equal(nothing.status, 0, nothing.log)
  assert.match(nothing.log, /no Conventional Commit to release/)
  assert.equal(nothing.created, '')

  const wrong = released(t)
  wrong.commit('fix: a', CLIENT)
  writeFile(wrong.dir, PACKAGES_FILE, '[]')
  const failed = openReleasePr(t, wrong)
  assert.equal(failed.status, 1)
  assert.match(failed.log, /at least one package/)
  assert.equal(failed.created, '')
})

test('the release PR of a repo without the file keeps its title and `## Changes`', t => {
  const env = isolatedEnv(t)
  const { dir, git } = gitRepo(t, env)
  git('tag', 'v1.0.0')
  git('commit', '--quiet', '--allow-empty', '-m', 'fix: a')
  const { status, log, created, body } = openReleasePr(t, { dir, env, git })
  assert.equal(status, 0, log)
  assert.match(created, /--title fix: release v1\.0\.1 /)
  assert.match(body, /^## Changes\n\n### fix\n\n- a \([0-9a-f]{7}\)/)
})

test('release.sh refuses a release of several packages, and pushes nothing', t => {
  const { dir, env, git, commit } = released(t)
  commit('fix: a', CLIENT)
  const before = git('for-each-ref')
  const result = spawnSync('bash', [join(ROOT, 'actions', 'release', 'release.sh')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...env,
      AUTO_BASE_BRANCH: 'dev',
      AUTO_RELEASE_BRANCH: 'main',
      GITHUB_OUTPUT: join(tempDir(t), 'output'),
      HEAD_SHA: git('rev-parse', 'HEAD').trim(),
      PR_TITLE: 'fix: release client v0.3.1',
    },
  })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /releases several packages, which this action cannot do yet/)
  assert.equal(git('for-each-ref'), before)
})

test('each mistake in the settings file has its own message', t => {
  const { dir } = workspace(t)
  writeFile(dir, 'packages/hidden/package.json', '{ "private": true }')
  writeFile(dir, 'packages/broken/package.json', '{')
  writeFile(dir, 'packages/empty/notes.md', '')
  const [contract] = PACKAGES
  const one = extra => JSON.stringify([{ ...contract, ...extra }])
  for (const [content, pattern] of [
    ['{', /not valid JSON/],
    ['{}', /must be a list with at least one package/],
    ['[]', /must be a list with at least one package/],
    ['["contract"]', /entry 1 must be an object/],
    ['[{ "path": "packages/contract" }]', /entry 1 needs a "name"/],
    [one({ name: 'Contract, v1' }), /entry 1 needs a "name"/],
    [one({ major: true }), /"contract" has unknown key\(s\) major; known: name, path/],
    [
      JSON.stringify([contract, { ...contract, path: 'packages/client' }]),
      /name "contract" is used twice/,
    ],
    [
      JSON.stringify([contract, { ...contract, name: 'other' }]),
      /path "packages\/contract" is used twice/,
    ],
    ['[{ "name": "contract" }]', /"contract" needs a "path"/],
    [one({ path: '.' }), /"contract" needs a "path"/],
    [one({ path: '../contract' }), /"contract" needs a "path"/],
    [one({ path: 'packages/../packages/contract' }), /"contract" needs a "path"/],
    [one({ path: '/packages/contract' }), /"contract" needs a "path"/],
    [one({ path: 'packages/contract/' }), /"contract" needs a "path"/],
    [one({ path: 'packages/*' }), /"contract" needs a "path"/],
    [one({ path: 'packages/missing' }), /folder "packages\/missing" does not exist/],
    [one({ path: 'packages/empty' }), /"packages\/empty" has no package\.json/],
    [one({ path: 'packages/broken' }), /packages\/broken\/package\.json is not valid JSON/],
    [one({ path: 'packages/hidden' }), /packages\/hidden\/package\.json is private/],
    [one({ include: 'tsconfig.base.json' }), /"include" must be a list/],
    [one({ include: ['missing.json'] }), /"include" lists "missing\.json", which is not a file/],
    [one({ majorTag: 'yes' }), /"majorTag" must be true or false/],
  ]) {
    writeFile(dir, PACKAGES_FILE, content)
    assert.throws(
      () => readPackages(dir),
      error => error.message.startsWith(`${PACKAGES_FILE}: `) && pattern.test(error.message),
      content,
    )
  }
})

test("this repo's own settings file is valid: config before ci, which has a major tag", () => {
  assert.deepEqual(
    readPackages(REPO_ROOT).map(({ name, majorTag }) => [name, majorTag]),
    [
      ['config', false],
      ['ci', true],
    ],
  )
})
