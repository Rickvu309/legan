import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { COPY, LIST, readTools, render } from '../tools.mjs'

export const summary = `the app’s copy of the Office tools matches ${LIST}`
export const fix = `change ${LIST}, never the copy, then run node ci/tools.mjs`

export function check({ root }) {
  const path = join(root, COPY)
  if (!existsSync(path)) return [`${COPY} is missing.`]
  return readFileSync(path, 'utf8') === render(readTools(root)) ? [] : [`${COPY} differs from ${LIST}.`]
}
