import markdown from '@basewright/config/eslint/markdown'
import node from '@basewright/config/eslint/node'

export default [
  ...node,
  ...markdown,
  {
    // Every client runs this code, so it depends on zod and itself alone. A type
    // import counts too: the published declarations would still name the module.
    files: ['src/http/**/*.ts', 'src/common/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!zod$|\\.{1,2}/)',
              message: 'The shared part imports only zod and its own files.',
            },
          ],
        },
      ],
    },
  },
  {
    // Every profile runs this code, so it names no framework.
    files: ['src/server/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!zod$|node:|\\.{1,2}/)|/profiles/',
              message: 'The server part imports only zod, Node and its own files, and no profile.',
            },
          ],
        },
      ],
    },
  },
]
