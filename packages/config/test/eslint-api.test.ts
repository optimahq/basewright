// A small API that follows the architecture document, linted with the real
// preset, and one file for each way to break a rule.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { ESLint } from 'eslint'
import api from '../src/eslint/api.ts'
import nodeExpress from '../src/eslint/node-express.ts'

const F = 'src/features/invoices'

const GOOD: Record<string, string> = {
  'src/server.ts': `import { createApp } from './app.ts'
import { readEnv } from './config/env.ts'
import { createDb } from './db/client.ts'
import { createLogger } from './lib/logger/index.ts'
const env = readEnv()
const db = createDb(env.DATABASE_URL)
const app = createApp({ db, logger: createLogger() })
app.listen(env.PORT)
process.once('SIGTERM', () => db.close())
`,
  'src/worker.ts': `import { sendInvoiceMailsJob } from './features/invoices/jobs/send-invoice-mails.job.ts'
sendInvoiceMailsJob()
`,
  'src/app.ts': `import express from 'express'
import type { Deps } from './deps.ts'
import { mapDbError } from './db/map-db-error.ts'
import { invoiceRoutes } from './features/invoices/routes/index.ts'
import { createContext } from './middleware/context.middleware.ts'
export function createApp(deps: Deps) {
  const app = express()
  app.set('trust proxy', 1)
  if (app.get('trust proxy')) app.use(createContext(deps))
  invoiceRoutes(app, deps)
  app.use(mapDbError)
  return app
}
`,
  'src/deps.ts': `import type { Db } from './db/client.ts'
import type { Logger } from 'pino'
export type Deps = { db: Db; logger: Logger }
`,
  'src/context.ts': `import type { Logger } from 'pino'
export type Context = { requestId: string; userId: string; log: Logger }
`,
  'src/config/env.ts': `export function readEnv(source = process.env) {
  return { PORT: Number(source.PORT), DATABASE_URL: String(source.DATABASE_URL) }
}
`,
  'src/db/client.ts': `import pg from 'pg'
export type Db = { query(text: string): Promise<unknown>; transaction(run: () => void): Promise<void>; close(): void }
export function createDb(url: string): Db {
  return new pg.Pool({ url })
}
`,
  'src/db/map-db-error.ts': `import { HttpError } from '../lib/errors/index.ts'
export const mapDbError = () => new HttpError()
`,
  'src/lib/errors/index.ts': `export { HttpError } from '@basewright/contract/node-express'\n`,
  'src/lib/logger/index.ts': `import { pino } from 'pino'
export const createLogger = () => pino()
`,
  'src/lib/mail/index.ts': `export * from './smtp.client.ts'\n`,
  'src/lib/mail/smtp.client.ts': `export class MailError extends Error {}
const TIMEOUT_MS = 10 * 1000
export const createSmtpClient = (url: string) => ({
  send: () => fetch(url, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS) }),
})
`,
  'src/lib/utils/dates/add-days.ts': `const DAY_MS = 86_400_000
export function addDays(from: Date, days: number) {
  return new Date(from.getTime() + days * DAY_MS)
}
`,
  'src/lib/utils/text/hash-sha256.ts': `import { createHash } from 'node:crypto'
export const hashSha256 = (text: string) => createHash('sha256').update(text).digest('hex')
`,
  'src/middleware/context.middleware.ts': `import type { Request, RequestHandler } from 'express'
import type { Context } from '../context.ts'
import type { Deps } from '../deps.ts'
const contexts = new WeakMap<Request, Context>()
export const createContext = ({ logger }: Deps): RequestHandler => (req, _res, next) => {
  contexts.set(req, { requestId: 'id', userId: 'id', log: logger })
  next()
}
export const contextOf = (req: Request) => contexts.get(req)
`,
  'src/middleware/require-user.middleware.ts': `import { HttpError } from '../lib/errors/index.ts'
import { contextOf } from './context.middleware.ts'
export const requireUser = () => (req: never) => {
  if (!contextOf(req)) throw new HttpError()
}
`,
  [`${F}/routes/index.ts`]: `import type { IRouter } from 'express'
import type { Deps } from '../../../deps.ts'
import { sendInvoiceRoute } from './send-invoice.route.ts'
export function invoiceRoutes(router: IRouter, deps: Deps) {
  sendInvoiceRoute(router, deps)
}
`,
  [`${F}/routes/send-invoice.route.ts`]: `import type { IRouter } from 'express'
import { mountRoute } from '@basewright/contract/node-express'
import type { Deps } from '../../../deps.ts'
import { contextOf } from '../../../middleware/context.middleware.ts'
import { requireUser } from '../../../middleware/require-user.middleware.ts'
import { toInvoice } from '../adapters.ts'
import { sendInvoice } from '../services/send-invoice/index.ts'
export function sendInvoiceRoute(router: IRouter, deps: Deps) {
  mountRoute(router, {}, {}, requireUser(), async ({ params, req }: never) =>
    toInvoice(await sendInvoice(deps, contextOf(req)!, params)),
  )
}
`,
  [`${F}/services/send-invoice/index.ts`]: `export * from './send-invoice.service.ts'\n`,
  [`${F}/services/send-invoice/send-invoice.service.ts`]: `import type { Context } from '../../../../context.ts'
import type { Db } from '../../../../db/client.ts'
import type { Deps } from '../../../../deps.ts'
import { HttpError } from '../../../../lib/errors/index.ts'
import { getProject } from '../../../projects/index.ts'
import { canSendInvoice } from '../../policies/can-send-invoice.policy.ts'
import { findInvoice } from '../../repository/find-invoice.repository.ts'
import { buildInvoiceMail } from './build-invoice-mail.ts'
export type SendInvoiceInput = { invoiceId: string }
export async function sendInvoice(deps: Deps, { log }: Context, input: SendInvoiceInput) {
  const db: Db = deps.db
  const invoice = await findInvoice(db, input.invoiceId)
  if (!canSendInvoice(invoice) || !getProject()) throw new HttpError()
  await db.transaction(() => void buildInvoiceMail(invoice))
  try {
    log.info({ invoiceId: invoice.id }, 'invoice sent')
  } catch (error) {
    log.error({ err: error }, 'failed')
  }
  return invoice
}
`,
  [`${F}/services/send-invoice/build-invoice-mail.ts`]: `import type { InvoiceRecord } from '../../types.ts'
export const buildInvoiceMail = ({ id }: InvoiceRecord) => ({ id })
`,
  [`${F}/services/shared/check-invoice-dates.ts`]: `export const checkInvoiceDates = () => true\n`,
  [`${F}/services/update-invoice.service.ts`]: `import { checkInvoiceDates } from './shared/check-invoice-dates.ts'
export const updateInvoice = () => checkInvoiceDates()
`,
  [`${F}/policies/can-send-invoice.policy.ts`]: `import type { InvoiceRecord } from '../types.ts'
export const canSendInvoice = ({ id }: InvoiceRecord) => id !== ''
`,
  [`${F}/repository/find-invoice.repository.ts`]: `import type { Db } from '../../../db/client.ts'
import type { InvoiceRecord } from '../types.ts'
export async function findInvoice(db: Db, invoiceId: string) {
  await db.query(invoiceId)
  return { id: invoiceId } as InvoiceRecord
}
`,
  [`${F}/jobs/send-invoice-mails.job.ts`]: `import { updateInvoice } from '../services/update-invoice.service.ts'
export const sendInvoiceMailsJob = () => updateInvoice()
`,
  [`${F}/utils/calculate-invoice-total.ts`]: `import { MAX_INVOICE_LINES } from '../constants.ts'
export const calculateInvoiceTotal = (lines: number[]) => lines.slice(0, MAX_INVOICE_LINES).length
`,
  [`${F}/adapters.ts`]: `import type { InvoiceRecord } from './types.ts'
export const toInvoice = ({ id }: InvoiceRecord) => ({ id })
`,
  [`${F}/constants.ts`]: `export const MAX_INVOICE_LINES = 200
export const INVOICE_STATES = ['draft', 'sent'] as const
`,
  [`${F}/types.ts`]: `export type InvoiceRecord = { id: string }\nexport type IPAddress = string\n`,
  [`${F}/index.ts`]: `export { updateInvoice } from './services/update-invoice.service.ts'
export type { InvoiceRecord } from './types.ts'
`,
  'src/features/projects/index.ts': `export { getProject } from './services/get-project.service.ts'\n`,
  'src/features/projects/services/get-project.service.ts': `export const getProject = () => true\n`,
  'test/features/invoices/routes/send-invoice.route.test.ts': `export {}\n`,
}

