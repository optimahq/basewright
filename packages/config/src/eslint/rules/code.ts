import type { TSESTree } from '@typescript-eslint/utils'
import { onImports } from './imports.ts'
import { isPure, placeOf } from './place.ts'
import { createRule, lastName, propertyName } from './rule.ts'

const withoutNode = (source: string) => source.replace(/^node:/, '')
const isOneOf = (source: string, packages: readonly string[]) =>
  packages.some(name => source === name || source.startsWith(`${name}/`))

export const env = createRule('only config/env.ts reads process.env', (report, { inSrc }) => {
  const text = 'only config/env.ts touches process.env.'
  const mayRead = !inSrc || inSrc === 'config/env.ts'
  const noNodeEnv = (node: TSESTree.Identifier | TSESTree.Literal) =>
    report(node, 'ENV-3', 'no code asks which environment it is in. Add a variable of its own.')
  return {
    ...onImports(({ node, source, names }) => {
      if (!mayRead && withoutNode(source) === 'process' && names.includes('env'))
        report(node, 'ENV-1', text)
    }),
    MemberExpression(node) {
      if (!mayRead && propertyName(node) === 'env' && lastName(node.object) === 'process')
        report(node, 'ENV-1', text)
    },
    VariableDeclarator({ id, init }) {
      if (mayRead || id.type !== 'ObjectPattern' || !init || lastName(init) !== 'process') return
      const field = id.properties.find(p => p.type === 'Property' && propertyName(p) === 'env')
      if (field) report(field, 'ENV-1', text)
    },
    'Identifier[name="NODE_ENV"]': noNodeEnv,
    'Literal[value="NODE_ENV"]': noNodeEnv,
  }
})

const DATABASE_PACKAGES = [
  '@prisma/client',
  'better-sqlite3',
  'drizzle-orm',
  'knex',
  'kysely',
  'mongodb',
  'mongoose',
  'mysql2',
  'pg',
  'postgres',
  'sequelize',
  'sqlite',
  'typeorm',
]

export const database = createRule('only repository/ queries', (report, { inSrc }) => {
  const { top, step } = placeOf(inSrc)
  if (!inSrc || top === 'db' || step === 'repository') return {}
  const text = 'only repository/ queries the database.'
  return {
    ...onImports(({ node, source, typeOnly }) => {
      if (!typeOnly && isOneOf(withoutNode(source), DATABASE_PACKAGES))
        report(node, 'LAYER-4', text)
    }),
    CallExpression({ callee }) {
      // server.ts and worker.ts close it.
      if (!['features', 'middleware'].includes(top) || callee.type !== 'MemberExpression') return
      const isDatabase = ['db', 'tx'].includes(lastName(callee.object))
      if (isDatabase && propertyName(callee) !== 'transaction') report(callee, 'LAYER-4', text)
    },
  }
})

const OUTSIDE_MODULES = [
  'child_process',
  'dgram',
  'dns',
  'fs',
  'http',
  'http2',
  'https',
  'net',
  'timers',
  'tls',
]
const OUTSIDE_FUNCTIONS = ['Date', 'fetch', 'setInterval', 'setTimeout']

export const pure = createRule(
  'utils/ and policies/ use no network, disk or clock',
  (report, { inSrc }) => {
    if (!isPure(inSrc)) return {}
    const outside = (node: TSESTree.Node) =>
      report(
        node,
        placeOf(inSrc).step === 'policies' ? 'LAYER-3' : 'LAYER-6',
        'a plain function gets its values as arguments: no network, disk or clock.',
      )
    return {
      ...onImports(({ node, source, typeOnly }) => {
        if (!typeOnly && isOneOf(withoutNode(source), OUTSIDE_MODULES)) outside(node)
      }),
      NewExpression(node) {
        if (lastName(node.callee) === 'Date' && node.arguments.length === 0) outside(node)
      },
      CallExpression(node) {
        const { callee } = node
        const isClock =
          callee.type === 'MemberExpression' &&
          propertyName(callee) === 'now' &&
          ['Date', 'performance'].includes(lastName(callee.object))
        const isOutside = callee.type === 'Identifier' && OUTSIDE_FUNCTIONS.includes(callee.name)
        if (isClock || isOutside) outside(node)
      },
    }
  },
)

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal']

function isLogCall({ callee }: TSESTree.CallExpression): boolean {
  if (callee.type !== 'MemberExpression' || !LEVELS.includes(propertyName(callee))) return false
  return ['log', 'logger'].includes(lastName(callee.object))
}

