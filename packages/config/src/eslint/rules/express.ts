import { onImports } from './imports.ts'
import { placeOf } from './place.ts'
import { createRule, lastName, propertyName } from './rule.ts'
import type { Node } from './rule.ts'

// The options are the packages that belong to the framework.
export const framework = createRule(
  'only routes/, middleware/, app.ts and lib/errors/ name the framework',
  (report, { inSrc }, packages) => {
    const { top, step } = placeOf(inSrc)
    const mayUse =
      ['app.ts', 'middleware'].includes(top) || step === 'routes' || inSrc.startsWith('lib/errors/')
    if (!inSrc || mayUse) return {}
    return onImports(({ node, source }) => {
      if (packages.some(name => source === name || source.startsWith(`${name}/`)))
        report(node, 'RULE-5', `this file does not know the framework, so not ${source}.`)
    })
  },
)

const VERBS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all', 'route']
const CHECKED = ['body', 'query', 'params']
const GLOBAL_TYPES = ['Express', 'express', 'express-serve-static-core']
const isRequest = (node: Node) => ['req', 'request'].includes(lastName(node))
const isResponse = (node: Node) => ['res', 'response'].includes(lastName(node))

export const express = createRule(
  'endpoints use mountRoute, and nothing is added to req or res',
  (report, { inSrc }) => {
    const isRoute = placeOf(inSrc).step === 'routes'
    const readField = (node: Node, name: string) => {
      if (isRoute && CHECKED.includes(name))
        report(node, 'VAL-1', `take ${name} from the handler’s argument, where it is checked.`)
    }
    const addField = (node: Node) =>
      report(node, 'EXP-5', 'never add fields to req or res.locals. Use the context.')
    return {
      CallExpression(node) {
        const { callee, arguments: values } = node
        if (callee.type !== 'MemberExpression') return
        const owner = lastName(callee.object)
        const method = propertyName(callee)
        const isRouter = owner === 'router' || owner.endsWith('Router')
        // app.get('name') with one argument reads a setting.
        const isSetting = owner === 'app' && method === 'get' && values.length < 2
        if (owner === 'Object' && method === 'assign' && values[0] && isRequest(values[0]))
          addField(node)
        if (isRouter && method === 'use')
          report(node, 'EXP-4', 'pass the middleware to each mountRoute.')
        if ((isRouter || owner === 'app') && VERBS.includes(method) && !isSetting)
          report(node, 'EXP-10', 'mount the endpoint with mountRoute.')
      },
      AssignmentExpression({ left }) {
        if (left.type === 'MemberExpression' && isRequest(left.object)) addField(left)
      },
      MemberExpression(node) {
        if (isResponse(node.object) && propertyName(node) === 'locals') addField(node)
        if (isRequest(node.object)) readField(node, propertyName(node))
      },
      VariableDeclarator({ id, init }) {
        if (id.type !== 'ObjectPattern' || !init || !isRequest(init)) return
        for (const field of id.properties)
          if (field.type === 'Property') readField(field, propertyName(field))
      },
      TSModuleDeclaration(node) {
        const name = node.id.type === 'Literal' ? node.id.value : lastName(node.id)
        if (GLOBAL_TYPES.includes(name)) addField(node)
      },
    }
  },
)