const SERVICE = `${F}/services`
const service = (body: string, head = '') =>
  `${head}\nexport async function tryIt(log: never, db: never, error: Error) {\nvoid [log, db, error]\n${body}\n}\n`

// [what breaks when this file is added, its path, its content]. An id of the
// document, or the name of the ESLint rule that has no id in its message.
const BAD: [string, string, string][] = [
  // Names and places
  ['NAME-1', `${SERVICE}/getInvoice.service.ts`, 'export const getInvoice = () => 1\n'],
  ['NAME-1', 'test/features/Invoices.test.ts', 'export {}\n'],
  ['NAME-2', `${SERVICE}/get-invoice.repository.ts`, 'export const getInvoice = () => 1\n'],
  ['NAME-2', `${SERVICE}/get-invoice.ts`, 'export const getInvoice = () => 1\n'],
  ['NAME-2', 'src/constants/limits.ts', 'export const MAX = 1\n'],
  ['NAME-2', 'src/main.ts', 'export {}\n'],
  ['NAME-2', 'src/lib/mail.ts', 'export {}\n'],
  ['NAME-3', `${SERVICE}/get-invoice.service.ts`, 'export const loadInvoice = () => 1\n'],
  [
    'NAME-3',
    `${SERVICE}/list-invoices.service.ts`,
    'export const listInvoices = () => 1\nexport const countInvoices = () => 1\n',
  ],
  ['NAME-3', `${F}/routes/get-invoice.route.ts`, 'export const getInvoice = () => 1\n'],
  ['NAME-4', `${F}/utils/add-tax.util.ts`, 'export const addTax = () => 1\n'],
  ['NAME-4', 'src/lib/utils/add-tax.ts', 'export const addTax = () => 1\n'],
  [
    'NAME-4',
    `${SERVICE}/open-invoice.service.ts`,
    `import { buildInvoiceMail } from './send-invoice/build-invoice-mail.ts'\nexport const openInvoice = buildInvoiceMail\n`,
  ],
  ['NAME-5', `${SERVICE}/close-invoice/types.ts`, 'export type Closed = true\n'],
  ['NAME-7', `${SERVICE}/invoices.service.ts`, 'export const invoices = () => 1\n'],
  ['NAME-7', `${F}/utils/helpers.ts`, 'export const helpers = () => 1\n'],
  ['NAME-7', `${SERVICE}/shared/handler2.ts`, 'export const handler2 = () => 1\n'],
  ['LAYER-10', `${F}/helpers/add-tax.ts`, 'export const addTax = () => 1\n'],
  ['LAYER-10', `${F}/schema.ts`, 'export const schema = () => 1\n'],
  ['LAYER-8', 'src/features/users/index.ts', 'export const getUser = () => 1\n'],
  [
    '@typescript-eslint/naming-convention',
    `${SERVICE}/type-one.service.ts`,
    'export type IInvoice = string\nexport const typeOne = () => 1\n',
  ],
  [
    '@typescript-eslint/naming-convention',
    `${SERVICE}/type-two.service.ts`,
    'export type invoiceInput = string\nexport const typeTwo = () => 1\n',
  ],
  [
    '@typescript-eslint/naming-convention',
    `${SERVICE}/read-it.service.ts`,
    'export function readIt(invoice_id: string) {\n  return invoice_id\n}\n',
  ],
  [
    'NAME-12',
    `${SERVICE}/cap-it.service.ts`,
    'const maxLines = 200\nexport const capIt = () => maxLines\n',
  ],
  ['FILE-5', `${SERVICE}/drop-it.service.ts`, 'export default function dropIt() {}\n'],
  [
    'FILE-6',
    `${SERVICE}/class-it.service.ts`,
    'class Invoices {}\nexport const classIt = () => new Invoices()\n',
  ],
  ['FILE-6', 'src/lib/files/index.ts', 'export class Files {}\n'],
  [
    'MID-5',
    'src/middleware/limit-requests.middleware.ts',
    'export const limitRequests = () => 1\nexport const limitSignIn = () => 1\n',
  ],
  // Imports
  [
    'LAYER-4',
    `${F}/routes/find-invoice.route.ts`,
    `import { findInvoice } from '../repository/find-invoice.repository.ts'\nexport const findInvoiceRoute = findInvoice\n`,
  ],
  [
    'LAYER-3',
    `${F}/routes/ask-invoice.route.ts`,
    `import { canSendInvoice } from '../policies/can-send-invoice.policy.ts'\nexport const askInvoiceRoute = canSendInvoice\n`,
  ],
  [
    'LAYER-7',
    `${SERVICE}/adapt-it.service.ts`,
    `import { toInvoice } from '@/features/invoices/adapters'\nexport const adaptIt = toInvoice\n`,
  ],
  [
    'LAYER-1',
    `${F}/routes/copy-invoice.route.ts`,
    `import { sendInvoiceRoute } from './send-invoice.route.ts'\nexport const copyInvoiceRoute = sendInvoiceRoute\n`,
  ],
  [
    'LAYER-8',
    `${SERVICE}/reach-in.service.ts`,
    `import { getProject } from '../../projects/services/get-project.service.ts'\nexport const reachIn = getProject\n`,
  ],
  [
    'ENV-1',
    `${SERVICE}/set-it.service.ts`,
    `import { readEnv } from '../../../config/env.ts'\nexport const setIt = readEnv\n`,
  ],
  [
    'DB-1',
    `${F}/repository/open-db.repository.ts`,
    `import { createDb } from '../../../db/client.ts'\nexport const openDb = createDb\n`,
  ],
  [
    'MID-3',
    'src/middleware/load-project.middleware.ts',
    `import { getProject } from '../features/projects/index.ts'\nexport const loadProject = getProject\n`,
  ],
  [
    'CTX-4',
    `${F}/repository/list-mine.repository.ts`,
    `import type { Context } from '../../../context.ts'\nexport const listMine = (ctx: Context) => ctx\n`,
  ],
  [
    'ERR-9',
    `${F}/repository/get-mine.repository.ts`,
    `import { HttpError } from '../../../lib/errors/index.ts'\nexport const getMine = () => new HttpError()\n`,
  ],
  // Code
  ['ENV-1', `${SERVICE}/try-it.service.ts`, service('return process.env.PORT')],
  ['ENV-1', `${SERVICE}/try-it.service.ts`, service('const { env } = process\nreturn env')],
  ['ENV-3', 'src/config/env.ts', `export const readEnv = () => process.env.NODE_ENV\n`],
  ['LAYER-4', `${SERVICE}/try-it.service.ts`, service(`await db.query('select 1')`)],
  [
    'LAYER-4',
    `${SERVICE}/try-it.service.ts`,
    service('return sql', `import { sql } from 'kysely'`),
  ],
  ['LAYER-6', `${F}/utils/is-late.ts`, 'export const isLate = (due: Date) => due < new Date()\n'],
  ['LAYER-6', 'src/lib/utils/dates/now-ms.ts', 'export const nowMs = () => Date.now()\n'],
  ['LAYER-3', `${F}/policies/can-open.policy.ts`, 'export const canOpen = () => Date.now() > 1\n'],
  [
    'LOG-1',
    `${SERVICE}/try-it.service.ts`,
    service('return pino()', `import { pino } from 'pino'`),
  ],
  ['no-console', `${SERVICE}/try-it.service.ts`, service(`console.log('hi')`)],
  ['LOG-5', `${SERVICE}/try-it.service.ts`, service(`log.error({ error }, 'failed')`)],
  ['LOG-5', `${SERVICE}/try-it.service.ts`, service(`log.error({ cause: error }, 'failed')`)],
  [
    'LOG-7',
    `${F}/repository/log-it.repository.ts`,
    `export const logIt = (log: never) => log.info('hi')\n`,
  ],
  ['LOG-7', 'src/lib/files/index.ts', `export const save = (logger: never) => logger.info('hi')\n`],
  ['CALL-2', `${SERVICE}/try-it.service.ts`, service(`return fetch('https://a.test')`)],
  [
    'CALL-2',
    `${SERVICE}/try-it.service.ts`,
    service(`return fetch('https://a.test', { method: 'GET' })`),
  ],
  [
    'CTX-6',
    `${SERVICE}/try-it.service.ts`,
    service('return AsyncLocalStorage', `import { AsyncLocalStorage } from 'node:async_hooks'`),
  ],
  [
    'SEC-6',
    `${SERVICE}/try-it.service.ts`,
    service(`exec('ls')`, `import { exec } from 'node:child_process'`),
  ],
  [
    'SEC-6',
    `${SERVICE}/try-it.service.ts`,
    service(`cp.exec('ls')`, `import * as cp from 'node:child_process'`),
  ],
  [
    'SEC-6',
    `${SERVICE}/try-it.service.ts`,
    service(`spawn('ls', [], { shell: true })`, `import { spawn } from 'node:child_process'`),
  ],
  ['no-eval', `${SERVICE}/try-it.service.ts`, service(`return eval('1')`)],
  ['no-new-func', `${SERVICE}/try-it.service.ts`, service(`return new Function('return 1')`)],
  ['SEC-10', `${SERVICE}/try-it.service.ts`, service('return Math.random()')],
  [
    '@typescript-eslint/no-floating-promises',
    `${SERVICE}/try-it.service.ts`,
    service('Promise.resolve(1)'),
  ],
  ['max-lines-per-function', `${SERVICE}/try-it.service.ts`, service('void 0\n'.repeat(80))],
  // The node-express profile
  [
    'RULE-5',
    `${SERVICE}/try-it.service.ts`,
    service('return 1', `import type { Request } from 'express'\nexport type Input = Request`),
  ],
  [
    'EXP-4',
    `${F}/routes/use-it.route.ts`,
    'export const useItRoute = (router: never) => router.use(1)\n',
  ],
  [
    'EXP-10',
    `${F}/routes/get-it.route.ts`,
    `export const getItRoute = (router: never) => router.get('/', 1)\n`,
  ],
  [
    'EXP-5',
    'src/middleware/add-user.middleware.ts',
    'export const addUser = () => (req: { user: number }) => {\n  req.user = 1\n}\n',
  ],
  [
    'EXP-5',
    'src/middleware/add-local.middleware.ts',
    'export const addLocal = () => (res: never) => res.locals\n',
  ],
  [
    'VAL-1',
    `${F}/routes/read-it.route.ts`,
    'export const readItRoute = (req: never) => req.body\n',
  ],
]

