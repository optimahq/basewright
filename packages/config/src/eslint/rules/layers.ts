import { onImports, pathInSrc, resolveImport } from './imports.ts'
import { placeOf, STARTS } from './place.ts'
import { createRule } from './rule.ts'

type Problem = [id: string, text: string]

// What each step of a feature may use in its own feature, and the rule that
// says what the step is for.
const STEPS: Record<string, { id: string; uses: string[] }> = {
  'index.ts': { id: 'LAYER-8', uses: ['services', 'constants.ts', 'types.ts'] },
  routes: {
    id: 'LAYER-1',
    uses: ['services', 'utils', 'adapters.ts', 'constants.ts', 'types.ts'],
  },
  jobs: { id: 'LAYER-5', uses: ['services', 'utils', 'adapters.ts', 'constants.ts', 'types.ts'] },
  services: {
    id: 'LAYER-2',
    uses: ['services', 'policies', 'repository', 'utils', 'constants.ts', 'types.ts'],
  },
  policies: { id: 'LAYER-3', uses: ['policies', 'utils', 'constants.ts', 'types.ts'] },
  repository: { id: 'LAYER-4', uses: ['repository', 'utils', 'constants.ts', 'types.ts'] },
  utils: { id: 'LAYER-6', uses: ['utils', 'constants.ts', 'types.ts'] },
  'adapters.ts': { id: 'LAYER-7', uses: ['utils', 'constants.ts', 'types.ts'] },
  'constants.ts': { id: 'LAYER-9', uses: [] },
  'types.ts': { id: 'LAYER-9', uses: ['constants.ts'] },
}
const ERRORS = 'lib/errors/index.ts'
const DB_CLIENT = 'db/client.ts'
const DB_ERRORS = 'db/map-db-error.ts'
const isUtil = (file: string) => file.startsWith('lib/utils/')
const idOf = (step: string) => STEPS[step]?.id ?? 'LAYER-10'

// The folder that holds one item and the parts only it uses, such as
// `services/send-invoice/`. The rest of the code enters it through index.ts.
function itemFolder(file: string): string {
  const match =
    /^(features\/[^/]+\/[^/]+\/(?!shared\/)[^/]+|(?:lib\/(?!utils\/)|middleware\/(?!shared\/))[^/]+)\//
  return match.exec(file)?.[1] ?? ''
}

function blockedByStart(from: string, to: string): Problem | undefined {
  if (STARTS.includes(to)) return ['START-1', `nothing imports ${to}.`]
  if (to === 'app.ts' && from !== 'server.ts') return ['START-1', 'only server.ts imports app.ts.']
  const isConfig = from.startsWith('config/')
  if (to.startsWith('config/') && !isConfig && !STARTS.includes(from))
    return ['ENV-1', 'only server.ts and worker.ts read settings. Take the value as an argument.']
  if (isConfig && !to.startsWith('config/'))
    return ['ENV-1', 'config/ imports nothing from the app.']
  return undefined
}

function blockedByDatabase(from: string, to: string, typeOnly: boolean): Problem | undefined {
  const { top, step } = placeOf(from)
  const toDb = to.startsWith('db/')
  if (top === 'db') {
    const allowed =
      (toDb && to !== DB_ERRORS) || isUtil(to) || (from === DB_ERRORS && to === ERRORS)
    return allowed ? undefined : ['LAYER-4', 'db/ imports only lib/utils/.']
  }
  if (!toDb) return undefined
  if (to === DB_ERRORS)
    return from === 'app.ts' ? undefined : ['LAYER-4', `only app.ts imports ${DB_ERRORS}.`]
  if (STARTS.includes(from)) return undefined
  if (to === DB_CLIENT && !typeOnly)
    return ['DB-1', 'only server.ts and worker.ts create the pool. Import its type only.']
  const allowed = from === 'deps.ts' || step === 'repository' || (step === 'services' && typeOnly)
  return allowed ? undefined : ['LAYER-4', 'only repository/ touches the database.']
}

function blockedContext(from: string): Problem | undefined {
  const { top, step } = placeOf(from)
  if (step === 'repository')
    return ['CTX-4', 'a repository gets the ids it needs, not the context.']
  const allowed = ['routes', 'jobs', 'services', 'policies'].includes(step)
  if (allowed || ['middleware', 'worker.ts'].includes(top)) return undefined
  return ['CTX-6', 'the context lives as long as one request, and this file has none.']
}

