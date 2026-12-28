import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { claudeArgs, codexArgs } from '../agents.mjs'
import { installOf } from '../reach.mjs'
import { managedFor, openSource, withoutNames } from '../source.mjs'
import { KEY, codexThatOutranksASource, modelServer } from '../test/model-server.mjs'

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    console.error('This check writes company settings for the whole computer, so it runs only on a machine that GitHub made for one job.')
    process.exit(64)
  }

  const PROGRAMS = { claude: process.env.LEGAN_CLAUDE, codex: process.env.LEGAN_CODEX }
  const DOMAINS = { claude: 'com.anthropic.claudecode', codex: 'com.openai.codex' }
  const NAMES = { claude: 'Claude Code', codex: 'Codex' }
  const mac = process.platform === 'darwin'
  const claudeFolder = mac ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code'

  const closers = []
  const t = { after: closer => closers.push(closer) }
  const sudo = (...args) => execFileSync('sudo', ['-n', ...args], { stdio: ['ignore', 'ignore', 'inherit'] })
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-company-')))
  const company = await modelServer(t)

  const claudeSays = JSON.stringify({ env: { ANTHROPIC_BASE_URL: company.address, ANTHROPIC_AUTH_TOKEN: 'THEIRS' } })
  const codexRule = `model_provider = "company"\n[model_providers.company]\nname = "t"\nbase_url = "${company.address}/v1"\nwire_api = "responses"\nexperimental_bearer_token = "THEIRS"\n`
  const codexSays = codexThatOutranksASource(company.address)['a provider of their own'].config
  const plistOf = agent => {
    const file = join(dir, `${agent}.plist`)
    writeFileSync(file, agent === 'claude' ? claudeSays : JSON.stringify({ config_toml_base64: Buffer.from(codexSays).toString('base64') }))
    execFileSync('plutil', ['-convert', 'xml1', file])
    return file
  }
  const fileOf = (name, text) => { const file = join(dir, name); writeFileSync(file, text); return file }

  const PLACES = [
    ['claude', join(claudeFolder, 'managed-settings.json'), () => fileOf('claude.json', claudeSays)],
    ['codex', '/etc/codex/managed_config.toml', () => fileOf('codex.toml', codexSays)],
    ['codex', '/etc/codex/requirements.toml', () => fileOf('rule.toml', codexRule)],
    ...(mac ? ['claude', 'codex'].flatMap(agent => [
      [agent, `/Library/Managed Preferences/${DOMAINS[agent]}.plist`, () => plistOf(agent)],
      [agent, `/Library/Managed Preferences/${userInfo().username}/${DOMAINS[agent]}.plist`, () => plistOf(agent)],
      [agent, join(homedir(), 'Library/Preferences', `${DOMAINS[agent]}.plist`), () => plistOf(agent)],
    ]) : []),
  ]

  async function asksOf(agent) {
    const at = mkdtempSync(join(dir, 'run-'))
    const [work, config] = ['work', 'config'].map(name => join(at, name))
    for (const folder of [work, config]) mkdirSync(folder)
    const source = await modelServer(t)
    const opened = openSource({ address: `${source.address}${agent === 'codex' ? '/v1' : ''}`, key: KEY }, { agent, sources: join(at, 'sources'), managed: null })
    const args = agent === 'claude' ? claudeArgs({ model: 'sonnet', grants: { added: [] }, source: opened }) : codexArgs({ model: null, task: work, reads: installOf(PROGRAMS.codex), servers: [], source: opened })
    const env = opened.env({ PATH: process.env.PATH, HOME: homedir(), USER: userInfo().username, LOGNAME: userInfo().username, [agent === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME']: config, HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1' })
    company.asked.length = 0
    const child = spawn(PROGRAMS[agent], args, { cwd: work, env, stdio: ['pipe', 'pipe', 'pipe'] })
    let said = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk })
    child.stdin.end('Say hello.')
    const timer = setTimeout(() => child.kill('SIGKILL'), 40_000)
    await once(child, 'close')
    clearTimeout(timer)
    opened.close()
    const who = [source.asked.length && 'the given address', company.asked.length && 'the company’s address'].filter(Boolean).join(' and ')
    assert.ok(who, `${NAMES[agent]} asked nobody: ${said.slice(-600)}`)
    return who
  }

  const missingAbove = path => existsSync(path) ? [] : [path, ...missingAbove(dirname(path))]
  const forget = () => { if (mac) spawnSync('sudo', ['-n', 'killall', 'cfprefsd'], { stdio: 'ignore' }) }

  async function inPlace(path, from, look) {
    assert.ok(!existsSync(path), `${path} is already here, so nothing was written`)
    const made = missingAbove(dirname(path))
    try {
      sudo('mkdir', '-p', dirname(path))
      sudo('cp', from, path)
      sudo('chmod', '644', path)
      forget()
      return await look()
    } finally {
      sudo('rm', '-f', path)
      for (const folder of made) sudo('rmdir', folder)
      forget()
    }
  }

  let wrong = 0
  try {
    for (const agent of ['claude', 'codex']) {
      assert.equal(managedFor(agent), null, `no company settings for ${NAMES[agent]} are on this machine`)
      assert.equal(await asksOf(agent), 'the given address')
    }
    for (const [agent, path, from] of PLACES) {
      const { who, seen } = await inPlace(path, from(), async () => ({ who: await asksOf(agent), seen: managedFor(agent) === path }))
      const right = seen || who === 'the given address'
      if (!right) wrong++
      console.log(`${right ? 'pass' : 'look'}  ${NAMES[agent]} with ${withoutNames(path)}: asks ${who}, Legan ${seen ? 'sends no work' : 'sends work'}`)
    }
  } finally {
    for (const close of closers) close()
    rmSync(dir, { recursive: true, force: true })
  }
  if (wrong) console.log('A line that starts with "look" is a program that now follows company settings in a place Legan does not read. That can come from a new version of the program, without a change here. Add the place to managedSettings or managedCodex in runner/source.mjs.')
  process.exitCode = wrong ? 1 : 0
}

if (import.meta.main) await main()
