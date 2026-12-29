import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { startSite } from './local-site.mjs'
import { smoke } from './smoke.mjs'

const root = resolve(import.meta.dirname, '..')
const POSTGRES_IMAGE = 'ghcr.io/railwayapp-templates/postgres-ssl:18@sha256:902cb64b3f2837c2f00454a5d47de1c89d98831b05e09e3661885821d5ec87c2'
const DRAIN_SECONDS = 30
const run = `legan-image-${process.pid}`
const tag = `${run}:check`
const app = `${run}-api`
const pg = `${run}-pg`
const version = process.env.LEGAN_VERSION || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const edgeSecret = randomBytes(32).toString('hex')
const databaseUrl = `postgres://postgres:image-check@${pg}:5432/railway`
const pgEnv = ['PGHOST=127.0.0.1', 'PGUSER=postgres', 'PGPASSWORD=image-check', 'PGDATABASE=railway', 'RAILWAY_VOLUME_MOUNT_PATH=/var/lib/postgresql/data']

function docker(args, { input, allowFail = false } = {}) {
  const r = spawnSync('docker', args, { encoding: 'utf8', input, maxBuffer: 2 ** 26 })
  if (r.status !== 0 && !allowFail) throw new Error(`docker ${args.join(' ')} exited ${r.status}\n${(r.stderr || r.stdout).trim()}`)
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
}

function dockerBuild() {
  const args = ['build', '--quiet', '--build-arg', `LEGAN_VERSION=${version}`, '--tag', tag, join(root, 'server')]
  const start = performance.now()
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    child.on('error', reject)
    child.on('close', code => {
      const seconds = (performance.now() - start) / 1000
      if (code !== 0) reject(new Error(`docker ${args.join(' ')} exited ${code}\n${(err || out).trim()}`))
      else resolve(seconds)
    })
  })
}

const jsonLines = text => text.split('\n').flatMap(line => {
  try {
    return [JSON.parse(line)]
  } catch {
    return []
  }
})

const steps = []
async function step(name, body) {
  const start = performance.now()
  const detail = await body()
  const line = `pass  ${name.padEnd(22)}  ${((performance.now() - start) / 1000).toFixed(1)}s${detail ? `  ${detail}` : ''}`
  steps.push(line)
  console.log(line)
}

async function until(what, seconds, probe) {
  const end = Date.now() + seconds * 1000
  let last
  while (Date.now() < end) {
    try {
      const value = await probe()
      if (value) return value
    } catch (error) {
      last = error
    }
    await sleep(500)
  }
  throw new Error(`${what} did not happen within ${seconds}s${last ? `: ${last.message}` : ''}`)
}

const pgScript = (file, args = [], env = []) =>
  docker(['exec', '-i', ...[...pgEnv, ...env].flatMap(e => ['-e', e]), pg, 'sh', '-s', '--', ...args], { input: readFileSync(join(root, '.railway', file), 'utf8'), allowFail: true })
const sql = query => docker(['exec', ...pgEnv.flatMap(e => ['-e', e]), pg, 'psql', '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', query]).out

