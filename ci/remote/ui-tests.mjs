import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
export const UI_TEST_DIR = 'ci/verify/core'
export const UI_TEST_FILES = `${UI_TEST_DIR}/*.ui-test.mjs`
export const UI_SLOW = '^slow drive: '
export const UI_SLOW_PARTS = {
  stale: '^slow drive: stale ',
  made: '^slow drive: made ',
  idle: '^slow drive: idle ',
  started: '^slow drive: started ',
  agent: '^slow drive: agent ',
}

export function uiTestTitles(at = root) {
  const dir = join(at, UI_TEST_DIR)
  return readdirSync(dir).filter(name => name.endsWith('.ui-test.mjs')).sort().flatMap(name =>
    [...readFileSync(join(dir, name), 'utf8').matchAll(/^test\((['"`])(.+?)\1/gm)].map(found => found[2]))
}

export function uiTestsNamed(pattern, at = root) {
  let match
  try {
    match = new RegExp(pattern)
  } catch {
    return []
  }
  return uiTestTitles(at).filter(title => match.test(title))
}

export const noUiTest = (pattern, at = root) =>
  `No ui test is named like ${JSON.stringify(pattern)}. --only is a case-sensitive regular expression over the names in ${UI_TEST_FILES}, such as:\n${uiTestTitles(at).map(title => `  ${title}`).join('\n')}`
