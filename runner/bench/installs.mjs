import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ADD = ['--save-exact', 'left-pad@1.3.0']
const NPM = ['--package-lock-only', '--no-audit', '--no-fund']
const MANAGERS = {
  bun: { lock: 'bun.lock', install: 'cd app && bun install --frozen-lockfile', add: ['bun', ['add', '--lockfile-only', '--exact', 'left-pad@1.3.0']] },
  npm: { lock: 'package-lock.json', install: 'cd app && npm ci --no-audit --no-fund', first: ['npm', ['install', ...NPM]], add: ['npm', ['install', ...NPM, ...ADD]] },
}
const LIST = 'cd app/node_modules && find . -name package.json | LC_ALL=C sort | xargs sha256sum | sha256sum'
const PACKAGE_STEPS = ['legan-install', 'legan-packages', 'legan-keep']

function manifests(app, { lock, first, add }) {
  const folder = mkdtempSync(join(tmpdir(), 'legan-bench-files-'))
  const read = () => Object.fromEntries(['package.json', lock].map(name => [`app/${name}`, readFileSync(join(folder, name), 'utf8')]))
  const call = ([program, args]) => execFileSync(program, args, { cwd: folder, stdio: 'ignore' })
  try {
    cpSync(join(app, 'package.json'), join(folder, 'package.json'))
    if (first) call(first)
    else cpSync(join(app, lock), join(folder, lock))
    const before = read()
    call(add)
    return [before, read()]
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const found = name => realpathSync(execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim())

async function measured(runner, manager) {
  const [files, withMore] = manifests(join(import.meta.dirname, '..', '..', 'app'), MANAGERS[manager])
  const programs = [dirname(found('bun')), dirname(dirname(found('node')))]
  const load = file => import(pathToFileURL(join(runner, file)))
  const { FIX, builder } = await load('test/builder.mjs')
  const { commit, run } = await load('test/git-fixture.mjs')
  const { contained, sandboxProblem } = await load('sandbox.mjs')
  const problem = await sandboxProblem()
  if (problem) throw new Error(problem)
  const cleanups = []
  try {
    const b = await builder({ after: work => cleanups.push(work) }, {
      install: MANAGERS[manager].install, checks: [LIST],
      files: { '.gitignore': 'node_modules/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n', ...files },
      sandbox: { problem: async () => null, codexProblem: async () => null, contained },
    })
    b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, tools: programs })))
    const push = (files, message) => {
      commit(b.folder, files, message)
      run(b.folder, 'push', '-q', 'origin', 'main')
    }
    const measure = async (name, order) => {
      const task = b.order(FIX, { order, key: `WO-${order.slice(2)}` }, { folder: order })
      const done = await b.last(task, 900_000)
      if (done.type !== 'done' || done.evidence.checks[0].status !== 'passed') throw new Error(`${name}: ${JSON.stringify(done)}\n${b.lines.join('\n')}`)
      const events = b.backend.log.filter(entry => entry.route === 'event' && entry.runId === task.id)
      const steps = b.backend.events(task.id)
      const at = event => events.find(entry => entry.seq === event.seq).at
      const ready = at(steps.find(event => event.type === 'stepDone' && event.id === 'legan-ready'))
      const packaged = at(steps.filter(event => event.type === 'stepDone' && PACKAGE_STEPS.includes(event.id)).at(-1))
      return {
        name,
        packagesMs: packaged - ready,
        toDoneMs: events.at(-1).at - ready,
        installed: steps.some(event => event.type === 'step' && event.id === 'legan-install'),
        packages: b.fileOf(done.evidence.checks[0].log).trim().split(/\s+/)[0].slice(0, 12),
      }
    }
    const results = [await measure('first work order', 'wo1'), await measure('second work order', 'wo2')]
    push({ 'src/later.js': 'export const later = 1\n' }, 'Main moved on')
    results.push(await measure('main moved, packages same', 'wo3'))
    push(withMore, 'One package more')
    results.push(await measure('one package changed', 'wo4'))
    const disk = Number(execFileSync('du', ['-sk', b.home.work], { encoding: 'utf8' }).split('\t')[0])
    return { manager, load: loadavg()[0], workDiskMB: Math.round(disk / 1024), results }
  } finally {
    for (const work of cleanups.toReversed()) await work()
  }
}

if (import.meta.main) console.log(JSON.stringify(await measured(resolve(process.argv[3] ?? join(import.meta.dirname, '..')), process.argv[2] ?? 'bun')))
