import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Listener, Node } from './rule.ts'

export type Import = { node: Node; source: string; typeOnly: boolean; names: string[] }

// Calls `visit` for every way a file can name another: import, export … from,
// import(…) and import('…') as a type.
export function onImports(visit: (found: Import) => void): Listener {
  return {
    ImportDeclaration(node) {
      const { specifiers } = node
      const typeOnly =
        node.importKind === 'type' ||
        (specifiers.length > 0 &&
          specifiers.every(s => s.type === 'ImportSpecifier' && s.importKind === 'type'))
      const names = specifiers.map(s => {
        if (s.type !== 'ImportSpecifier') return '*'
        return s.imported.type === 'Identifier' ? s.imported.name : s.imported.value
      })
      visit({ node, source: node.source.value, typeOnly, names })
    },
    ExportNamedDeclaration(node) {
      if (!node.source) return
      const typeOnly =
        node.exportKind === 'type' ||
        (node.specifiers.length > 0 && node.specifiers.every(s => s.exportKind === 'type'))
      const names = node.specifiers.map(({ local }) =>
        local.type === 'Identifier' ? local.name : local.value,
      )
      visit({ node, source: node.source.value, typeOnly, names })
    },
    ExportAllDeclaration(node) {
      const typeOnly = node.exportKind === 'type'
      visit({ node, source: node.source.value, typeOnly, names: ['*'] })
    },
    ImportExpression(node) {
      if (node.source.type !== 'Literal') return
      visit({ node, source: String(node.source.value), typeOnly: false, names: ['*'] })
    },
    TSImportType(node) {
      visit({ node, source: node.source.value, typeOnly: true, names: ['*'] })
    },
  }
}

const isFile = (file: string) => existsSync(file) && statSync(file).isFile()

// The file that a relative or `@/` import points to, or undefined for a package.
// A file that does not exist yet still gets its path, so its place is checked.
export function resolveImport(
  source: string,
  fromFile: string,
  srcDir: string,
): string | undefined {
  const isAlias = source.startsWith('@/')
  if (!isAlias && !/^\.{1,2}(\/|$)/.test(source)) return undefined
  const target = isAlias
    ? path.join(srcDir, source.slice(2))
    : path.resolve(path.dirname(fromFile), source)
  const asTs = target.replace(/\.js$/, '.ts')
  const found = [asTs, `${target}.ts`, path.join(target, 'index.ts')].find(isFile)
  return found ?? (path.extname(asTs) === '.ts' ? asTs : `${target}.ts`)
}

// The path below src/, or undefined for a file outside it.
export function pathInSrc(file: string, srcDir: string): string | undefined {
  const inside = path.relative(srcDir, file).replaceAll(path.sep, '/')
  return inside.startsWith('../') ? undefined : inside
}
