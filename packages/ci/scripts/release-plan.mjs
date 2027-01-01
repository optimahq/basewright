// What the next release contains: each package with unreleased commits and its
// next version. The one place that reads .github/release-packages.json and
// works out a version; the title (release-title.mjs) and the release PR's body
// are built from it.
//
// A repo without that file releases as one: a single entry, tagged vX.Y.Z. With
// it, each listed package has its own version and <name>-vX.Y.Z tags, and is in
// the plan only when a commit changed its folder (or a file in its `include`).
// The file is a list, in publishing order, of:
//   name      used in the tags and the title
//   path      the package's folder
//   include   optional: root files that change what the package ships
//   majorTag  optional: true for a moving major tag, <name>-vX
//
// Two ways in:
//   import { releasePlan } from './release-plan.mjs'   (release-title.mjs, tests)
//   node scripts/release-plan.mjs <command>            (actions/auto-pr, actions/release)
// Commands, for the checkout in the current directory:
//   --changelog         the release's changelog: one section per package, or
//                       `## Changes` without the file
//   --json              the plan as JSON, one releaseRecord() per entry
//   --notes NAME RANGE  package NAME's changelog of a git range

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { changelog, gitCliff } from './changelog.mjs'

export const PACKAGES_FILE = '.github/release-packages.json'

const KEYS = ['name', 'path', 'include', 'majorTag']
// Goes into tags, a regex and the title's comma-separated list.
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/
// Relative to the repo root, without `.`, `..` or the glob characters git-cliff reads.
const PATH = /^(?!\.{1,2}(\/|$))[\w.@-]+(\/(?!\.{1,2}(\/|$))[\w.@-]+)*$/

const isFile = path => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
const isFolder = path => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false

// The packages listed in CWD's settings file, or null without one. Throws on a
// mistake in it, so that nothing is released from a wrong list.
export function readPackages(cwd = process.cwd()) {
  const file = join(cwd, PACKAGES_FILE)
  if (!existsSync(file)) return null
  const fail = message => {
    throw new Error(`${PACKAGES_FILE}: ${message}`)
  }

  let list
  try {
    list = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    fail(`not valid JSON: ${error.message}`)
  }
  if (!Array.isArray(list) || list.length === 0) fail('must be a list with at least one package.')

  const names = new Set()
  const paths = new Set()
  return list.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(`entry ${index + 1} must be an object with a "name" and a "path".`)
    }
    const { name, path, include = [], majorTag = false } = entry
    if (typeof name !== 'string' || !NAME.test(name)) {
      fail(`entry ${index + 1} needs a "name" of lowercase letters, digits and single dashes.`)
    }
    const unknown = Object.keys(entry).filter(key => !KEYS.includes(key))
    if (unknown.length) {
      fail(`"${name}" has unknown key(s) ${unknown.join(', ')}; known: ${KEYS.join(', ')}.`)
    }
    if (names.has(name)) fail(`the name "${name}" is used twice.`)
    names.add(name)

    if (typeof path !== 'string' || !PATH.test(path)) {
      fail(`"${name}" needs a "path": its folder, relative to the repo root.`)
    }
    if (paths.has(path)) fail(`the path "${path}" is used twice.`)
    paths.add(path)
    if (!isFolder(join(cwd, path))) fail(`"${name}": the folder "${path}" does not exist.`)
    if (!isFile(join(cwd, path, 'package.json'))) fail(`"${name}": "${path}" has no package.json.`)
    let manifest
    try {
      manifest = JSON.parse(readFileSync(join(cwd, path, 'package.json'), 'utf8'))
    } catch (error) {
      fail(`"${name}": ${path}/package.json is not valid JSON: ${error.message}`)
    }
    if (manifest.private) fail(`"${name}": ${path}/package.json is private, so npm refuses it.`)

    if (!Array.isArray(include)) fail(`"${name}": "include" must be a list of files.`)
    for (const extra of include) {
      if (typeof extra !== 'string' || !PATH.test(extra) || !isFile(join(cwd, extra))) {
        fail(`"${name}": "include" lists ${JSON.stringify(extra)}, which is not a file here.`)
      }
    }
    if (typeof majorTag !== 'boolean') fail(`"${name}": "majorTag" must be true or false.`)
    return { name, path, include, majorTag }
  })
}

// git-cliff's unreleased release of PKG (an entry of readPackages()), or of the
// whole repo without one, for the checkout in `cwd`: { version, commits }.
export function unreleased(cwd = process.cwd(), pkg) {
  const [release] = JSON.parse(gitCliff(['--unreleased', '--bump', '--context'], { cwd, pkg }))
  return release ?? { version: null, commits: [] }
}

// The entries to release, in publishing order; empty when nothing is waiting:
//   { name, path, include, majorTag, version: 'X.Y.Z', tag, commits }
// Without a settings file `name` is '' and the one entry is the repo itself.
export function releasePlan(cwd = process.cwd()) {
  const packages = readPackages(cwd)
  const entries = packages ?? [{ name: '', path: '.', include: [], majorTag: true }]
  return entries.flatMap(entry => {
    const { version: tag, commits } = unreleased(cwd, packages ? entry : undefined)
    // With nothing new, git-cliff answers with the last tag and no commits.
    if (!tag || commits.length === 0) return []
    const prefix = entry.name ? `${entry.name}-v` : 'v'
    return [{ ...entry, version: tag.slice(prefix.length), tag, commits }]
  })
}

// An entry as the release action passes it on. `major` is the moving major tag,
// '' when the package has none.
export function releaseRecord({ name, path, version, majorTag }) {
  const tag = `${name ? `${name}-` : ''}v${version}`
  return { name, path, version, tag, major: majorTag ? tag.split('.')[0] : '' }
}

// The release PR's changelog for the checkout in `cwd`.
export function releaseChangelog(cwd = process.cwd()) {
  const range = ['--unreleased', '--bump']
  if (!readPackages(cwd)) return changelog(range, { cwd })
  return releasePlan(cwd)
    .map(pkg => changelog(range, { cwd, pkg, heading: `## ${pkg.name} v${pkg.version}` }).trim())
    .map(section => `${section}\n`)
    .join('\n')
}

function main([command, name, range]) {
  switch (command) {
    case '--changelog':
      return releaseChangelog()
    case '--json':
      return `${JSON.stringify(releasePlan().map(releaseRecord))}\n`
    case '--notes': {
      const pkg = readPackages()?.find(entry => entry.name === name)
      if (!pkg || !range) throw new Error(`--notes: no package '${name ?? ''}', or no range.`)
      return changelog([range], { pkg })
    }
    default:
      throw new Error(`release-plan.mjs: unknown command '${command ?? ''}'.`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(main(process.argv.slice(2)))
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