let dir: string
let eslint: ESLint

function write(files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    writeFileSync(path.join(dir, name), content)
  }
}

// Each problem as `file: id`.
async function lint(config: ESLint.Options['overrideConfig'], ...files: string[]) {
  eslint = new ESLint({ cwd: dir, overrideConfigFile: true, overrideConfig: config })
  const results = await eslint.lintFiles(files.length ? files : ['src', 'test'])
  return results.flatMap(({ filePath, messages }) =>
    messages.map(({ ruleId, message }) => ({
      file: path.relative(dir, filePath),
      id: /^([A-Z]+-\d+): /.exec(message)?.[1] ?? ruleId ?? message,
    })),
  )
}

before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'api-'))
  write({
    ...GOOD,
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        strict: true,
        module: 'nodenext',
        allowImportingTsExtensions: true,
        noEmit: true,
      },
      include: ['src'],
    }),
  })
})

after(() => rmSync(dir, { recursive: true, force: true }))

test('an API that follows the document has no problem', async () => {
  assert.deepEqual(await lint(nodeExpress), [])
})

test('each broken rule is reported, and no other', async t => {
  for (const [id, file, content] of BAD) {
    await t.test(`${id} in ${file}`, async () => {
      const before = GOOD[file]
      write({ [file]: content })
      try {
        const found = await lint(nodeExpress, file)
        // process.env.NODE_ENV in a service would break two rules, for example.
        assert.deepEqual([...new Set(found.map(problem => problem.id))], [id])
      } finally {
        rmSync(path.join(dir, file))
        if (before !== undefined) write({ [file]: before })
      }
    })
  }
})

