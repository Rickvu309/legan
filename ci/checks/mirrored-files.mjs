import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'mirrored app and server files stay byte-for-byte identical'
export const fix = 'update both copies of the mirrored file (or move the logic to shared/) so app and server stay in sync.'

export const MIRRORS = [
  ['app/src/pages/factory/approval.ts', 'server/src/modules/factory/approval.ts'],
  ['app/src/pages/factory/caseLinks.ts', 'server/src/modules/factory/caseLinks.ts'],
  ['app/src/pages/factory/fix.ts', 'server/src/modules/factory/fix.ts'],
  ['app/src/pages/factory/gaps.ts', 'server/src/modules/factory/gaps.ts'],
  ['app/src/pages/factory/lasting.ts', 'server/src/modules/factory/lasting.ts'],
  ['app/src/pages/factory/mark.ts', 'server/src/modules/factory/mark.ts'],
  ['app/src/pages/factory/namedFiles.ts', 'server/src/modules/factory/namedFiles.ts'],
  ['app/src/pages/factory/orderLocks.ts', 'server/src/modules/factory/orderLocks.ts'],
  ['app/src/pages/factory/standing.ts', 'server/src/modules/factory/standing.ts'],
  ['app/src/pages/web-access/webCases.json', 'server/src/modules/documents/testing/webCases.json'],
  ['app/src/pages/web-access/webRule.ts', 'server/src/modules/workspace/webRule.ts'],
  ['app/src/pages/workspace/countedAs.ts', 'server/src/modules/workspace/countedAs.ts'],
  ['app/src/pages/workspace/documents/chartValues.json', 'server/src/modules/documents/chartValues.json'],
  ['app/src/pages/workspace/documents/documentLanguage.ts', 'server/src/modules/documents/documentLanguage.ts'],
  ['app/src/pages/workspace/documents/docxText.ts', 'server/src/modules/documents/docxText.ts'],
]

export function comparePairs(root, pairs = MIRRORS) {
  const problems = []
  for (const [left, right] of pairs) {
    const leftPath = join(root, left)
    const rightPath = join(root, right)
    if (!existsSync(leftPath) || !existsSync(rightPath)) {
      if (existsSync(leftPath) !== existsSync(rightPath)) {
        problems.push(`${left}  mirror-missing  one half of the mirrored pair with ${right} is missing`)
      }
      continue
    }
    const leftBytes = readFileSync(leftPath)
    const rightBytes = readFileSync(rightPath)
    if (!leftBytes.equals(rightBytes)) {
      problems.push(`${left}  mirror-drift  differs from mirrored ${right}`)
    }
  }
  return problems
}

export function check({ root }) {
  return comparePairs(root)
}
