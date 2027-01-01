// The release PR's title, from the commits on dev that are not released yet:
// `<type>[!]: release vX.Y.Z`, or `<type>[!]: release <name> vX.Y.Z, …` in a
// repo that releases several packages (release-plan.mjs). It names the release:
// the first type present in config/types.json's order (the minor types lead),
// `!` when a commit is breaking. The versions are the release plan's. The
// release PR ships by fast-forwarding main to dev, the same commits; actions/release
// recomputes the title on the PR's head and requires it to equal the PR's. The
// format is built and read back only here.
//
// Two ways in:
//   import { planTitle } from './release-title.mjs'      (tests)
//   node scripts/release-title.mjs                       (actions/auto-pr, actions/pr-checks,
//                                                         actions/release)
//   node scripts/release-title.mjs --version-of TITLE
//   node scripts/release-title.mjs --releases-of TITLE   (actions/release)
// The first prints the title for the checkout in the current directory, or
// nothing when there is no Conventional Commit to release. The second prints
// the X.Y.Z a `release vX.Y.Z` title names, or nothing when TITLE is not one.
// The third prints what either kind of title names as JSON, like
// `release-plan.mjs --json`: [] when TITLE is not a release title.

import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { HEADER_PATTERN, types } from '../commitlint.config.mjs'
import { readPackages, releasePlan, releaseRecord } from './release-plan.mjs'

export { unreleased } from './release-plan.mjs'

// What planTitle() builds for a repo released as one, and for several packages.
export const RELEASE_TITLE_PATTERN =
  /^(?<type>\w+)(?<breaking>!)?: release v(?<version>\d+\.\d+\.\d+)$/
export const PACKAGES_TITLE_PATTERN =
  /^(?<type>\w+)(?<breaking>!)?: release (?<packages>[a-z0-9-]+ v\d+\.\d+\.\d+(?:, [a-z0-9-]+ v\d+\.\d+\.\d+)*)$/

/**
 * @param plan  releasePlan()'s entries: [{ name, version, commits }], `name`
 *              empty for a repo released as one
 * @returns the title, or '' when there is nothing to release
 */
export function planTitle(plan) {
  if (plan.length === 0) return ''
  const commits = plan.flatMap(entry => entry.commits)
  const present = new Set(
    commits.map(commit => commit.raw_message.match(HEADER_PATTERN)?.groups.type),
  )
  const type = types.find(candidate => present.has(candidate)) ?? 'chore'
  const breaking = commits.some(commit => commit.breaking)
  const released = plan.map(({ name, version }) => (name ? `${name} v${version}` : `v${version}`))
  return `${type}${breaking ? '!' : ''}: release ${released.join(', ')}`
}

/**
 * planTitle() for a repo released as one.
 *
 * @param version  the next version, with or without the `v`
 * @param commits  git-cliff's unreleased commits: [{ raw_message, breaking }]
 * @returns the title, or '' when there is nothing to release
 */
export function releaseTitle({ version, commits }) {
  if (!version || commits.length === 0) return ''
  return planTitle([{ name: '', version: version.replace(/^v/, ''), commits }])
}

// The X.Y.Z a `release vX.Y.Z` title names, or '' when TITLE is not one.
export const releaseVersion = title => RELEASE_TITLE_PATTERN.exec(title)?.groups.version ?? ''

// The [{ name, version }] a title for several packages names, in its order;
// empty when TITLE is not one.
export function releasedPackages(title) {
  const list = PACKAGES_TITLE_PATTERN.exec(title)?.groups.packages.split(', ') ?? []
  return list.map(item => {
    const [name, version] = item.split(' v')
    return { name, version }
  })
}

// The releaseRecord()s TITLE names, for the checkout in `cwd`.
export function releasesOf(title, cwd = process.cwd()) {
  const version = releaseVersion(title)
  if (version) return [releaseRecord({ name: '', path: '.', version, majorTag: true })]
  const named = releasedPackages(title)
  if (named.length === 0) return []
  const packages = readPackages(cwd) ?? []
  return named.map(({ name, version }) => {
    const pkg = packages.find(entry => entry.name === name)
    if (!pkg) throw new Error(`'${title}' names '${name}', which this repo does not release.`)
    return releaseRecord({ ...pkg, version })
  })
}

const COMMANDS = {
  '--version-of': releaseVersion,
  '--releases-of': title => JSON.stringify(releasesOf(title)),
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [flag, title = ''] = process.argv.slice(2)
  try {
    const out = flag ? COMMANDS[flag](title) : planTitle(releasePlan())
    if (out) console.log(out)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
