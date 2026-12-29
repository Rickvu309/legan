import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import { filesOf } from './parts.mjs'

const serverDir = join(import.meta.dirname, '..')
const userArgs = process.argv.slice(2)
const reporters = ['spec', join(import.meta.dirname, 'ran.mjs')].flatMap(name => [`--test-reporter=${name}`, '--test-reporter-destination=stdout'])
const inPart = userArgs[0] === '--shard'
const testArgs = ['--test', ...(process.env.TRY_AT_ONCE ? ['--test-concurrency=' + process.env.TRY_AT_ONCE] : []), ...(process.env.TRY_PROF ? ['--cpu-prof', '--cpu-prof-dir=' + process.env.TRY_PROF] : []), ...reporters, ...(inPart ? filesOf(...userArgs.slice(1)) : userArgs.length > 0 ? userArgs : ['src/**/*.test.ts'])]
const heavySlotScript = join(import.meta.dirname, '../../app/scripts/heavy-slot.mjs')
const postgresWatcher = join(import.meta.dirname, '../src/platform/testing/postgres-watcher.ts')

function needsConverter(args) {
  if (inPart || !args.length) return true
  const paths = args.filter(arg => !arg.startsWith('-'))
  if (!paths.length) return true
  return paths.some(arg => {
    if (/(?:^|\/)documents\//.test(arg)) return true
    const full = join(serverDir, arg)
    if (!existsSync(full)) return true
    const src = readFileSync(full, 'utf8')
    return /\/documents\b|convert-process|\b(?:convert|exportFile|writeReport|readReport|pdf|docx|pptx)\b/i.test(src)
  })
}

function runNode(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit', env })
    const forward = signal => {
      child.kill(signal)
    }
    process.on('SIGINT', forward)
    process.on('SIGTERM', forward)
    child.on('error', error => {
      process.off('SIGINT', forward)
      process.off('SIGTERM', forward)
      reject(error)
    })
    child.on('exit', (code, signal) => {
      process.off('SIGINT', forward)
      process.off('SIGTERM', forward)
      resolve(code ?? (signal ? 1 : 0))
    })
  })
}

if ((inPart || !userArgs.length) && !process.env.CI && !process.env.LEGAN_HEAVY_HELD) {
  process.exitCode = await runNode([heavySlotScript, 'bun run --cwd server test', '--', process.execPath, import.meta.filename, ...userArgs], process.env)
} else {
  if (needsConverter(userArgs)) {
    execFileSync('bun', ['run', '--silent', 'build:converter'], { cwd: serverDir, stdio: ['ignore', 'ignore', 'inherit'] })
    process.env.LEGAN_BUILT_CONVERTER = '1'
  }
  if (process.env.LEGAN_TEST_PG_URL?.trim() || process.env.LEGAN_TEST_PG_HOST?.trim()) {
    process.exitCode = await runNode(testArgs, process.env)
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'legan-pg-'))
    const watcher = spawn('sh', ['-c', '"$@" &', 'sh', process.execPath, postgresWatcher, dir], {
      cwd: '/',
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
    })
    const postgres = new EmbeddedPostgres({
      databaseDir: dir,
      port: 5432,
      user: 'legan',
      password: 'legan',
      persistent: false,
      postgresFlags: [
        '-c', 'listen_addresses=',
        '-c', `unix_socket_directories=${dir}`,
        '-c', 'fsync=off',
        '-c', 'synchronous_commit=off',
        '-c', 'full_page_writes=off',
        '-c', 'autovacuum=off',
        '-c', 'checkpoint_timeout=1h',
        '-c', 'max_wal_size=2GB',
        '-c', 'max_connections=400',
        ...(process.env.TRY_PG ?? '').split(' ').filter(Boolean).flatMap(x => ['-c', x]),
      ],
      onLog: () => {},
    })
    let started = false
    try {
      await postgres.initialise()
      await postgres.start()
      started = true
      process.exitCode = await runNode(testArgs, {
        ...process.env,
        LEGAN_TEST_PG_HOST: dir,
        LEGAN_TEST_PG_SUITE: dir,
        LEGAN_TEST_PG_PORT: '5432',
        LEGAN_TEST_PG_USER: 'legan',
        LEGAN_TEST_PG_PASSWORD: 'legan',
      })
    } finally {
      if (started) await postgres.stop().catch(() => {})
      rmSync(dir, { recursive: true, force: true })
      watcher.stdio[3].destroy()
    }
  }
}