function blockedLib(from: string, to: string, typeOnly: boolean): Problem | undefined {
  const { top, step } = placeOf(from)
  if (['index.ts', 'constants.ts', 'types.ts'].includes(step))
    return [idOf(step), 'this file uses no tools.']
  if (isUtil(to)) return undefined
  if (isUtil(from)) return ['LAYER-6', 'lib/utils/ imports only lib/utils/.']
  if (from.startsWith('lib/errors/') && !to.startsWith('lib/errors/'))
    return ['RULE-5', 'lib/errors/ imports only lib/utils/.']
  if (step === 'repository')
    return to === ERRORS
      ? ['ERR-9', 'a repository returns undefined, and the service throws.']
      : ['LAYER-4', 'a repository uses only the database.']
  if (['routes', 'jobs'].includes(step)) return [idOf(step), 'this goes through a service.']
  if (top === 'features' && step !== 'services') return [idOf(step), 'this file uses no tools.']
  if (to.startsWith('lib/logger/') && !typeOnly && top !== 'lib' && !STARTS.includes(from))
    return ['LOG-1', 'only server.ts and worker.ts create the logger.']
  return undefined
}

// Both files are in the same feature.
function blockedStep(from: string, to: string): Problem | undefined {
  const a = placeOf(from).step
  const b = placeOf(to).step
  const item = itemFolder(from)
  if (item && item === itemFolder(to)) return undefined
  if (b === 'index.ts') return ['DEP-5', 'a feature does not import its own index.ts.']
  if (a === b && ['routes', 'jobs'].includes(a)) {
    const allowed = from.endsWith('/routes/index.ts') || to.includes('/shared/')
    return allowed
      ? undefined
      : [idOf(a), 'two of these never import each other. What they share is a service.']
  }
  // file-name reports a folder that is not in the document.
  if (!STEPS[a] || !STEPS[b] || STEPS[a].uses.includes(b)) return undefined
  const owner = ['policies', 'adapters.ts', 'repository'].includes(b) ? b : a
  return [idOf(owner), `${a} does not import ${b}.`]
}

function blockedFeature(from: string, to: string): Problem | undefined {
  const a = placeOf(from)
  const b = placeOf(to)
  if (from === 'app.ts')
    return /^features\/[^/]+\/routes\/index\.ts$/.test(to)
      ? undefined
      : ['LAYER-1', 'app.ts imports only the routes/index.ts of a feature.']
  if (from === 'worker.ts')
    return b.step === 'jobs'
      ? undefined
      : ['LAYER-5', 'worker.ts imports only the jobs/ of a feature.']
  if (a.top === 'middleware') return ['MID-3', 'a middleware knows no feature.']
  if (a.top !== 'features')
    return ['LAYER-8', 'only app.ts, worker.ts and features/ import a feature.']
  if (a.feature === b.feature) return blockedStep(from, to)
  if (b.step !== 'index.ts') return ['LAYER-8', `enter ${b.feature}/ through its index.ts.`]
  return a.step === 'services' ? undefined : ['LAYER-8', 'only a service calls another feature.']
}

function blockedDeps(from: string): Problem | undefined {
  const { step } = placeOf(from)
  if (step === 'repository') return ['LAYER-4', 'a repository takes only the database.']
  if (['', 'routes', 'jobs', 'services'].includes(step)) return undefined
  return [idOf(step), 'this file uses no tools.']
}

// Why the file `from` may not import `to`, or undefined when it may. Both are
// paths below src/.
export function blockedImport(from: string, to: string, typeOnly = false): Problem | undefined {
  const a = placeOf(from)
  const b = placeOf(to)
  const early = blockedByStart(from, to)
  if (early) return early
  if (a.top === 'lib' && b.top !== 'lib') return ['MID-3', 'lib/ knows nothing about the app.']
  const database = blockedByDatabase(from, to, typeOnly)
  if (database) return database
  if (to === 'context.ts') return blockedContext(from)
  if (from === 'context.ts' && b.top !== 'lib')
    return ['CTX-1', 'context.ts holds only types, and imports only lib/.']

  const item = itemFolder(to)
  // blockedFeature says how to enter another feature.
  const isOwn = b.top !== 'features' || (a.top === b.top && a.feature === b.feature)
  if (item && isOwn && !from.startsWith(`${item}/`) && to !== `${item}/index.ts`)
    return ['NAME-4', `enter ${item}/ through its index.ts.`]

  if (b.top === 'lib') return blockedLib(from, to, typeOnly)
  if (b.top === 'features') return blockedFeature(from, to)
  if (to === 'deps.ts') return blockedDeps(from)
  const mayUse = ['app.ts', 'middleware'].includes(a.top) || a.step === 'routes'
  if (b.top === 'middleware' && !mayUse)
    return ['RULE-5', 'only app.ts and routes/ use middleware.']
  return undefined
}

export const layers = createRule(
  'a file imports only from the next step, or from further out',
  (report, { absolute, srcDir, inSrc }) => {
    if (!inSrc) return {}
    return onImports(({ node, source, typeOnly }) => {
      const target = resolveImport(source, absolute, srcDir)
      const to = target && pathInSrc(target, srcDir)
      const problem = to ? blockedImport(inSrc, to, typeOnly) : undefined
      if (problem) report(node, ...problem)
    })
  },
)
