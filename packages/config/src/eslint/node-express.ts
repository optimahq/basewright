import api, { API_FILES } from './api.ts'
import type { Linter } from 'eslint'

const FRAMEWORK_PACKAGES = [
  '@basewright/contract/node-express',
  'cors',
  'express',
  'express-rate-limit',
  'express-serve-static-core',
  'helmet',
]

// api + what the node-express profile adds.
const config: Linter.Config[] = [
  ...api,
  {
    name: 'basewright/node-express',
    files: API_FILES,
    rules: {
      'basewright/express': 'error',
      'basewright/framework': ['error', ...FRAMEWORK_PACKAGES],
    },
  },
]

export default config
