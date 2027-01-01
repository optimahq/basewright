// The package as npm publishes it: what it holds, what it can be asked for, and
// what it needs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const ROOT = path.resolve(import.meta.dirname, '..')
const ENTRY_POINTS = ['http', 'common']

// `npm pack --json` prints an array in some npm versions and an object keyed by
// package name in others.
function packedFiles() {
  const output: unknown = JSON.parse(
    execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  )
  const [pack] = Object.values(output as Record<string, { files: { path: string }[] }>)
  assert.ok(pack)
  return pack.files.map(file => file.path)
}

const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

// Everything FILE imports, directly or through its own files.
function importsOf(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return []
  seen.add(file)
  // A declaration names the .js file, and means the declaration beside it.
  const extension = file.endsWith('.d.ts') ? '.d.ts' : '.js'
  const specifiers = [...read(file).matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)]
  return specifiers.flatMap(([, specifier = '']) =>
    specifier.startsWith('.')
      ? importsOf(path.join(path.dirname(file), specifier.replace(/\.js$/, extension)), seen)
      : [specifier],
  )
}

test('only the compiled files are packed', () => {
  const files = packedFiles()
  const unexpected = files.filter(
    file =>
      !/^dist\/.+\.(js|d\.ts)$/.test(file) &&
      !['LICENSE', 'README.md', 'package.json'].includes(file),
  )
  assert.deepEqual(unexpected, [])
  for (const name of ENTRY_POINTS) {
    for (const extension of ['js', 'd.ts']) {
      assert.ok(files.includes(`dist/${name}/index.${extension}`), `${name} ${extension}`)
    }
  }
})

test('the shared part needs zod and nothing else', () => {
  for (const name of ENTRY_POINTS) {
    for (const extension of ['js', 'd.ts']) {
      const file = `dist/${name}/index.${extension}`
      assert.deepEqual([...new Set(importsOf(file))], ['zod'], file)
    }
  }
})

test('the files behind an entry point stay private', async () => {
  for (const name of ['http/envelope', 'http/index.js', 'dist/http/index.js', 'common/json']) {
    await assert.rejects(import(`@basewright/contract/${name}`), {
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
    })
  }
})

test('nothing it publishes names a project that uses it', () => {
  for (const file of packedFiles()) assert.doesNotMatch(read(file), /tracebim/i, file)
})
