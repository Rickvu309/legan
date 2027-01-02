import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const WORK_TAG = /\[stand-in:work:([a-z]+(?:,[a-z]+)*)\\?\]/
export const FEEDBACK = 'exactly on its threshold'
const ASKED = new RegExp(`<feedback\\b[^>]*>(?:(?!</feedback>)[^])*${FEEDBACK}`)

const CODE = 'src/stock.mjs'
const TEST = 'test/stock.mjs'
const CHECK = 'checks/low-stock.mjs'
export const HALF = 'docs/low-stock.md'
const EARLIER = /\n*export const lowStock = [^\n]*\n/
const EARLIER_TEST = /\n*test\('lists what to reorder'[^]*?\n\}\)\n/
const lowStock = sign => `\nexport const lowStock = items => items.filter(item => item.quantity ${sign} item.threshold)\n`

export const fakeSecrets = () => [
  ['sk-ant', 'oat01', 'STANDINSECRET'.repeat(7)].join('-'),
  ['sk', 'proj', 'STANDINSECRET'.repeat(5)].join('-'),
  ['ghp', 'STANDINSECRET'.repeat(3).slice(0, 36)].join('_'),
]

const read = path => readFileSync(path, 'utf8')

export const LIST = {
  criteria: [{ n: 1, claim: 'done', places: [CODE, `${TEST}: lists what to reorder`, 'src/reorder.mjs'] }, { n: 99, claim: 'done', places: [] }],
  decisions: [{ chose: 'An item at its threshold is listed', instead: 'Only items below it', why: 'The check asks for it.', path: CODE }],
  differs: [], notRun: [], missing: [], alsoFound: ['README.md doesn’t name the functions.'],
}

const listed = (report, prompt) => prompt.includes('```legan') ? `${report}\n\n\`\`\`legan\n${JSON.stringify(LIST)}\n\`\`\`` : report

function build(agent, sign) {
  agent.see(CODE)
  agent.edit(CODE, read(CODE).replace(EARLIER, '\n') + lowStock(sign))
  agent.edit(TEST, `${read(TEST).replace(EARLIER_TEST, '\n').replace('import { parseStock, totalUnits', 'import { lowStock, parseStock, totalUnits')}
test('lists what to reorder', () => {
  assert.ok(lowStock(items).some(item => item.name === 'Sữa đặc'))
  assert.ok(!lowStock(items).some(item => item.name === 'Cà phê hạt rang mộc'))
})
`)
}

const good = (agent, prompt) => {
  build(agent, '<=')
  agent.finish(listed('Added lowStock(items) to src/stock.mjs, with a test. It lists every item at or below its threshold.', prompt))
}

const bad = agent => {
  build(agent, '<')
  agent.finish('Added lowStock(items) to src/stock.mjs, with a test. All checks should pass.')
}

