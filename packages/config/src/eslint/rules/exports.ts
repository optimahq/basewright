import type { TSESTree } from '@typescript-eslint/utils'
import { partsOf, placeOf } from './place.ts'
import { createRule } from './rule.ts'
import type { Node } from './rule.ts'

const UPPER_SNAKE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// The one name that a file exports, or '' when the document does not fix it.
function expectedExport(file: string): string {
  const { name, role } = partsOf(file)
  const { top, step } = placeOf(file)
  const camel = name.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())
  // The context's middleware also exports the functions that read the context.
  if (name === 'index' || file === 'middleware/context.middleware.ts') return ''
  if (role === 'route' || role === 'job') return camel + capitalize(role)
  if (role === 'client') return `create${capitalize(camel)}Client`
  const isInFolder = top === 'middleware' || (top === 'features' && !step.endsWith('.ts'))
  return role || isInFolder || file.startsWith('lib/utils/') ? camel : ''
}

const nameOf = (node: TSESTree.Identifier | TSESTree.StringLiteral) =>
  node.type === 'Identifier' ? node.name : node.value

// The values that a statement exports. A file may export types besides.
function exportedValues(statement: TSESTree.ProgramStatement): string[] {
  if (statement.type === 'ExportAllDeclaration') return statement.exportKind === 'type' ? [] : ['*']
  if (statement.type !== 'ExportNamedDeclaration' || statement.exportKind === 'type') return []
  const { declaration, specifiers } = statement
  if (!declaration)
    return specifiers.filter(s => s.exportKind !== 'type').map(s => nameOf(s.exported))
  if (declaration.type === 'VariableDeclaration')
    return declaration.declarations.map(({ id }) => (id.type === 'Identifier' ? id.name : '*'))
  if (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration')
    return [declaration.id?.name ?? '']
  return []
}

const isReExport = (node: Node) =>
  node.type === 'ExportAllDeclaration' || (node.type === 'ExportNamedDeclaration' && !!node.source)

export const exportsRule = createRule(
  'a file exports the one thing it is named after',
  (report, { inSrc }) => {
    if (!inSrc) return {}
    const { top, step } = placeOf(inSrc)
    const { role } = partsOf(inSrc)
    const expected = expectedExport(inSrc)

    function checkClass(node: TSESTree.ClassDeclaration | TSESTree.ClassExpression) {
      // A tool may have an error of its own, which extends Error.
      if (['features', 'middleware'].includes(top) || (top === 'lib' && !node.superClass))
        report(node, 'FILE-6', 'write functions. A tool in lib/ is made by a create function.')
    }
    function checkName(node: TSESTree.Program) {
      // A client also exports the errors it throws.
      const names = node.body
        .flatMap(exportedValues)
        .filter(name => role !== 'client' || !name.endsWith('Error'))
      // A part without a suffix may hold only types or fixed values.
      if (!role && names.every(name => UPPER_SNAKE.test(name))) return
      if (names.length === 1 && names[0] === expected) return
      // That one is reported as FILE-5.
      if (node.body.some(({ type }) => type === 'ExportDefaultDeclaration')) return
      const id = role === 'middleware' && names.length > 1 ? 'MID-5' : 'NAME-3'
      const found = names.join(', ') || 'nothing'
      report(node, id, `this file exports one value, ${expected}. Now it exports ${found}.`)
    }

    return {
      ClassDeclaration: checkClass,
      ClassExpression: checkClass,
      ExportDefaultDeclaration: node => report(node, 'FILE-5', 'use a named export.'),
      ExportSpecifier(node) {
        if (nameOf(node.exported) === 'default') report(node, 'FILE-5', 'use a named export.')
      },
      Program(node) {
        if (expected) checkName(node)
        const extra = step === 'index.ts' && node.body.find(statement => !isReExport(statement))
        if (extra) report(extra, 'LAYER-8', 'index.ts only passes on: export … from.')
      },
    }
  },
)

function isFixed(node: Node | null): boolean {
  switch (node?.type) {
    case 'Literal':
      return !('regex' in node)
    case 'TemplateLiteral':
      return node.expressions.length === 0
    case 'UnaryExpression':
      return isFixed(node.argument)
    case 'BinaryExpression':
      return isFixed(node.left) && isFixed(node.right)
    case 'TSSatisfiesExpression':
      return isFixed(node.expression)
    case 'TSAsExpression': {
      const { typeAnnotation: type } = node
      if (type.type !== 'TSTypeReference' || type.typeName.type !== 'Identifier') return false
      return type.typeName.name === 'const'
    }
    default:
      return false
  }
}

export const constantName = createRule(
  'a fixed value at the top of a file is in UPPER_SNAKE_CASE',
  report => ({
    'VariableDeclaration[kind="const"] > VariableDeclarator'(node: TSESTree.VariableDeclarator) {
      const above = node.parent.parent
      const isTop = above.type === 'Program' || above.type === 'ExportNamedDeclaration'
      if (!isTop || node.id.type !== 'Identifier' || !isFixed(node.init)) return
      if (!UPPER_SNAKE.test(node.id.name))
        report(node.id, 'NAME-12', `${node.id.name} is a fixed value: use UPPER_SNAKE_CASE.`)
    },
  }),
)
