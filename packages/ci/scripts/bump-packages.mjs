// The file changes of a release of several packages (actions/release/release.sh),
// and the check of the ranges between them (actions/pr-checks):
// each released package's version and, where one depends on another that is
// released with it, its range raised to the new version: it may use something
// that only exists there. The root lockfile follows, edited in place, so a
// release never asks the registry or moves another dependency.
//
//   node scripts/bump-packages.mjs RELEASES   RELEASES: release-plan.mjs --json
//
// Works in the current directory and prints the files it changed, one per line.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const SHIPPED = ['dependencies', 'peerDependencies', 'optionalDependencies']
const FIELDS = [...SHIPPED, 'devDependencies']
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json']

// RANGE raised to VERSION, its ^ or ~ kept. `*` and links (workspace:, file:)
// already accept it. null for a range this cannot raise, such as `>=1 <3`.
export function raiseRange(range, version) {
  if (range === '*' || range.includes(':')) return range
  const simple = /^([~^]?)\d+(\.\d+){0,2}(-[\w.-]+)?$/.exec(range)
  return simple && `${simple[1]}${version}`
}

// Whether RANGE still accepts VERSION, a later one than it was written for. As
// npm reads it, ^0.1.0 does not accept 0.2.0. null for a range this cannot read.
export function acceptsRange(range, version) {
  const raised = raiseRange(range, version)
  if (raised === null || raised === range) return raised && true
  const from = range.replace(/^[~^]/, '').split('.')
  const to = version.split('.')
  const fixed = { '^': from.findIndex(part => part !== '0') + 1 || from.length, '~': 2 }
  return from.slice(0, fixed[range[0]] ?? 3).every((part, index) => part === to[index])
}

// What would leave a package with a dependency it refuses, as messages for the
// release PR: PLAN's releases (releasePlan()) against every package of the repo
// (PACKAGES, readPackages()) in the checkout at CWD.
export function rangeProblems(plan, packages, cwd = process.cwd()) {
  const manifestOf = ({ path }) => readJson(join(cwd, path, 'package.json')).json
  const released = new Map(plan.map(entry => [manifestOf(entry).name, entry]))
  return packages.flatMap(pkg => {
    const manifest = manifestOf(pkg)
    const isReleased = released.has(manifest.name)
    return FIELDS.flatMap(field =>
      Object.entries(manifest[field] ?? {}).flatMap(([name, range]) => {
        const dependency = released.get(name)
        if (!dependency) return []
        const accepts = acceptsRange(range, dependency.version)
        if (accepts === null) {
          if (!SHIPPED.includes(field)) return []
          return `\`${pkg.path}/package.json\` needs \`${name}\` at \`${range}\`, which a release cannot read: write it as \`^X.Y.Z\` or \`~X.Y.Z\`.`
        }
        // Released together, its range is raised (bumpPackages()).
        if (accepts || isReleased) return []
        return (
          `\`${dependency.name}\` goes to v${dependency.version}, but \`${pkg.name}\` accepts only ` +
          `\`${range}\` and is not in this release. Merge a change to \`${pkg.path}\` that works ` +
          'with it: both are then released together, and the range is raised.'
        )
      }),
    )
  })
}

function readJson(file) {
  const text = readFileSync(file, 'utf8')
  return { json: JSON.parse(text), indent: /^[ \t]+/m.exec(text)?.[0] ?? '  ' }
}

// Bumps RELEASES ([{ path, version }]) in the checkout at CWD; returns the
// changed files. Reads and checks everything before it writes anything.
export function bumpPackages(releases, cwd = process.cwd()) {
  const files = new Map()
  const load = file => {
    files.set(file, { ...readJson(join(cwd, file)), before: readFileSync(join(cwd, file), 'utf8') })
    return files.get(file).json
  }
  const packages = releases.map(({ path, version }) => ({
    path,
    version,
    manifest: load(`${path}/package.json`),
  }))
  const locks = LOCKFILES.filter(file => existsSync(join(cwd, file))).map(load)
  const versions = new Map(packages.map(({ manifest, version }) => [manifest.name, version]))

  for (const { path, version, manifest } of packages) {
    // A workspace's lockfile entry repeats its version and ranges.
    const copies = [manifest, ...locks.map(lock => lock.packages?.[path]).filter(Boolean)]
    for (const copy of copies) copy.version = version
    for (const field of FIELDS) {
      for (const [name, range] of Object.entries(manifest[field] ?? {})) {
        if (!versions.has(name)) continue
        const raised = raiseRange(range, versions.get(name))
        if (raised === null) {
          if (!SHIPPED.includes(field)) continue
          throw new Error(
            `${path}/package.json: ${field} has "${name}": "${range}", which a release cannot raise. Use ^X.Y.Z or ~X.Y.Z.`,
          )
        }
        for (const copy of copies) if (copy[field]?.[name]) copy[field][name] = raised
      }
    }
  }

  const changed = []
  for (const [file, { json, indent, before }] of files) {
    const after = `${JSON.stringify(json, null, indent)}\n`
    if (after === before) continue
    writeFileSync(join(cwd, file), after)
    changed.push(file)
  }
  return changed
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    for (const file of bumpPackages(JSON.parse(process.argv[2] ?? ''))) console.log(file)
  } catch (error) {
    console.error(`::error::${error.message} Nothing was released.`)
    process.exit(1)
  }
}