// `{ error }` or `{ cause: err }`, but not `{ err: error }`.
function isLostError(field: TSESTree.ObjectLiteralElement): boolean {
  if (field.type !== 'Property' || propertyName(field) === 'err') return false
  const { value } = field
  const isError = value.type === 'Identifier' && ['err', 'error'].includes(value.name)
  return isError || propertyName(field) === 'error'
}

export const logs = createRule('logs go through the one logger', (report, { inSrc }) => {
  const { top, step } = placeOf(inSrc)
  const isLogger = inSrc.startsWith('lib/logger/')
  const isSilent =
    (top === 'lib' && !isLogger) ||
    ['repository', 'policies', 'adapters.ts', 'utils'].includes(step)
  return {
    ...onImports(({ node, source, typeOnly }) => {
      if (!typeOnly && !isLogger && isOneOf(source, ['pino']))
        report(node, 'LOG-1', 'only lib/logger/ uses pino. Import its type only.')
    }),
    CallExpression(node) {
      if (!isLogCall(node)) return
      if (isSilent) report(node, 'LOG-7', 'this file does not log. Throw, or return the result.')
      const [fields] = node.arguments
      if (fields?.type !== 'ObjectExpression') return
      for (const field of fields.properties.filter(isLostError))
        report(field, 'LOG-5', 'write { err: error }, or the message and stack are lost.')
    },
  }
})

const SHELL_FUNCTIONS = ['exec', 'execSync']
const RUN_FUNCTIONS = ['execFile', 'execFileSync', 'spawn', 'spawnSync']

function findProperty(node: TSESTree.ObjectExpression, name: string) {
  return node.properties.find(p => p.type === 'Property' && propertyName(p) === name)
}

function hasTimeLimit(options: TSESTree.CallExpressionArgument | undefined): boolean {
  if (options?.type !== 'ObjectExpression') return options !== undefined
  // A spread may hold it, so it gets the benefit of the doubt.
  const hasSpread = options.properties.some(({ type }) => type === 'SpreadElement')
  return hasSpread || findProperty(options, 'signal') !== undefined
}

// Programs run without a shell, and random values cannot be guessed.
export const security = createRule('no shell, and no Math.random', report => {
  const childProcess = new Set<string>()
  const noShell = (node: TSESTree.Node) =>
    report(node, 'SEC-6', 'no shell. Use execFile with a list of arguments.')
  return {
    ...onImports(({ node, source, names }) => {
      if (withoutNode(source) !== 'child_process') return
      if (names.some(name => SHELL_FUNCTIONS.includes(name))) noShell(node)
      if (node.type !== 'ImportDeclaration') return
      for (const { type, local } of node.specifiers)
        if (type !== 'ImportSpecifier') childProcess.add(local.name)
    }),
    MemberExpression(node) {
      const owner = lastName(node.object)
      if (owner === 'Math' && propertyName(node) === 'random')
        report(node, 'SEC-10', 'use randomUUID, randomBytes or randomInt of node:crypto.')
      if (childProcess.has(owner) && SHELL_FUNCTIONS.includes(propertyName(node))) noShell(node)
    },
    CallExpression(node) {
      if (!RUN_FUNCTIONS.includes(lastName(node.callee))) return
      for (const argument of node.arguments) {
        if (argument.type !== 'ObjectExpression') continue
        const shell = findProperty(argument, 'shell')
        if (shell?.type !== 'Property') continue
        if (shell.value.type !== 'Literal' || shell.value.value !== false) noShell(shell)
      }
    },
  }
})

export const calls = createRule('every fetch has a time limit', report => ({
  CallExpression(node) {
    const { callee } = node
    const isFetch =
      lastName(callee) === 'fetch' &&
      (callee.type !== 'MemberExpression' || lastName(callee.object) === 'globalThis')
    if (isFetch && !hasTimeLimit(node.arguments[1]))
      report(node, 'CALL-2', 'pass signal: AbortSignal.timeout(…).')
  },
}))

export const context = createRule('the context is passed, never looked up', report =>
  onImports(({ node, source, names }) => {
    const finds = names.some(name => ['AsyncLocalStorage', '*'].includes(name))
    if (withoutNode(source) === 'async_hooks' && finds)
      report(node, 'CTX-6', 'the context is passed as an argument, never looked up.')
  }),
)
