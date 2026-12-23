import { readFileSync, writeFileSync } from 'node:fs'
const sub = (p, a, b) => { const s = readFileSync(p, 'utf8'); if (!s.includes(a)) throw new Error(p); writeFileSync(p, s.replace(a, b)) }
sub('runner/test/fake-agents.mjs', "`${GATE}const fs = require('node:fs')", "`${GATE}const fs = require('node:fs')\nprocess.on('uncaughtException', e => { fs.writeFileSync('.died', Date.now() + ' ' + e.stack); process.exit(1) })")
sub('runner/files.mjs', "  await copyFile(join(dir, report ? REPORT_FILE : DECK_CHECK_FILE), full)", "  const from = Date.now()\n  await copyFile(join(dir, report ? REPORT_FILE : DECK_CHECK_FILE), full)\n  ;(globalThis.copies ??= []).push([from, Date.now()])")
