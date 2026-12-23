import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'lock-')), a = join(dir, 'report.md'), b = join(dir, '.draft.md')
const ways = { none: () => new Promise(ok => setImmediate(ok)), copyFile: () => copyFile(a, b), readThenWrite: async () => writeFile(b, await readFile(a)) }
for (const [name, copy] of Object.entries(ways)) {
  writeFileSync(a, '# Draft\n')
  const child = spawn(process.execPath, ['-e', `const fs=require('fs');const c={};let n=0;const end=Date.now()+5000;while(Date.now()<end){n++;try{fs.writeFileSync(${JSON.stringify(a)},'# Corrected\\n')}catch(e){c[e.code]=(c[e.code]??0)+1}};console.log(JSON.stringify({writes:n,failed:c}))`], { stdio: ['ignore', 'pipe', 'inherit'] })
  let out = '', over = false, copies = 0; const errors = {}
  child.stdout.on('data', d => { out += d }); child.on('close', () => { over = true })
  while (!over) { try { await copy(); copies++ } catch (e) { errors[e.code] = (errors[e.code] ?? 0) + 1 } }
  console.log('LOCK', name, out.trim(), JSON.stringify({ copies, errors }))
}
