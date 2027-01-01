import markdown from '@basewright/config/eslint/markdown'
import node from '@basewright/config/eslint/node'

export default [
  ...node,
  ...markdown,
  {
    // Every client runs this code, so it depends on zod and itself alone. A type
    // import counts too: the published declarations would still name the module.
    files: ['src/generic/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!zod$|\\.{1,2}/)|/(server|profiles)/',
              message: 'The shared part imports only zod and its own files.',
            },
          ],
        },
      ],
    },
  },
  {
    // Every profile runs this code, so it names no framework.
    files: ['src/generic/server/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!zod$|node:|\\.{1,2}/)|/profiles/',
              message: 'The server part imports only zod, Node and generic files, and no profile.',
            },
          ],
        },
      ],
    },
  },
  {
    // A project installs one framework, so a profile never needs another's.
    files: ['src/profiles/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.\\./(?!\\.\\./generic/)',
              message: 'Outside its own folder, a profile imports only the generic part.',
            },
          ],
        },
      ],
    },
  },
]
