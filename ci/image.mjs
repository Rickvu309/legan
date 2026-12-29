import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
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
const MAX_OUTPUT_BYTES = 2 ** 26

export function buildEnv(base = process.env) {
  return base.DOCKER_BUILDKIT === undefined ? { ...base, DOCKER_BUILDKIT: '1' } : base
}

export function jsonLines(text) {
  return text.split('\n').flatMap(line => {
    try {
      return [JSON.parse(line)]
    } catch {
      return []
    }
  })
}

export function execDocker(args, { input, allowFail = false, env, signal } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], env, signal })
    const outChunks = []
    const errChunks = []
    let outBytes = 0
    let errBytes = 0
    let settled = false
    const finish = fn => value => {
      if (settled) return
      settled = true
      fn(value)
    }
    const ok = finish(resolvePromise)
    const fail = finish(rejectPromise)
    child.stdout.on('data', chunk => {
      outBytes += chunk.length
      if (outBytes <= MAX_OUTPUT_BYTES) outChunks.push(chunk)
    })
    child.stderr.on('data', chunk => {
      errBytes += chunk.length
      if (errBytes <= MAX_OUTPUT_BYTES) errChunks.push(chunk)
    })
    child.stdin.on('error', () => {})
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
    child.on('error', fail)
    child.on('close', (code, termSignal) => {
      if (signal?.aborted) {
        fail(signal.reason ?? new DOMException('Aborted', 'AbortError'))
        return
      }
      const out = Buffer.concat(outChunks).toString('utf8').trim()
      const err = Buffer.concat(errChunks).toString('utf8').trim()
      const status = code ?? (termSignal ? 128 : 1)
      if (status !== 0 && !allowFail) {
        fail(new Error(`docker ${args.join(' ')} exited ${code ?? termSignal}\n${err || out}`))
        return
      }
      ok({ code: status, out, err })
    })
  })
}

export async function until(what, seconds, probe, { signal, intervalMs = 500 } = {}) {
  const end = performance.now() + seconds * 1000
  let last
  while (performance.now() < end) {
    if (signal?.aborted) throw signal.reason ?? new DOMException(`${what} aborted`, 'AbortError')
    try {
      const value = await probe()
      if (value) return value
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error
      last = error
    }
    await sleep(intervalMs, undefined, { signal })
  }
  throw new Error(`${what} did not happen within ${seconds}s${last ? `: ${last.message}` : ''}`)
}

export async function runParallel(tasks) {
  const controller = new AbortController()
  let firstError = null
  const results = await Promise.allSettled(tasks.map(async task => {
    try {
      return await task(controller.signal)
    } catch (error) {
      if (!firstError) {
        firstError = error
        controller.abort()
      }
      throw error
    }
  }))
  if (firstError) throw firstError
  return results.map(result => result.value)
}

