import tseslint from 'typescript-eslint'
import node from './node.ts'
import { calls, context, database, env, logs, pure, security } from './rules/code.ts'
import { constantName, exportsRule } from './rules/exports.ts'
import { express, framework } from './rules/express.ts'
import { fileName } from './rules/file-name.ts'
import { layers } from './rules/layers.ts'
import { noLoops } from './rules/no-loops.ts'
import type { ESLint, Linter } from 'eslint'

export const API_FILES = ['**/src/**/*.ts']

// The rules that no package has. Each message starts with the id of the rule in
// the API architecture document. They are rules of their own, and not entries of
// `no-restricted-syntax`, because a repo that sets that one for itself would
// turn all of ours off.
const plugin = {
  meta: { name: 'basewright' },
  rules: {
    calls,
    'constant-name': constantName,
    context,
    database,
    env,
    exports: exportsRule,
    express,
    'file-name': fileName,
    framework,
    layers,
    logs,
    'no-loops': noLoops,
    pure,
    security,
  },
} as unknown as ESLint.Plugin

const counted = { skipBlankLines: true, skipComments: true }

// node + the rules of the API architecture document that hold for every
// framework. A profile, such as node-express.ts, adds its own.
const config: Linter.Config[] = [
  ...node,
  {
    name: 'basewright/api',
    files: API_FILES,
    plugins: {
      basewright: plugin,
      '@typescript-eslint': tseslint.plugin as unknown as ESLint.Plugin,
    },
    // no-floating-promises needs the types.
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      'basewright/calls': 'error',
      'basewright/constant-name': 'error',
      'basewright/context': 'error',
      'basewright/database': 'error',
      'basewright/env': 'error',
      'basewright/exports': 'error',
      'basewright/file-name': 'error',
      'basewright/layers': 'error',
      'basewright/logs': 'error',
      'basewright/no-loops': 'error',
      'basewright/pure': 'error',
      'basewright/security': 'error',
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: ['function', 'parameter', 'variable'],
          format: ['camelCase'],
          leadingUnderscore: 'allow',
        },
        { selector: 'variable', modifiers: ['global'], format: ['camelCase', 'UPPER_CASE'] },
        // Something else chose its name.
        { selector: ['parameter', 'variable'], modifiers: ['destructured'], format: null },
        {
          selector: 'typeLike',
          format: ['PascalCase'],
          // IInvoice and TInvoice, but not IPAddress.
          custom: { regex: '^[IT][A-Z][a-z]', match: false },
        },
      ],
      '@typescript-eslint/no-floating-promises': 'error',
      complexity: ['error', 15],
      'max-lines': ['error', { max: 300, ...counted }],
      'max-lines-per-function': ['error', { max: 80, ...counted }],
      'no-console': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    name: 'basewright/api-tests',
    files: ['**/test/**/*.ts'],
    plugins: { basewright: plugin },
    rules: { 'basewright/file-name': 'error' },
  },
]

export default config
