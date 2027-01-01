// Where a file is: `top` is its first folder, or the file itself when it is
// directly in src/. In a feature, `step` is the folder or file below it.
export type Place = { top: string; feature: string; step: string }

export function placeOf(file: string): Place {
  const [top = '', feature = '', step = ''] = file.split('/')
  return top === 'features' ? { top, feature, step } : { top, feature: '', step: '' }
}

export const STARTS = ['server.ts', 'worker.ts']

// Each folder whose files have a suffix.
export const ROLE_OF_FOLDER: Record<string, string> = {
  routes: 'route',
  services: 'service',
  policies: 'policy',
  repository: 'repository',
  jobs: 'job',
  middleware: 'middleware',
}

export const FEATURE_FILES = ['index.ts', 'adapters.ts', 'constants.ts', 'types.ts']

// The files that only calculate: no database, network, clock or log.
export function isPure(file: string): boolean {
  return ['utils', 'policies'].includes(placeOf(file).step) || file.startsWith('lib/utils/')
}

// `send-invoice.service.ts` is { name: 'send-invoice', role: 'service' }.
export function partsOf(file: string): { name: string; role: string } {
  const [name = '', ...roles] = file
    .slice(file.lastIndexOf('/') + 1)
    .split('.')
    .slice(0, -1)
  return { name, role: roles.join('.') }
}
