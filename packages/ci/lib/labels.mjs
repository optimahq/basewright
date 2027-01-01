// labels.mjs — the PR labels every repo has: one per work type
// (config/types.json), `release` and `ship`. `basewright-ci sync` makes a repo
// match them and removes the labels GitHub adds to every new repo.
// actions/auto-pr/sync-metadata.sh creates the same ones when a PR needs a
// missing one (test/labels.test.mjs holds the two together).

import { TYPES } from '../commitlint.config.mjs'

// [{ name, color, description }], colors as in types.json: RRGGBB without `#`.
export const LABELS = [
  ...Object.entries(TYPES).map(([name, { color }]) => ({
    name,
    color,
    description: `Changes for '${name}' branches`,
  })),
  { name: 'release', color: '0E8A16', description: 'The release PR, opened by Auto PR' },
  { name: 'ship', color: '5319E7', description: 'Add it to the release PR to release it' },
]

/**
 * What makes the labels of a repo match WANTED.
 *
 * @param existing  the repo's labels: [{ name, color, description, isDefault, uses }]
 * @param all       remove every label that is not in WANTED, not just GitHub's own
 * @returns {{ create: object[], update: { from: object, to: object }[], remove: object[] }}
 *          remove: GitHub's own defaults — a label the repo made itself stays, unless ALL
 */
export function labelChanges(existing, { wanted = LABELS, all = false } = {}) {
  // GitHub compares names without case: `Fix` and `fix` are the same label.
  const same = (a, b) => a.toLowerCase() === b.toLowerCase()
  const create = []
  const update = []
  for (const to of wanted) {
    const from = existing.find(label => same(label.name, to.name))
    if (!from) create.push(to)
    else if (
      from.name !== to.name ||
      !same(from.color, to.color) ||
      (from.description ?? '') !== to.description
    )
      update.push({ from, to })
  }
  const remove = existing.filter(
    label => (all || label.isDefault) && !wanted.some(({ name }) => same(name, label.name)),
  )
  return { create, update, remove }
}
