import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { onImports, pathInSrc, resolveImport } from './imports.ts'
import { placeOf } from './place.ts'
import { createRule } from './rule.ts'

// What each file names in its imports, read again only when the file has
// changed, so an editor that keeps ESLint running sees the current ones.
const known = new Map<string, { changedAt: number; sources: string[] }>()

function importsOf(file: string, srcDir: string): string[] {
  const stats = statSync(file, { throwIfNoEntry: false })
  if (!stats?.isFile()) return []
  let entry = known.get(file)
  if (entry?.changedAt !== stats.mtimeMs) {
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true)
    entry = { changedAt: stats.mtimeMs, sources: importedFiles.map(({ fileName }) => fileName) }
    known.set(file, entry)
  }
  return entry.sources
    .map(source => resolveImport(source, file, srcDir))
    .filter(target => target !== undefined)
}

// The shortest way from `start` to `goal`, both included, or undefined.
function findPath(
  start: string,
  goal: string,
  next: (item: string) => string[],
): string[] | undefined {
  const cameFrom = new Map<string, string | undefined>([[start, undefined]])
  // A Map also visits what is added while it is being read.
  for (const [item] of cameFrom) {
    if (item === goal) {
      const steps: string[] = []
      for (let at: string | undefined = item; at; at = cameFrom.get(at)) steps.unshift(at)
      return steps
    }
    for (const found of next(item)) if (!cameFrom.has(found)) cameFrom.set(found, item)
  }
  return undefined
}

const featureOf = (file: string, srcDir: string) => placeOf(pathInSrc(file, srcDir) ?? '').feature

function featuresUsedBy(feature: string, srcDir: string): string[] {
  const dir = path.join(srcDir, 'features', feature)
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return []
  const used = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.ts'))
    .flatMap(name => importsOf(path.join(dir, name), srcDir))
    .map(target => featureOf(target, srcDir))
  return [...new Set(used)].filter(name => name && name !== feature)
}

export const noLoops = createRule(
  'files and features never import each other, directly or through a third',
  (report, { absolute, srcDir, inSrc }) => {
    if (!inSrc) return {}
    return onImports(({ node, source }) => {
      const target = resolveImport(source, absolute, srcDir)
      if (!target) return
      const files = findPath(target, absolute, file => importsOf(file, srcDir))
      if (files) {
        const loop = [absolute, ...files].map(file => pathInSrc(file, srcDir) ?? file)
        report(node, 'DEP-5', `these files form a loop: ${loop.join(' → ')}.`)
        return
      }
      const from = placeOf(inSrc).feature
      const to = featureOf(target, srcDir)
      if (!from || !to || from === to) return
      const features = findPath(to, from, feature => featuresUsedBy(feature, srcDir))
      if (features)
        report(node, 'DEP-5', `these features form a loop: ${[from, ...features].join(' → ')}.`)
    })
  },
)
