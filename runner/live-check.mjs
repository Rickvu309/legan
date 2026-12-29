import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { fakeBackend } from './test/fake-backend.mjs'

export const variablesOf = (home, env = process.env) => ({
  ...Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:GROK|XAI)/i.test(name))),
  LEGAN_HOME: home, LEGAN_CODEX: join(home, 'no-codex'), LEGAN_GROK: join(home, 'no-grok'),
})

async function main() {
  const { values } = parseArgs({ options: { model: { type: 'string', default: 'haiku' } } })
  const CLI = new URL('./cli.mjs', import.meta.url).pathname
  const home = mkdtempSync(join(tmpdir(), 'legan-live-check-'))
  const env = variablesOf(home)
  const backend = await fakeBackend()

  function cli(args, show) {
    const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const input of [child.stdout, child.stderr]) createInterface({ input }).on('line', line => show && console.log(`  runner | ${line}`))
    return { child, exited: new Promise(ok => child.on('close', ok)) }
  }

  let runner
  try {
    console.log(`Fake backend on ${backend.url}, LEGAN_HOME ${home}`)
    const paired = cli(['pair', backend.pairingCode(), '--server', backend.url, '--name', 'live-check'], true)
    if (await paired.exited !== 0) throw new Error('pair failed')
    runner = cli(['start'], true)
    const run = backend.queueRun({
      agent: 'claude', model: values.model, folder: 'live-check',
      prompt: 'Create a file named hello.md with exactly two lines: "Hello from Legan" and "The runner works". Then reply with one short sentence.',
    })
    await backend.settled(run.id, 300000)
    console.log(`\nRun ${run.id} ended as ${run.status}. Events the backend recorded:`)
    for (const event of backend.events(run.id)) console.log('  ' + JSON.stringify(event))
    for (const { path, fileId } of run.uploads) {
      console.log(`\nUploaded ${path} as ${fileId}:`)
      console.log(backend.files.get(fileId).bytes.toString('utf8').replace(/^/gm, '  | '))
    }
    const done = backend.events(run.id).at(-1)
    const ok = done.type === 'done' && done.files?.length === run.uploads.length && run.uploads.some(u => u.path === 'hello.md')
    console.log(ok ? '\nLive check passed.' : '\nLive check FAILED.')
    process.exitCode = ok ? 0 : 1
  } finally {
    runner?.child.kill('SIGTERM')
    await runner?.exited
    await backend.close()
    rmSync(home, { recursive: true, force: true })
  }
}

if (import.meta.main) await main()
