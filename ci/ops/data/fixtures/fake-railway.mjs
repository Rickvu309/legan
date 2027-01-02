import { appendFileSync, cpSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.env.FAKE_RAILWAY
const args = process.argv.slice(2)
appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify(args)}\n`)

function answer(name) {
  const file = join(dir, name)
  if (!existsSync(file)) {
    process.stderr.write(`fake railway has no ${name}\n`)
    process.exit(1)
  }
  process.stdout.write(readFileSync(file, 'utf8'))
  process.exit(existsSync(`${file}.code`) ? Number(readFileSync(`${file}.code`, 'utf8')) : 0)
}

if (args[0] === 'ssh') {
  const command = args[args.indexOf('--') + 1] ?? ''
  const encoded = /^echo (\S+) \| base64 -d \| sh(?: -s -- (.*))?$/.exec(command)
  if (!encoded) answer('ssh-unknown')
  const script = Buffer.from(encoded[1], 'base64').toString('utf8')
  if (encoded[2]) appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify(['script-args', encoded[2]])}\n`)
  const erase = /^cd \/app && node src\/erase\.ts (\w+)/.exec(script)
  if (erase) {
    appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify(['erase', script.trim().split('erase.ts ')[1]])}\n`)
    answer(`ssh-erase-${erase[1]}.txt`)
  }
  if (script.includes('RAILWAY_DEPLOYMENT_ID')) answer('ssh-deployment.txt')
  if (script.includes('legan_erase_rehearsal')) answer(`ssh-rehearsal-${encoded[2]}.txt`)
  if (script.includes('pg_restore') && script.includes('legan_restore_drill')) answer('ssh-drill.txt')
  if (script.includes('pg_dump')) answer('ssh-backup.txt')
  if (script.includes('files_files') && script.includes('default_transaction_read_only=on')) answer('ssh-rows.txt')
  answer('ssh-unknown')
}

const files = args.indexOf('files')
if (args[0] === 'volume' && files > 0) {
  if (args[files + 1] !== '--volume') {
    process.stderr.write("error: unexpected argument '--volume' found\n")
    process.exit(2)
  }
  const [volume, verb, remote, local] = args.slice(files + 2)
  if (verb !== 'download' || !local) process.exit(2)
  if (existsSync(local)) {
    process.stderr.write('local path exists\n')
    process.exit(1)
  }
  const source = join(dir, 'volumes', volume, remote)
  if (!existsSync(source)) {
    process.stderr.write('remote path not found\n')
    process.exit(1)
  }
  cpSync(source, local, { recursive: true })
  process.exit(0)
}

process.stderr.write(`fake railway does not know ${args.join(' ')}\n`)
process.exit(2)
