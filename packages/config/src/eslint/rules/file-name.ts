import { FEATURE_FILES, partsOf, placeOf, ROLE_OF_FOLDER, STARTS } from './place.ts'
import { createRule } from './rule.ts'

type Problem = [id: string, text: string]

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/
const EMPTY_NAMES = ['helper', 'helpers', 'common', 'misc', 'manager', 'util', 'utils']
const EMPTY_ENDING = /-(helpers?|misc|common)$/
// handler2 and part-3, but not sha256, utf8 or oauth2.
const NUMBERED = /-\d+$|[a-z]{3}(?<!utf|uth|ttp|web|ipv)\d$/
const ROOT_FILES = [...STARTS, 'app.ts', 'deps.ts', 'context.ts']
const ROOT_FOLDERS = ['config', 'db', 'lib', 'middleware', 'features']
const FEATURE_FOLDERS = ['routes', 'services', 'policies', 'repository', 'jobs', 'utils']

function checkWords(file: string): Problem | undefined {
  const words = file.replace(/(\.d)?\.ts$/, '').split(/[/.]/)
  const wrong = words.find(word => !KEBAB.test(word))
  return wrong === undefined
    ? undefined
    : ['NAME-1', `"${wrong}" is not in lower case with hyphens.`]
}

function checkMeaning(file: string): Problem | undefined {
  const { name } = partsOf(file)
  const isEmpty = EMPTY_NAMES.includes(name) || EMPTY_ENDING.test(name) || NUMBERED.test(name)
  return isEmpty ? ['NAME-7', `"${name}" does not say what the file does.`] : undefined
}

// A file in a folder of items, such as `services/`. `rest` is its path inside
// that folder.
function checkItem(folder: string, rest: string, feature: string): Problem | undefined {
  const { name, role } = partsOf(rest)
  const expected = ROLE_OF_FOLDER[folder] ?? ''
  const parent = rest.split('/').at(-2)
  if (role && role !== expected)
    return expected
      ? ['NAME-2', `a file in ${folder}/ ends in .${expected}.ts, not .${role}.ts.`]
      : ['NAME-4', `a file in ${folder}/ has no suffix.`]
  if (role && name === feature)
    return ['NAME-7', `${name}.${role}.ts collects a whole role. Use one file per item.`]
  if (feature && !role && name !== 'index' && FEATURE_FILES.includes(`${name}.ts`))
    return ['NAME-5', `a feature has one ${name}.ts, directly in its folder.`]
  if (!expected) return undefined
  if (parent === undefined && !role && !(folder === 'routes' && name === 'index'))
    return ['NAME-2', `a file in ${folder}/ ends in .${expected}.ts. A part goes in a folder.`]
  if (parent !== undefined && role && parent !== name)
    return ['NAME-4', `${name}.${role}.ts goes in ${folder}/, or in a folder called ${name}/.`]
  return undefined
}

function checkFeature(file: string): Problem | undefined {
  const [, feature = '', step = '', ...rest] = file.split('/')
  if (rest.length > 0 && FEATURE_FOLDERS.includes(step))
    return checkItem(step, rest.join('/'), feature)
  if (rest.length === 0 && FEATURE_FILES.includes(step)) return undefined
  return ['LAYER-10', `${step || feature} is not one of the files and folders of a feature.`]
}

function checkTool(file: string): Problem | undefined {
  const { role } = partsOf(file)
  const isUtil = file.startsWith('lib/utils/')
  if (isUtil && file.split('/').length < 4)
    return ['NAME-4', 'a file in lib/utils/ goes in a folder for its kind, such as dates/.']
  if (/^lib\/[^/]+$/.test(file)) return ['NAME-2', 'each tool has its own folder in lib/.']
  const mayBeClient = file.startsWith('lib/') && !isUtil
  if (!role || (mayBeClient && role === 'client')) return undefined
  return ['NAME-2', `no file here ends in .${role}.ts.`]
}

function checkPlace(file: string): Problem | undefined {
  const { top } = placeOf(file)
  if (ROOT_FILES.includes(file)) return undefined
  if (!file.includes('/'))
    return ['NAME-2', `the only files directly in src/ are ${ROOT_FILES.join(', ')}.`]
  if (!ROOT_FOLDERS.includes(top))
    return ['NAME-2', `src/${top}/ is not one of ${ROOT_FOLDERS.join(', ')}.`]
  if (top === 'features') return checkFeature(file)
  if (top === 'middleware') return checkItem(top, file.slice('middleware/'.length), '')
  return checkTool(file)
}

export const fileName = createRule(
  'the name and the folder of a file say what it is',
  (report, { fromRoot, inSrc }) => ({
    Program(node) {
      // A test has the same folders as src/, so only its words are checked.
      const file = inSrc || fromRoot.replace(/^.*?(?=(^|\/)test\/)/, '').replace(/^\//, '')
      const problem =
        checkWords(file) ?? (inSrc ? (checkMeaning(file) ?? checkPlace(file)) : undefined)
      if (problem) report(node, ...problem)
    },
  }),
)
