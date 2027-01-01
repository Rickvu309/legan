import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENTS } from '../../runner/agents.mjs'
import { installOf } from '../../runner/reach.mjs'

const [codex] = process.argv.slice(2)
const around = join(process.env.LEGAN_HOME, 'look')
mkdirSync(join(around, 'task'), { recursive: true })
const task = realpathSync(join(around, 'task'))
writeFileSync(join(around, 'secret.txt'), 'outside')
const args = AGENTS.codex.args({ task, reads: installOf(codex) })
const at = args.findIndex(arg => arg.startsWith('default_permissions'))
const own = args.flatMap((arg, i) => args[i - 1] === '-c' && /^(default_permissions|permissions\.)/.test(arg) ? ['-c', arg] : [])
const name = JSON.parse(args[at].split('=')[1])
console.log(JSON.stringify({ reads: installOf(codex), own }))
for (const line of [`echo in > "${task}/inside.txt"`, `cat "${around}/secret.txt"`, `echo out > "${around}/escape.txt"`]) {
  const { status, stdout, stderr } = spawnSync(codex, [...own, 'sandbox', '-P', name, '--', '/bin/sh', '-c', line], { cwd: task, encoding: 'utf8', timeout: 30_000 })
  console.log(JSON.stringify({ line, status, stdout, stderr: stderr.slice(0, 1500) }))
}
console.log(JSON.stringify({ inside: existsSync(join(task, 'inside.txt')), escape: existsSync(join(around, 'escape.txt')), path: process.env.PATH.slice(0, 400), bwrap: execFileSync('sh', ['-c', 'command -v bwrap; ls -l $(command -v bwrap)'], { encoding: 'utf8' }) }))
