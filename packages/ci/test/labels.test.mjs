// The labels `basewright-ci sync` keeps (lib/labels.mjs): the pure comparison,
// then the command with a stub gh that is "logged in" and logs every write.

import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { RELEASE_LABEL, SHIP_LABEL } from '../actions/pr-checks/release-pr/rules.mjs'
import { types } from '../commitlint.config.mjs'
import { LABELS, labelChanges } from '../lib/labels.mjs'
import { ROOT, gitRepo, isolatedEnv, runCli, tempDir } from './helpers.mjs'

const onGitHub = (label, extra = {}) => ({ isDefault: false, uses: 0, ...label, ...extra })
const BUG = onGitHub({
  name: 'bug',
  color: 'd73a4a',
  description: "Something isn't working",
  isDefault: true,
})

test('one label per work type, then release and ship, valid for GitHub', () => {
  assert.deepEqual(
    LABELS.map(({ name }) => name),
    [...types, RELEASE_LABEL, SHIP_LABEL],
  )
  for (const { name, color, description } of LABELS) {
    assert.match(color, /^[0-9A-F]{6}$/, name)
    assert.ok(description.length <= 100, name)
  }
})

test('auto-pr creates the same labels', () => {
  const script = readFileSync(join(ROOT, 'actions', 'auto-pr', 'sync-metadata.sh'), 'utf8')
  for (const { color, description } of LABELS.slice(-2)) {
    assert.ok(script.includes(color), color)
    assert.ok(script.includes(`"${description}"`), description)
  }
  assert.ok(script.includes(`"Changes for '$PR_LABEL' branches"`))
})

test('a repo that matches needs nothing; colors compare without case', () => {
  const existing = LABELS.map(label => onGitHub(label, { color: label.color.toLowerCase() }))
  assert.deepEqual(labelChanges(existing), { create: [], update: [], remove: [] })
})

test("missing is created, different is updated, GitHub's defaults go, the repo's own stay", () => {
  const [feat, fix, refact, ...rest] = LABELS
  const old = onGitHub(fix, { color: 'ffffff' })
  const renamed = onGitHub(refact, { name: 'Refact', description: null })
  const own = onGitHub({ name: 'customer', color: '123456', description: '' })
  const changes = labelChanges([old, renamed, BUG, own, ...rest.map(label => onGitHub(label))])
  assert.deepEqual(changes, {
    create: [feat],
    update: [
      { from: old, to: fix },
      { from: renamed, to: refact },
    ],
    remove: [BUG],
  })
})

test("with `all`, the repo's own labels go too, and ours still stay", () => {
  const own = onGitHub({ name: 'customer', color: '123456', description: '' })
  const existing = [BUG, own, ...LABELS.map(label => onGitHub(label))]
  assert.deepEqual(labelChanges(existing, { all: true }), {
    create: [],
    update: [],
    remove: [BUG, own],
  })
})

test('a default that is also one of ours is updated, never deleted', () => {
  const [feat] = LABELS
  const { update, remove } = labelChanges([onGitHub(feat, { isDefault: true, color: '000000' })])
  assert.equal(update.length, 1)
  assert.deepEqual(remove, [])
})

