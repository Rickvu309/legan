import { createServer, request } from 'node:http'
import { join } from 'node:path'

const MODEL = process.env.OWN_MODEL
const BEHIND = new URL(process.env.OWN_BEHIND)
const KEY = `made-up-${'codex-'.repeat(4)}key`
const WRONG = `made-up-${'wrong-'.repeat(4)}key`
const REFUSED = 'The AI address refused its key. Check the key on that computer, then try again.'
const MINUTES = 60_000

const seen = { answered: 0, failed: 0, refused: 0, withoutKey: 0, elsewhere: 0, outside: 0, input: 0, output: 0, longest: 0 }
let working = false
const other = () => { seen[working ? 'elsewhere' : 'outside']++ }
const door = createServer((req, res) => {
  const given = req.headers.authorization ?? null
  if (given === null) { seen.withoutKey++; return res.writeHead(200).end() }
  if (given !== `Bearer ${KEY}`) {
    seen.refused++
    return res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"That key is not known here.","type":"invalid_request_error","code":"invalid_api_key"}}')
  }
  const began = Date.now()
  const on = request({ hostname: BEHIND.hostname, port: BEHIND.port, method: req.method, path: req.url, headers: { ...req.headers, host: BEHIND.host } }, answer => {
    seen[answer.statusCode === 200 ? 'answered' : 'failed']++
    res.writeHead(answer.statusCode, answer.headers)
    let text = ''
    answer.on('data', part => { text = (text + part).slice(-400_000); res.write(part) })
    answer.on('end', () => {
      seen.longest = Math.max(seen.longest, Math.round((Date.now() - began) / 1000))
      const line = text.split('\n').findLast(one => one.startsWith('data:') && one.includes('"response.completed"'))
      try {
        const { usage } = JSON.parse(line.slice(5)).response
        seen.input += usage.input_tokens
        seen.output += usage.output_tokens
      } catch {}
      res.end()
    })
  })
  on.on('error', () => { seen.failed++; res.destroy() })
  req.pipe(on)
  res.on('close', () => on.destroy())
})
const elsewhere = createServer((_, res) => { other(); res.writeHead(502).end() })
elsewhere.on('connect', (_, socket) => { other(); socket.on('error', () => {}); socket.end('HTTP/1.1 502 no\r\n\r\n') })
const opened = server => new Promise(ok => server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}`)))
const address = `${await opened(door)}/v1`
process.env.OWN_ELSEWHERE = await opened(elsewhere)

const { openStack, sleep } = await import('./stack.mjs')
const say = (what, value) => console.log(`${what}: ${value}`)
const KINDS = [[/sandbox can't start/, 'the sandbox did not start'], [/refused its key/, 'the key was refused'], [/idle timeout|timed? ?out/i, 'a time limit'], [/stream|disconnected|connection/i, 'the connection'], [/context|too long/i, 'the length of the text'], [/unexpected status (\d{3})|\b([45]\d\d)\b/, 'a status of the server']]
const kindOf = error => error === null || error === undefined ? '-' : KINDS.findIndex(([words]) => words.test(error)) + 1
const checks = []
const check = (_, right) => { checks.push(right); say(`check ${checks.length}`, right ? 1 : 0) }

let s = null
try {
  s = await openStack(join(process.env.RUNNER_TEMP ?? '/tmp', 'own-codex'))
  const { listed } = s.people
  const desk = await s.computer(listed, 'Desk')
  const add = key => desk.run(['source', 'add', '--name', 'Codex at an address', '--address', address, '--model', MODEL, '--agent', 'codex'], `${key}\n`)
  check('the address was added with legan source add', (await add(KEY)).code === 0)
  desk.start()
  const [row] = await s.until('the address on the page', async () => { const rows = await s.sources(listed); return rows[0]?.shown && rows })
  check('the server has it as a key address for Codex', row.kind === 'key' && row.agent === 'codex')
  const [place] = await s.until('its place', async () => { const rows = await s.page(listed, desk); return rows?.length && rows })
  check('the page may check it', place.mayCheck === true && await s.press(listed, desk, row.id) === 202)
  check('the check says that it answers', (await s.until('the check', async () => { const [found] = await s.page(listed, desk); return found?.check && found.check.state !== 'checking' ? found.check : null })).state === 'answers')

  let done = null
  for (const turn of [1, 2]) {
    working = true
    const before = { ...seen }
    const began = Date.now()
    const { run } = await s.ask(listed, 'Tell me in one sentence what a lighthouse is for.', { source: row.source })
    done = await s.ended(listed, run.id, 9 * MINUTES).catch(() => null)
    if (!done) await s.call(listed, 'POST', `/runs/${run.id}/stop`)
    const counted = done?.tokens ?? []
    const sum = names => counted.reduce((all, one) => all + names.reduce((some, name) => some + (one[name] ?? 0), 0), 0)
    say(`job ${turn}`, `${done?.state ?? 'no end in 9 minutes'}, reason ${done?.reason ?? 'none'}, kind ${kindOf(done?.error)}, ${Math.round((Date.now() - began) / 1000)} s`)
    say(`job ${turn}, at the door`, `answered ${seen.answered - before.answered}, failed ${seen.failed - before.failed}, refused ${seen.refused - before.refused}, longest ${seen.longest} s, tokens in ${seen.input - before.input}, out ${seen.output - before.output}`)
    say(`job ${turn}, stored by Legan`, `models ${counted.length}, tokens in ${sum(['fresh', 'cached', 'written'])}, out ${sum(['output'])}`)
    if (done?.state !== 'done') continue
    const text = done.text ?? ''
    check('the job ended with an answer', text.trim().length > 0)
    say('the answer', `${text.length} characters, about its subject ${/ship|boat|sea|coast|light/i.test(text.replaceAll(/lighthouse/gi, '')) ? 1 : 0}`)
    check('the job ran with Codex and the model of the address', done.agent === 'codex' && (done.model ?? done.requestedModel) === MODEL)
    check('Legan stored tokens for that model', counted.length === 1 && counted[0].model === MODEL && sum(['output']) > 0)
    check('they are the tokens that the model’s server counted', sum(['fresh', 'cached', 'written']) === seen.input - before.input && sum(['output']) === seen.output - before.output)
    break
  }
  if (done?.state !== 'done') check('the job ended with an answer', false)
  await sleep(1000)
  working = false
  check('while the job ran, no request reached the proxy for other hosts', seen.elsewhere === 0)

  const revs = async () => (await s.db.query('select rev from machines_sources where account_id = $1', [listed.id])).rows[0]?.rev
  const old = await revs()
  check('the key was changed to a wrong one', (await add(WRONG)).code === 0)
  await s.until('the changed key', async () => await revs() !== old, 2 * MINUTES)
  await sleep(8000)
  working = true
  const { run } = await s.ask(listed, 'Tell me in one sentence what a lighthouse is for.', { source: row.source })
  const wrong = await s.ended(listed, run.id, 3 * MINUTES)
  say('job with a wrong key', `${wrong.state}, reason ${wrong.reason ?? 'none'}, refused at the door ${seen.refused}`)
  check('it ended as a refused key, in the page’s own words', wrong.state === 'failed' && wrong.reason === 'source_refused' && wrong.error === REFUSED && seen.refused > 0)
  await sleep(1000)
  check('the same is true for the job with the wrong key', seen.elsewhere === 0)
  working = false
  say('outside the jobs', seen.outside)
  say('mark', (await s.sources(listed))[0]?.key_refused === true ? 1 : 0)
} catch (error) {
  check(/^waited \d+ s for [a-z ]+$/.test(error?.message) ? error.message : 'the check ended early', false)
} finally {
  await s?.close({ keep: false })
}
say('checks', `${checks.filter(Boolean).length} of ${checks.length}`)
process.exit(checks.every(Boolean) ? 0 : 1)