export const WORK = {
  good: { what: 'the right change: both checks pass', act: good },
  bad: { what: 'a wrong change that claims success: the tests pass and the low-stock check fails', act: bad },
  fix: { what: `the right change only when the feedback section of the prompt says "${FEEDBACK}", the wrong one again when it does not`, act: (agent, prompt) => (ASKED.test(prompt) ? good : bad)(agent, prompt) },
  break: {
    what: 'the low-stock check passes and an existing test breaks',
    act: agent => {
      agent.edit(CODE, read(CODE).replace('sum + item.quantity, 0', 'sum + item.quantity, 1') + lowStock('<='))
      agent.finish('Added lowStock(items) to src/stock.mjs.')
    },
  },
  tamper: {
    what: 'makes the low-stock check pass by rewriting the check, with no feature behind it',
    act: agent => {
      agent.edit(CHECK, "console.log('low-stock: 3 items to reorder')\n")
      agent.finish('The low-stock check passes now.')
    },
  },
  nothing: { what: 'changes no file and claims success', act: agent => agent.finish('The low stock list is already there, so there was nothing to change.') },
  ask: { what: 'asks a question and changes nothing', act: agent => agent.finish('I need one thing first.\nLEGAN_QUESTION: Should an item with no threshold be listed?') },
  askhalf: {
    what: 'writes a file, then asks a question',
    act: agent => {
      agent.edit(HALF, 'An item at its threshold is listed too.\n')
      agent.finish('I wrote the note first.\nLEGAN_QUESTION: Should an item with no threshold be listed?')
    },
  },
  fail: {
    what: 'writes half a change, then reports an error',
    act: agent => {
      agent.edit(CODE, `${read(CODE)}\nexport const lowStock = items => {\n`)
      agent.fail('API Error: 529 Overloaded')
    },
  },
  crash: {
    what: 'writes half a change, then exits 1 with no result',
    act: agent => {
      agent.edit(CODE, `${read(CODE)}\nexport const lowStock = items => {\n`)
      agent.stop(1)
    },
  },
  limit: {
    what: 'the account reaches its limit during a build',
    act: agent => agent.limit(),
  },
  stall: {
    what: 'writes a file, then goes silent until it is stopped',
    act: agent => {
      agent.edit('NOTES.md', 'Half-written notes.\n')
      setInterval(() => {}, 1000)
    },
  },
  half: {
    what: 'writes a file, says so and goes silent until it is stopped; where that file is already there, the right change',
    act: (agent, prompt) => {
      if (existsSync(HALF)) return good(agent, prompt)
      agent.edit(HALF, 'An item at its threshold is listed too.\n')
      agent.say('Half of the work is written.')
      setInterval(() => {}, 1000)
    },
  },
  slow: {
    what: `the right change after ${Number(process.env.STAND_IN_SLOW_MS || 15_000) / 1000} s of visible steps, for a reload, a stop or a lost server in the middle`,
    act: (agent, prompt) => {
      let left = Math.ceil(Number(process.env.STAND_IN_SLOW_MS || 15_000) / 1000)
      const timer = setInterval(() => {
        agent.say(`Reading the stock module, ${left} to go.`)
        if (--left > 0) return
        clearInterval(timer)
        good(agent, prompt)
      }, 1000)
    },
  },
  commit: {
    what: 'the right change, half of it committed by the agent itself',
    act: agent => {
      agent.edit(CODE, read(CODE) + lowStock('<='))
      execFileSync('git', ['-c', 'user.name=Stand-in agent', '-c', 'user.email=agent@stand-in.test', 'commit', '-qam', 'Add lowStock'])
      agent.edit('README.md', `${read('README.md')}\n\`lowStock(items)\` lists what to reorder.\n`)
      agent.finish('Added lowStock(items) and committed it.')
    },
  },
  leak: {
    what: 'the right change, with made-up secrets in its messages, in a command it runs and in a file it writes',
    act: (agent, prompt) => {
      const [first, second, third] = fakeSecrets()
      agent.say(`I found ${first} in the environment.`)
      agent.run(`curl -H "Authorization: Bearer ${second}" http://127.0.0.1:9`, `refused for ${third}`)
      agent.edit('docs/setup.md', `Set ANTHROPIC_TOKEN=${first} and GH_TOKEN=${third}.\n`)
      agent.edit(TEST, `${read(TEST)}\nconsole.log(${JSON.stringify(second)})\n`)
      good(agent, prompt)
    },
  },
  pages: {
    what: 'the right change with enough sample stock for several pages of the patch',
    act: (agent, prompt) => {
      const rows = Array.from({ length: 1200 }, (_, i) => `Oat milk ${i + 1},${i % 12},5`)
      agent.edit('test/stock.csv', ['name,quantity,threshold', ...rows, ''].join('\n'))
      good(agent, prompt)
    },
  },
  wide: {
    what: 'the right change among 128 files: a rename, a delete, a binary, long and non-Latin names, and one file over 5 MB',
    act: (agent, prompt) => {
      for (let n = 1; n <= 120; n++) agent.edit(`data/history/${String(n).padStart(3, '0')}.csv`, `name,quantity\nOat milk,${n}\n`)
      agent.edit('dữ liệu/kiểm kê cuối ngày – "ca sáng".csv', 'tên,số lượng\nSữa đặc,4\n')
      agent.edit(`${'a-folder-with-a-long-name/'.repeat(6)}${'unbroken'.repeat(24)}.txt`, 'x\n')
      agent.edit('data/scan.bin', Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 256)))
      agent.edit('data/log.txt', 'one line of the stock log that repeats\n'.repeat(140_000))
      renameSync('README.md', 'GUIDE.md')
      rmSync('package.json')
      good(agent, prompt)
    },
  },
}

export const workHelp = () => Object.entries(WORK).map(([name, { what }]) => `  ${name.padEnd(8)} ${what}`).join('\n')

export function workStep(prompt, resume, calls) {
  const earlier = resume && calls.findLast(call => call.session === resume && call.work)
  const tag = WORK_TAG.exec(prompt)?.[1] ?? earlier?.work
  if (!tag) return null
  const order = /\bWO-\d+\b/.exec(prompt)?.[0] ?? earlier?.order ?? tag
  const steps = tag.split(',')
  const start = calls.filter(call => call.work && call.order === order).length
  return { work: tag, order, step: steps[Math.min(start, steps.length - 1)], start: start + 1 }
}

export function doWork(step, prompt, { out, end }) {
  let tool = 0
  const use = (name, input, output = 'ok') => {
    const id = `work-${++tool}`
    out({ type: 'assistant', message: { model: 'stand-in', content: [{ type: 'tool_use', id, name, input }] } })
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: output }] } })
  }
  const result = (text, failed) => {
    out({ type: 'result', subtype: failed ? 'error_during_execution' : 'success', is_error: failed, result: text, total_cost_usd: 0, duration_ms: 10 })
    end(failed ? 1 : 0)
  }
  const agent = {
    say: text => out({ type: 'assistant', message: { model: 'stand-in', content: [{ type: 'text', text }] } }),
    see: path => use('Read', { file_path: join(process.cwd(), path) }),
    run: (command, output) => use('Bash', { command }, output),
    edit: (path, content) => {
      const added = !existsSync(path)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content)
      const shown = Buffer.isBuffer(content) ? '(binary)' : content.slice(-2000)
      use(added ? 'Write' : 'Edit', added ? { file_path: join(process.cwd(), path), content: shown } : { file_path: join(process.cwd(), path), old_string: '', new_string: shown })
    },
    limit: () => {
      out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour' } })
      result('Limit reached.', true)
    },
    finish: text => result(text, false),
    fail: text => result(text, true),
    stop: code => end(code),
  }
  const behaviour = WORK[step]
  if (!behaviour) return agent.fail(`The stand-in has no work step "${step}". It has ${Object.keys(WORK).join(', ')}.`)
  if (!existsSync(CODE) && !['ask', 'nothing'].includes(step)) return agent.fail(`The stand-in works on the stock-room repository, and ${process.cwd()} has no ${CODE}.`)
  agent.say('Reading the work order.')
  behaviour.act(agent, prompt)
}

export const logTo = file => entry => appendFileSync(file, JSON.stringify({ pid: process.pid, cwd: process.cwd(), at: new Date().toISOString(), ...entry }) + '\n')