export async function runImageCheck() {
  const run = `legan-image-${process.pid}`
  const tag = `${run}:check`
  const app = `${run}-api`
  const pg = `${run}-pg`
  const version = process.env.LEGAN_VERSION || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const edgeSecret = randomBytes(32).toString('hex')
  const databaseUrl = `postgres://postgres:image-check@${pg}:5432/railway`
  const pgEnv = ['PGHOST=127.0.0.1', 'PGUSER=postgres', 'PGPASSWORD=image-check', 'PGDATABASE=railway', 'RAILWAY_VOLUME_MOUNT_PATH=/var/lib/postgresql/data']

  const steps = []
  async function step(name, body) {
    const start = performance.now()
    const detail = await body()
    const line = `pass  ${name.padEnd(22)}  ${((performance.now() - start) / 1000).toFixed(1)}s${detail ? `  ${detail}` : ''}`
    steps.push(line)
    console.log(line)
  }

  const pgScript = (file, args = [], env = [], signal) =>
    execDocker(['exec', '-i', ...[...pgEnv, ...env].flatMap(e => ['-e', e]), pg, 'sh', '-s', '--', ...args], {
      input: readFileSync(join(root, '.railway', file), 'utf8'),
      allowFail: true,
      signal,
    })
  const sql = async (query, signal) =>
    (await execDocker(['exec', ...pgEnv.flatMap(e => ['-e', e]), pg, 'psql', '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', query], { signal })).out

  async function main() {
    await runParallel([
      async signal => {
        await step('build', async () => {
          await execDocker(['build', '--quiet', '--build-arg', `LEGAN_VERSION=${version}`, '--tag', tag, join(root, 'server')], { env: buildEnv(), signal })
          return `version ${version}`
        })
        await step('image contents', async () => {
          const [config] = JSON.parse((await execDocker(['image', 'inspect', tag], { signal })).out)
          assert.equal(config.Config.User, 'node', 'the image runs as the node user by default')
          assert.deepEqual(config.Config.Cmd, ['node', 'src/main.ts'])
          const probe = (await execDocker(['run', '--rm', '--entrypoint', 'sh', tag, '-c', [
            'node --version', 'id -u',
            'test -e node_modules/embedded-postgres && echo has-embedded-postgres || echo no-embedded-postgres',
            'find src -name "*.test.ts" -o -name testing -o -name fixtures | wc -l',
            'command -v setpriv >/dev/null && echo has-setpriv',
            'echo "$FILES_DIR $LEGAN_VERSION"',
          ].join('; ')], { signal })).out.split('\n')
          assert.deepEqual(probe, ['v24.24.0', '1000', 'no-embedded-postgres', '0', 'has-setpriv', `/data/files ${version}`])
          return 'node v24.24.0, uid 1000, no dev dependencies, no tests'
        })
      },
      signal => step('postgres', async () => {
        await execDocker(['network', 'create', run], { signal })
        await execDocker(['run', '--detach', '--name', pg, '--network', run, '-e', 'POSTGRES_USER=postgres', '-e', 'POSTGRES_PASSWORD=image-check', '-e', 'POSTGRES_DB=railway', '-e', 'PGDATA=/var/lib/postgresql/data/pgdata', POSTGRES_IMAGE], { signal })
        await until('postgres ready', 90, async () => (await sql('select 1', signal)) === '1', { signal })
        return (await sql('show server_version', signal)).split(' ')[0]
      }),
    ])

    await step('pre-deploy migrate', async () => {
      const migrate = async user => {
        const r = await execDocker(['run', '--rm', '--network', run, '--user', user, '-e', `DATABASE_URL=${databaseUrl}`, '-e', 'SITE_ORIGIN=https://legan.app', tag, 'node', 'src/migrate.ts'], { allowFail: true })
        assert.equal(r.code, 0, `migrate as ${user} exited ${r.code}: ${r.err || r.out}`)
        const done = jsonLines(r.out).find(line => line.event === 'migrate.done')
        assert.ok(done, `migrate as ${user} logged no migrate.done: ${r.out}`)
        return done.applied
      }
      const first = await migrate('node')
      assert.ok(first.includes('platform/001_outbox.sql'), `first run applied ${first.join(', ')}`)
      assert.deepEqual(await migrate('0'), [], 'a second run, as root the way Railway runs it with RAILWAY_RUN_UID=0, applies nothing')
      assert.equal(await sql('select count(*) from platform_migrations'), String(first.length))
      return `${first.length} applied, then 0 on the second run`
    })

    let port
    await step('start on a root volume', async () => {
      await execDocker(['volume', 'create', `${run}-files`])
      await execDocker(['run', '--detach', '--name', app, '--network', run, '--user', '0',
        '--mount', `type=volume,src=${run}-files,dst=/data,volume-nocopy`, '--publish', '127.0.0.1::8787',
        '-e', `DATABASE_URL=${databaseUrl}`, '-e', 'SITE_ORIGIN=https://legan.app', '-e', `EDGE_SECRET=${edgeSecret}`, '-e', 'PORT=8787', tag])
      port = Number((await execDocker(['port', app, '8787/tcp'])).out.split('\n')[0].split(':').at(-1))
      const health = await until('GET /api/health 200', 60, async () => {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`)
        return res.status === 200 && (await res.json())
      })
      assert.deepEqual(health, { ok: true, version, db: 'ok' })
      const logs = jsonLines((await execDocker(['logs', app])).out)
      assert.deepEqual(logs.find(line => line.event === 'server.migrated')?.applied, [], 'start finds every migration already applied')
      assert.equal(logs.find(line => line.event === 'server.listening')?.host, '0.0.0.0')
      return `health 200, version ${version.slice(0, 12)}, listening on 0.0.0.0`
    })

    await runParallel([
      signal => step('volume and user', async () => {
        const facts = (await execDocker(['exec', app, 'sh', '-c', 'stat -c %U /data; stat -c %U:%G /data/files; awk \'/^Uid:/ {print $2}\' /proc/1/status; tr "\\0" " " < /proc/1/cmdline'], { signal })).out.split('\n')
        assert.deepEqual(facts.map(f => f.trim()), ['root', 'node:node', '1000', 'node src/main.ts'])
        assert.equal((await execDocker(['exec', '--user', 'node', app, 'sh', '-c', 'echo kept > /data/files/probe && cat /data/files/probe'], { signal })).out, 'kept')
        return 'PID 1 is node src/main.ts as uid 1000, /data/files writable'
      }),
      signal => step('deck engine', async () => {
        const made = await execDocker(['exec', '-i', '--user', 'node', app, 'node', '--input-type=module', '-'], { input: readFileSync(join(import.meta.dirname, 'image-deck.mjs'), 'utf8'), signal })
        const { closed, ...result } = JSON.parse(made.out.split('\n').at(-1))
        assert.deepEqual(result, { picture: true, missed: null, title: 'Doanh thu tăng đều', chart: [158.5, 176.4], pptx: 'PK\u0003\u0004', pdf: '%PDF' })
        assert.equal(closed?.reason, 'closed')
        return `a slide with a chart, seen, as PowerPoint and PDF, ${closed.peakMb} MB at most`
      }),
      signal => step('documents converter', async () => {
        const made = await execDocker(['exec', '-i', '--user', 'node', app, 'node', '--input-type=module', '-'], { input: readFileSync(join(import.meta.dirname, 'image-convert.mjs'), 'utf8'), allowFail: true, signal })
        const expected = { blocks: 3, word: 'PK\u0003\u0004', powerpoint: 'PK\u0003\u0004', pdf: '%PDF', isLimited: true, isBuilt: true }
        if (made.code !== 0 || !isDeepStrictEqual(jsonLines(made.out).at(-1), expected)) throw new Error('the files were not made under the limit')
        return 'a Word file, a PowerPoint file and a PDF made under the limit'
      }),
      signal => step('file reader', async () => {
        const made = await execDocker(['exec', '-i', '--user', 'node', app, 'node', '--input-type=module', '-'], { input: readFileSync(join(import.meta.dirname, 'image-read.mjs'), 'utf8'), allowFail: true, signal })
        const expected = { status: 'ok', lines: [{ text: 'Rent goes up in May', page: 1 }], isLimited: true }
        if (made.code !== 0 || !isDeepStrictEqual(jsonLines(made.out).at(-1), expected)) throw new Error('the file was not read under the limit')
        return 'a PDF file read under the limit'
      }),
      () => step('smoke through the Worker', async () => {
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
      }),
    ])

    await step('SIGTERM', async () => {
      const start = performance.now()
      await execDocker(['stop', '--time', String(DRAIN_SECONDS), app])
      const seconds = (performance.now() - start) / 1000
      const state = JSON.parse((await execDocker(['inspect', '--format', '{{json .State}}', app])).out)
      assert.equal(state.ExitCode, 0, `exit code ${state.ExitCode}`)
      assert.ok(seconds < DRAIN_SECONDS - 2, `took ${seconds.toFixed(1)}s, close to the ${DRAIN_SECONDS}s drain, so SIGTERM may not have reached node`)
      const events = jsonLines((await execDocker(['logs', app])).out).map(line => line.event)
      assert.ok(events.includes('server.stopped'), 'logged server.stopped')
      assert.ok(!events.includes('server.drain_timeout'), 'no drain timeout')
      return `exit 0 in ${seconds.toFixed(1)}s`
    })

    const clock = () => `CLOCK=${Math.floor(Date.now() / 1000)}`
    await step('pg backup and drill', async () => {
      const backup = await pgScript('pg-backup.sh', [], ['KEEP_DAYS=1', clock()])
      assert.equal(backup.code, 0, backup.err)
      const [, path, sha] = backup.out.match(/^backup (\/legan-backups\/legan-\d{8}T\d{6}Z\.dump) sha256 ([0-9a-f]{64}) bytes \d+$/m) ?? []
      assert.ok(path, `backup printed ${backup.out}`)
      const drill = await pgScript('pg-restore-drill.sh')
      assert.equal(drill.code, 0, drill.err || drill.out)
      assert.match(drill.out, new RegExp(`^drill file \\S+${path.split('/').at(-1)} sha256 ${sha}$`, 'm'))
      assert.match(drill.out, /^platform_migrations (\d+) \1$/m)
      assert.match(drill.out, /^drill ok: /m)
      assert.equal(await sql("select count(*) from pg_database where datname = 'legan_restore_drill'"), '0', 'the drill database is dropped')
      for (let i = 0; i < 3; i++) {
        await sleep(1000)
        assert.equal((await pgScript('pg-backup.sh', [], ['KEEP=2', 'KEEP_DAYS=1', clock()])).code, 0)
      }
      const kept = (await execDocker(['exec', pg, 'sh', '-c', 'ls /var/lib/postgresql/data/legan-backups'])).out.split('\n')
      assert.equal(kept.length, 2, `KEEP=2 kept ${kept.join(', ')}`)
      return `${path} restored into a scratch database`
    })

    await step('pg restore', async () => {
      const before = await sql('select count(*) from platform_migrations')
      const name = (await execDocker(['exec', pg, 'sh', '-c', 'ls -1t /var/lib/postgresql/data/legan-backups | head -n 1'])).out
      await sql("delete from platform_migrations where module = 'platform'")
      assert.notEqual(await sql('select count(*) from platform_migrations'), before)
      const refused = await pgScript('pg-restore.sh', [name])
      assert.equal(refused.code, 2, 'a restore without the database name is refused')
      const restored = await pgScript('pg-restore.sh', [name, 'railway'])
      assert.equal(restored.code, 0, restored.err || restored.out)
      assert.equal(await sql('select count(*) from platform_migrations'), before)
      return `${name} put back ${before} migration rows`
    })

    await step('erase', async () => {
      const [gone, stays] = ['acct_01KD0000000000000000000001', 'acct_01KD0000000000000000000002']
      const volume = ['--volume', `${run}-files:/data`]
      const erase = async (args, signal) => {
        const r = await execDocker(['run', '--rm', '--network', run, '--user', '0', ...volume, '-e', `DATABASE_URL=${databaseUrl}`, '-e', 'SITE_ORIGIN=https://legan.app', tag, 'node', 'src/erase.ts', ...args], { allowFail: true, signal })
        const line = r.out.split('\n').findLast(one => one.startsWith('erase {'))
        assert.ok(line, `erase ${args[0]} said ${r.err || r.out}`)
        return JSON.parse(line.slice('erase '.length))
      }
      const people = async () => (await sql('select id from identity_accounts order by id')).split('\n').filter(id => [gone, stays].includes(id))
      const hash = createHash('sha256').update('gone@example.com').digest('hex')
      await sql(`insert into identity_accounts (id, email, created_at) values ('${gone}', 'gone@example.com', now()), ('${stays}', 'stays@example.com', now())`)
      await sleep(1000)
      assert.equal((await pgScript('pg-backup.sh', [], ['KEEP_DAYS=1', clock()])).code, 0)
      const inBackups = async script => (await execDocker(['exec', ...pgEnv.flatMap(e => ['-e', e]), pg, 'sh', '-euc', `cd "$RAILWAY_VOLUME_MOUNT_PATH/legan-backups"; ${script}`])).out.trim()
      const newest = await inBackups("ls -1 | grep '^legan-[0-9TZ]*\\.dump$' | sort | tail -n 1")
      await inBackups(`head -c -100 ${newest} > legan-20991231T000000Z.dump`)
      const cut = await pgScript('pg-erase-rehearsal.sh', ['open'])
      assert.notEqual(cut.code, 0, 'a dump that misses its end does not open a rehearsal')
      assert.doesNotMatch(cut.out, /rehearsal open/)
      await inBackups('mv legan-20991231T000000Z.dump legan-20991231T000000Z.dump.partial')
      const open = await pgScript('pg-erase-rehearsal.sh', ['open'])
      assert.equal(open.code, 0, `after a rehearsal that was cut off: ${open.err || open.out}`)
      assert.match(open.out, new RegExp(`^rehearsal open ${newest}$`, 'm'), 'a dump still being written is not the newest one')
      await inBackups('rm legan-20991231T000000Z.dump.partial')
      const [rehearsed, counted, confirmed] = await runParallel([
        signal => erase(['rehearse', gone], signal),
        signal => erase(['count', gone], signal),
        signal => erase(['confirm', gone, 'f'.repeat(64)], signal),
      ])
      assert.deepEqual(rehearsed, { outcome: 'erased', rows: { identity_accounts: 1 }, rawMails: 0 })
      assert.equal(counted.outcome, 'counted')
      assert.equal(confirmed.outcome, 'wrong_address')
      assert.equal((await pgScript('pg-erase-rehearsal.sh', ['close'])).code, 0)
      assert.equal(await sql("select count(*) from pg_database where datname = 'legan_erase_rehearsal'"), '0')
      assert.deepEqual(await people(), [gone, stays], 'the rehearsal left the live database alone')
      assert.equal((await erase(['erase', gone, hash])).outcome, 'erased')
      assert.deepEqual(await people(), [stays])
      assert.deepEqual(await erase(['again', gone]), { outcome: 'erased', rows: {}, rawMails: 0 })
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
      const logs = await execDocker(['logs', '--tail', '40', name], { allowFail: true })
      if (logs.code === 0) console.log(`--- ${name} logs\n${[logs.out, logs.err].filter(Boolean).join('\n')}`)
    }
  } finally {
    await execDocker(['rm', '--force', '--volumes', app, pg], { allowFail: true })
    await Promise.all([
      execDocker(['network', 'rm', run], { allowFail: true }),
      execDocker(['volume', 'rm', `${run}-files`], { allowFail: true }),
      execDocker(['image', 'rm', tag], { allowFail: true }),
    ])
  }
  console.log(failed ? 'The image check failed.' : `The image check passed: ${steps.length} steps.`)
  return !failed
}

if (import.meta.main) {
  const ok = await runImageCheck()
  process.exit(ok ? 0 : 1)
}
