import path from 'node:path'
import type { TSESLint, TSESTree } from '@typescript-eslint/utils'

export type Node = TSESTree.Node
export type Listener = TSESLint.RuleListener
type Context = Readonly<TSESLint.RuleContext<'broken', string[]>>

// The file being linted. `inSrc` is its path below `src/`, with `/` between
// the folders, and '' for a file outside it.
export type LintedFile = { absolute: string; fromRoot: string; srcDir: string; inSrc: string }

// Reports a broken rule of the architecture document by its id, such as DB-1.
export type Report = (node: Node, id: string, text: string) => void

function locate({ cwd, filename }: Context): LintedFile {
  const fromRoot = path.relative(cwd, filename).replaceAll(path.sep, '/')
  const match = /^((?:.*?\/)?src)\/(.+)$/.exec(fromRoot)
  return {
    absolute: filename,
    fromRoot,
    srcDir: match ? path.join(cwd, match[1]!) : '',
    inSrc: match?.[2] ?? '',
  }
}

export function createRule(
  description: string,
  create: (report: Report, file: LintedFile, options: readonly string[]) => Listener,
): TSESLint.RuleModule<'broken', string[]> {
  return {
    defaultOptions: [],
    meta: {
      type: 'problem',
      docs: { description },
      messages: { broken: '{{id}}: {{text}}' },
      schema: { type: 'array', items: { type: 'string' } },
    },
    create: context =>
      create(
        (node, id, text) => context.report({ node, messageId: 'broken', data: { id, text } }),
        locate(context),
        context.options,
      ),
  }
}

// The name of `x.name` or `x['name']`, or '' when it is only known at run time.
export function propertyName(node: TSESTree.MemberExpression | TSESTree.Property): string {
  const key = node.type === 'Property' ? node.key : node.property
  if (key.type === 'Literal') return String(key.value)
  return key.type === 'Identifier' && !node.computed ? key.name : ''
}

// The last name of `db`, `deps.db` or `this.db`.
export function lastName(node: Node): string {
  if (node.type === 'Identifier') return node.name
  return node.type === 'MemberExpression' ? propertyName(node) : ''
}