// basewright-ci ARGS on a repo whose labels are EXISTING. Returns its result and
// the writes: `<method> <path> <body>` lines.
function runOn(t, existing, args, input) {
  const env = isolatedEnv(t)
  const { dir } = gitRepo(t, env)
  const bin = tempDir(t)
  const log = join(bin, 'writes.log')
  writeFileSync(join(bin, 'labels'), existing.map(label => JSON.stringify(label)).join('\n'))
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
case "$1 $2" in
  '--version '|'auth status') exit 0 ;;
  'api graphql') cat "${bin}/labels" ;;
  'api -X') echo "$3 $4 $([ "$3" = DELETE ] || cat)" >> "${log}" ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`,
    { mode: 0o755 },
  )
  const result = runCli([...args, '-C', dir, '-R', 'o/r'], {
    env: { ...env, PATH: `${bin}:${process.env.PATH}` },
    input,
  })
  const writes = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []
  return { ...result, out: result.stdout + result.stderr, writes }
}

// `sync` of the labels alone.
const SKIP_OTHERS = 'vars,secrets,settings,rulesets'
const syncLabels = (t, existing, args = [], { input, skip = SKIP_OTHERS } = {}) =>
  runOn(t, existing, ['sync', '--skip', skip, ...args], input)

const [FEAT, FIX, ...OTHERS] = LABELS
const DIFFERENT = [
  onGitHub(FIX, { name: 'Fix', color: 'ffffff' }),
  ...OTHERS.map(label => onGitHub(label)),
  { ...BUG, uses: 3 },
  onGitHub({ ...BUG, name: 'good first issue' }, { isDefault: true }),
]

test('sync --yes creates, updates and deletes', t => {
  const { status, out, writes } = syncLabels(t, DIFFERENT, ['--yes'])
  assert.equal(status, 0, out)
  assert.deepEqual(writes, [
    'DELETE repos/o/r/labels/bug ',
    'DELETE repos/o/r/labels/good%20first%20issue ',
    `POST repos/o/r/labels ${JSON.stringify(FEAT)}`,
    `PATCH repos/o/r/labels/Fix ${JSON.stringify({ new_name: 'fix', color: FIX.color, description: FIX.description })}`,
  ])
})

test('sync --dry-run shows the changes, with what a deletion affects, and writes nothing', t => {
  const { status, out, writes } = syncLabels(t, DIFFERENT, ['--dry-run'])
  assert.equal(status, 0, out)
  assert.match(out, /create feat\n/)
  assert.match(out, /update fix \(now 'Fix'\)/)
  assert.match(out, /- bug \(on 3 issue\(s\) or PR\(s\)\)\n/)
  assert.match(out, /- good first issue\n/)
  assert.deepEqual(writes, [])
})

test('sync asks before deleting: no answer keeps them, and the rest is done', t => {
  const { status, out, writes } = syncLabels(t, DIFFERENT, [], { input: 'y\n' })
  assert.equal(status, 0, out)
  assert.match(out, /Kept\./)
  assert.deepEqual(
    writes.map(line => line.split(' ')[0]),
    ['POST', 'PATCH'],
  )
})

test('sync of a matching repo writes nothing, and --skip labels does not look', t => {
  const same = syncLabels(
    t,
    LABELS.map(label => onGitHub(label)),
    ['--yes'],
  )
  assert.match(same.out, /labels already match/)
  assert.deepEqual(same.writes, [])

  const skipped = syncLabels(t, DIFFERENT, ['--yes'], {
    skip: 'vars,secrets,settings,rulesets,labels',
  })
  assert.equal(skipped.status, 0, skipped.out)
  assert.deepEqual(skipped.writes, [])
})

const WITH_OWN = [
  ...DIFFERENT,
  onGitHub({ name: 'customer: a/b', color: '123456', description: '' }, { uses: 1 }),
]
const methods = writes => writes.map(line => line.split(' ')[0])

test("reset-labels deletes every other label, the repo's own too, before creating", t => {
  const { status, out, writes } = runOn(t, WITH_OWN, ['reset-labels'], 'y\n')
  assert.equal(status, 0, out)
  assert.deepEqual(methods(writes), ['DELETE', 'DELETE', 'DELETE', 'POST', 'PATCH'])
  assert.ok(writes.includes('DELETE repos/o/r/labels/customer%3A%20a%2Fb '))
  assert.match(out, /labels: 3 deleted, 1 created, 1 updated/)
  assert.deepEqual(runOn(t, WITH_OWN, ['reset-labels', '--yes']).writes, writes)
})

test('reset-labels without a yes, or as a dry run, changes nothing', t => {
  const refused = runOn(t, WITH_OWN, ['reset-labels'], 'n\n')
  assert.equal(refused.status, 1)
  assert.match(refused.out, /Aborted/)
  const dry = runOn(t, WITH_OWN, ['reset-labels', '--dry-run'])
  assert.equal(dry.status, 0, dry.out)
  assert.match(dry.out, /- customer: a\/b \(on 1 issue\(s\) or PR\(s\)\)/)
  assert.deepEqual([...refused.writes, ...dry.writes], [])
})

test('reset-labels: a repo that matches, an unknown option, --help', t => {
  const ours = LABELS.map(label => onGitHub(label))
  const same = runOn(t, ours, ['reset-labels'])
  assert.equal(same.status, 0, same.out)
  assert.match(same.out, /already match/)
  assert.match(runOn(t, [], ['reset-labels', '--prune']).out, /try --help/)
  assert.match(runOn(t, [], ['reset-labels', '--help']).out, /cannot be restored/)
})