async function main() {
  const building = dockerBuild()
  try {
    await step('postgres', async () => {
      docker(['network', 'create', run])
      docker(['run', '--detach', '--name', pg, '--network', run, '-e', 'POSTGRES_USER=postgres', '-e', 'POSTGRES_PASSWORD=image-check', '-e', 'POSTGRES_DB=railway', '-e', 'PGDATA=/var/lib/postgresql/data/pgdata', POSTGRES_IMAGE])
      await until('postgres ready', 90, () => sql('select 1') === '1')
      return sql('show server_version').split(' ')[0]
    })
  } catch (error) {
    await building.catch(() => {})
    throw error
  }
  const buildSeconds = await building
  const buildLine = `pass  ${'build'.padEnd(22)}  ${buildSeconds.toFixed(1)}s  version ${version}`
  steps.push(buildLine)
  console.log(buildLine)

  await step('image contents', () => {
    const [config] = JSON.parse(docker(['image', 'inspect', tag]).out)
    assert.equal(config.Config.User, 'node', 'the image runs as the node user by default')
    assert.deepEqual(config.Config.Cmd, ['node', 'src/main.ts'])
    const probe = docker(['run', '--rm', '--entrypoint', 'sh', tag, '-c', [
      'node --version', 'id -u',
      'test -e node_modules/embedded-postgres && echo has-embedded-postgres || echo no-embedded-postgres',
      'find src -name "*.test.ts" -o -name testing -o -name fixtures | wc -l',
      'command -v setpriv >/dev/null && echo has-setpriv',
      'echo "$FILES_DIR $LEGAN_VERSION"',
    ].join('; ')]).out.split('\n')
    assert.deepEqual(probe, ['v24.24.0', '1000', 'no-embedded-postgres', '0', 'has-setpriv', `/data/files ${version}`])
    return 'node v24.24.0, uid 1000, no dev dependencies, no tests'
  })

  await step('pre-deploy migrate', () => {
    const migrate = user => {
      const r = docker(['run', '--rm', '--network', run, '--user', user, '-e', `DATABASE_URL=${databaseUrl}`, '-e', 'SITE_ORIGIN=https://legan.app', tag, 'node', 'src/migrate.ts'], { allowFail: true })
      assert.equal(r.code, 0, `migrate as ${user} exited ${r.code}: ${r.err || r.out}`)
      const done = jsonLines(r.out).find(line => line.event === 'migrate.done')
      assert.ok(done, `migrate as ${user} logged no migrate.done: ${r.out}`)
      return done.applied
    }
    const first = migrate('node')
    assert.ok(first.includes('platform/001_outbox.sql'), `first run applied ${first.join(', ')}`)
    assert.deepEqual(migrate('0'), [], 'a second run, as root the way Railway runs it with RAILWAY_RUN_UID=0, applies nothing')
    assert.equal(sql('select count(*) from platform_migrations'), String(first.length))
    return `${first.length} applied, then 0 on the second run`
  })

  let port
  await step('start on a root volume', async () => {
    docker(['volume', 'create', `${run}-files`])
    docker(['run', '--detach', '--name', app, '--network', run, '--user', '0',
      '--mount', `type=volume,src=${run}-files,dst=/data,volume-nocopy`, '--publish', '127.0.0.1::8787',
      '-e', `DATABASE_URL=${databaseUrl}`, '-e', 'SITE_ORIGIN=https://legan.app', '-e', `EDGE_SECRET=${edgeSecret}`, '-e', 'PORT=8787', tag])
    port = Number(docker(['port', app, '8787/tcp']).out.split('\n')[0].split(':').at(-1))
    const health = await until('GET /api/health 200', 60, async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`)
      return res.status === 200 && (await res.json())
    })
    assert.deepEqual(health, { ok: true, version, db: 'ok' })
    const logs = jsonLines(docker(['logs', app]).out)
    assert.deepEqual(logs.find(line => line.event === 'server.migrated')?.applied, [], 'start finds every migration already applied')
    assert.equal(logs.find(line => line.event === 'server.listening')?.host, '0.0.0.0')
    return `health 200, version ${version.slice(0, 12)}, listening on 0.0.0.0`
  })

  await step('volume and user', () => {
    const facts = docker(['exec', app, 'sh', '-c', 'stat -c %U /data; stat -c %U:%G /data/files; awk \'/^Uid:/ {print $2}\' /proc/1/status; tr "\\0" " " < /proc/1/cmdline']).out.split('\n')
    assert.deepEqual(facts.map(f => f.trim()), ['root', 'node:node', '1000', 'node src/main.ts'])
    assert.equal(docker(['exec', '--user', 'node', app, 'sh', '-c', 'echo kept > /data/files/probe && cat /data/files/probe']).out, 'kept')
    return 'PID 1 is node src/main.ts as uid 1000, /data/files writable'
  })

  await step('deck engine', () => {
    const made = docker(['exec', '-i', '--user', 'node', app, 'node', '--input-type=module', '-'], { input: readFileSync(join(import.meta.dirname, 'image-deck.mjs'), 'utf8') })
    const { closed, ...result } = JSON.parse(made.out.split('\n').at(-1))
    assert.deepEqual(result, { picture: true, missed: null, title: 'Doanh thu tăng đều', chart: [158.5, 176.4], pptx: 'PK\u0003\u0004', pdf: '%PDF' })
    assert.equal(closed?.reason, 'closed')
    return `a slide with a chart, seen, as PowerPoint and PDF, ${closed.peakMb} MB at most`
  })

  await step('documents converter', () => {
    const made = docker(['exec', '-i', '--user', 'node', app, 'node', '--input-type=module', '-'], { input: readFileSync(join(import.meta.dirname, 'image-convert.mjs'), 'utf8'), allowFail: true })
    const expected = { blocks: 3, word: 'PK\u0003\u0004', powerpoint: 'PK\u0003\u0004', pdf: '%PDF', isLimited: true, isBuilt: true }
    if (made.code !== 0 || !isDeepStrictEqual(jsonLines(made.out).at(-1), expected)) throw new Error('the files were not made under the limit')
    return 'a Word file, a PowerPoint file and a PDF made under the limit'
  })

  await step('file reader', () => {
    const made = docker(['exec', '-i', '--user', 'node', app, 'node', '--input-type=module', '-'], { input: readFileSync(join(import.meta.dirname, 'image-read.mjs'), 'utf8'), allowFail: true })
    const expected = { status: 'ok', lines: [{ text: 'Rent goes up in May', page: 1 }], isLimited: true }
    if (made.code !== 0 || !isDeepStrictEqual(jsonLines(made.out).at(-1), expected)) throw new Error('the file was not read under the limit')
    return 'a PDF file read under the limit'
  })

  await step('smoke through the Worker', async () => {
    const backend = `http://127.0.0.1:${port}`
    const site = await startSite({ backendOrigin: backend, edgeSecret })
    try {
      const results = await smoke({ site: site.origin, origin: 'https://legan.app', backend, version })
      const failed = results.filter(r => !r.ok)
      assert.deepEqual(failed, [], failed.map(r => `${r.name}: ${r.detail}`).join('; '))
      return `${results.length} checks`
    } finally {
      await site.close()
    }
  })

  await step('SIGTERM', () => {
    const start = performance.now()
    docker(['stop', '--time', String(DRAIN_SECONDS), app])
    const seconds = (performance.now() - start) / 1000
    const state = JSON.parse(docker(['inspect', '--format', '{{json .State}}', app]).out)
    assert.equal(state.ExitCode, 0, `exit code ${state.ExitCode}`)
    assert.ok(seconds < DRAIN_SECONDS - 2, `took ${seconds.toFixed(1)}s, close to the ${DRAIN_SECONDS}s drain, so SIGTERM may not have reached node`)
    const events = jsonLines(docker(['logs', app]).out).map(line => line.event)
    assert.ok(events.includes('server.stopped'), 'logged server.stopped')
    assert.ok(!events.includes('server.drain_timeout'), 'no drain timeout')
    return `exit 0 in ${seconds.toFixed(1)}s`
  })

  const clock = () => `CLOCK=${Math.floor(Date.now() / 1000)}`
  await step('pg backup and drill', () => {
    const backup = pgScript('pg-backup.sh', [], ['KEEP_DAYS=1', clock()])
    assert.equal(backup.code, 0, backup.err)
    const [, path, sha] = backup.out.match(/^backup (\/legan-backups\/legan-\d{8}T\d{6}Z\.dump) sha256 ([0-9a-f]{64}) bytes \d+$/m) ?? []
    assert.ok(path, `backup printed ${backup.out}`)
    const drill = pgScript('pg-restore-drill.sh')
    assert.equal(drill.code, 0, drill.err || drill.out)
    assert.match(drill.out, new RegExp(`^drill file \\S+${path.split('/').at(-1)} sha256 ${sha}$`, 'm'))
    assert.match(drill.out, /^platform_migrations (\d+) \1$/m)
    assert.match(drill.out, /^drill ok: /m)
    assert.equal(sql("select count(*) from pg_database where datname = 'legan_restore_drill'"), '0', 'the drill database is dropped')
    for (let i = 0; i < 3; i++) {
      execFileSync('sleep', ['1'])
      assert.equal(pgScript('pg-backup.sh', [], ['KEEP=2', 'KEEP_DAYS=1', clock()]).code, 0)
    }
    const kept = docker(['exec', pg, 'sh', '-c', 'ls /var/lib/postgresql/data/legan-backups']).out.split('\n')
    assert.equal(kept.length, 2, `KEEP=2 kept ${kept.join(', ')}`)
    return `${path} restored into a scratch database`
  })

  await step('pg restore', () => {
    const before = sql('select count(*) from platform_migrations')
    const name = docker(['exec', pg, 'sh', '-c', 'ls -1t /var/lib/postgresql/data/legan-backups | head -n 1']).out
    sql("delete from platform_migrations where module = 'platform'")
    assert.notEqual(sql('select count(*) from platform_migrations'), before)
    const refused = pgScript('pg-restore.sh', [name])
    assert.equal(refused.code, 2, 'a restore without the database name is refused')
    const restored = pgScript('pg-restore.sh', [name, 'railway'])
    assert.equal(restored.code, 0, restored.err || restored.out)
    assert.equal(sql('select count(*) from platform_migrations'), before)
    return `${name} put back ${before} migration rows`
  })

  await step('erase', () => {
    const [gone, stays] = ['acct_01KD0000000000000000000001', 'acct_01KD0000000000000000000002']
    const volume = ['--volume', `${run}-files:/data`]
    const erase = (...args) => {
      const r = docker(['run', '--rm', '--network', run, '--user', '0', ...volume, '-e', `DATABASE_URL=${databaseUrl}`, '-e', 'SITE_ORIGIN=https://legan.app', tag, 'node', 'src/erase.ts', ...args], { allowFail: true })
      const line = r.out.split('\n').findLast(one => one.startsWith('erase {'))
      assert.ok(line, `erase ${args[0]} said ${r.err || r.out}`)
      return JSON.parse(line.slice('erase '.length))
    }
    const people = () => sql('select id from identity_accounts order by id').split('\n').filter(id => [gone, stays].includes(id))
    const hash = createHash('sha256').update('gone@example.com').digest('hex')
    sql(`insert into identity_accounts (id, email, created_at) values ('${gone}', 'gone@example.com', now()), ('${stays}', 'stays@example.com', now())`)
    execFileSync('sleep', ['1'])
    assert.equal(pgScript('pg-backup.sh', [], ['KEEP_DAYS=1', clock()]).code, 0)
    const inBackups = script => docker(['exec', ...pgEnv.flatMap(e => ['-e', e]), pg, 'sh', '-euc', `cd "$RAILWAY_VOLUME_MOUNT_PATH/legan-backups"; ${script}`]).out.trim()
    const newest = inBackups("ls -1 | grep '^legan-[0-9TZ]*\\.dump$' | sort | tail -n 1")
    inBackups(`head -c -100 ${newest} > legan-20991231T000000Z.dump`)
    const cut = pgScript('pg-erase-rehearsal.sh', ['open'])
    assert.notEqual(cut.code, 0, 'a dump that misses its end does not open a rehearsal')
    assert.doesNotMatch(cut.out, /rehearsal open/)
    inBackups('mv legan-20991231T000000Z.dump legan-20991231T000000Z.dump.partial')
    const open = pgScript('pg-erase-rehearsal.sh', ['open'])
    assert.equal(open.code, 0, `after a rehearsal that was cut off: ${open.err || open.out}`)
    assert.match(open.out, new RegExp(`^rehearsal open ${newest}$`, 'm'), 'a dump still being written is not the newest one')
    inBackups('rm legan-20991231T000000Z.dump.partial')
    assert.deepEqual(erase('rehearse', gone), { outcome: 'erased', rows: { identity_accounts: 1 }, rawMails: 0 })
    assert.equal(pgScript('pg-erase-rehearsal.sh', ['close']).code, 0)
    assert.equal(sql("select count(*) from pg_database where datname = 'legan_erase_rehearsal'"), '0')
    assert.deepEqual(people(), [gone, stays], 'the rehearsal left the live database alone')
    assert.equal(erase('count', gone).outcome, 'counted')
    assert.equal(erase('confirm', gone, 'f'.repeat(64)).outcome, 'wrong_address')
    assert.equal(erase('erase', gone, hash).outcome, 'erased')
    assert.deepEqual(people(), [stays])
    assert.deepEqual(erase('again', gone), { outcome: 'erased', rows: {}, rawMails: 0 })
    return 'one account of two, rehearsed first, and never on half a dump'
  })
}

let failed = false
try {
  await main()
} catch (error) {
  failed = true
  console.log(`fail  ${error.message}`)
  for (const name of [app, pg]) {
    const logs = docker(['logs', '--tail', '40', name], { allowFail: true })
    if (logs.code === 0) console.log(`--- ${name} logs\n${[logs.out, logs.err].filter(Boolean).join('\n')}`)
  }
} finally {
  docker(['rm', '--force', '--volumes', app, pg], { allowFail: true })
  docker(['network', 'rm', run], { allowFail: true })
  docker(['volume', 'rm', `${run}-files`], { allowFail: true })
  docker(['image', 'rm', tag], { allowFail: true })
}
console.log(failed ? 'The image check failed.' : `The image check passed: ${steps.length} steps.`)
process.exit(failed ? 1 : 0)