test('files that import each other are reported, types too', async () => {
  const files = [`${F}/types.ts`, `${F}/constants.ts`]
  write({
    [files[0]!]: `import type { State } from './constants.ts'\nexport type InvoiceRecord = { id: State }\n`,
    [files[1]!]: `import type { InvoiceRecord } from './types.ts'\nexport type State = string\nexport type All = InvoiceRecord[]\n`,
  })
  try {
    const found = await lint(nodeExpress, ...files)
    const loops = found.filter(({ id }) => id === 'DEP-5').map(({ file }) => file)
    assert.deepEqual(loops.sort(), [...files].sort())
  } finally {
    write({ [files[0]!]: GOOD[files[0]!]!, [files[1]!]: GOOD[files[1]!]! })
  }
})

test('features that call each other are reported when no file does', async () => {
  // invoices/index.ts does not offer sendInvoice, so the files form no loop.
  const file = 'src/features/projects/services/close-project.service.ts'
  write({
    [file]: `import { updateInvoice } from '../../invoices/index.ts'\nexport const closeProject = updateInvoice\n`,
  })
  try {
    assert.deepEqual(await lint(nodeExpress, file), [{ file, id: 'DEP-5' }])
  } finally {
    rmSync(path.join(dir, file))
  }
})

test('the generic preset knows no framework', async () => {
  const file = `${F}/routes/get-it.route.ts`
  write({ [file]: `export const getItRoute = (router: never) => router.get('/', 1)\n` })
  try {
    assert.deepEqual(await lint(api, file), [])
  } finally {
    rmSync(path.join(dir, file))
  }
})
