// This repo uses its own presets, imported by package name like any consumer.
import markdown from '@basewright/config/eslint/markdown'
import node from '@basewright/config/eslint/node'

export default [...node, ...markdown]
