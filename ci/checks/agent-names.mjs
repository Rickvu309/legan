import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'a line that names some of the agents Legan works with names every one, or has a reason not to'
export const fix = 'name every agent of server/src/platform/agents/agentList.ts, or add the line to ALLOWED in ci/checks/agent-names.mjs with its reason.'

const LIST = 'server/src/platform/agents/agentList.ts'
const PLACES = ['app/src', 'server/src', 'shared', 'site', 'docs-site', 'runner']
const LEFT_OUT = /\.(?:test|stories)\.|(?:^|\/)(?:test|testing|fixtures|node_modules)\/|changelog|(?:^|\/)(?:company-)?check\.mjs$/i

const GUIDE = 'docs-site/content/docs/'
const RUNS_WHERE = `${GUIDE}your-computer/what-runs-where.mdx`
const ACCOUNTS = `${GUIDE}your-computer/claude-code-and-codex.mdx`
const PAGES = 'site/scripts/product-pages.mjs'

const NEXT_SENTENCE = 'the line beside it names Grok Build with its Linux limit'
const PICTURE = 'it says what a picture shows'
const CODEX_FOLDER = 'only Codex reads system folders, so another agent is the way out'
const ACCOUNT_FACTS = 'only these accounts tell Legan this, and the page has its own lines on Grok Build'
const NEXT_RUNNER = 'the words of the runner change with its next version'
const BY_EMAIL = 'work by email needs Claude Code, and the page about connecting names every agent'

export const ALLOWED = [
  { file: `${GUIDE}software-factory/`, because: 'builds' },
  { file: 'runner/proxy-agent.mjs', because: 'lending' },
  { file: 'runner/repos.mjs', says: 'Builds with Codex', because: 'builds' },
  { file: PAGES, says: 'Builds run with', because: 'builds' },
  { file: 'server/src/modules/machines/told.json', says: 'signed in there', because: 'builds' },
  { file: `${GUIDE}your-computer/hub.mdx`, because: 'addresses' },
  { file: `${GUIDE}how-it-works/how-the-products-fit.mdx`, says: 'holds your API keys', because: 'addresses' },
  { file: 'runner/hub-command.mjs', says: 'Give the key and the address', because: 'addresses' },
  { file: 'site/src/privacy.html', says: 'another address for', because: 'addresses' },
  { file: ACCOUNTS, says: 'a key or another address', because: 'addresses' },
  { file: 'runner/install/install.ps1', says: 'not as the administrator', because: 'windows' },
  { file: `${GUIDE}channels/email.mdx`, says: 'waits for Claude Code', because: 'outsideText' },
  { file: `${GUIDE}channels/your-conversation.mdx`, says: '**Only Codex:**', without: ['grok'], because: 'the line below it is about Grok Build' },
  { file: `${GUIDE}channels/your-conversation.mdx`, says: '**Only Grok Build:**', without: ['codex'], because: 'the line above it is about Codex' },
  { file: 'app/src/pages/settings/thisComputer.tsx', says: 'Codex only', without: ['grok'], because: 'it is about commands, which Codex alone may run' },
  { file: 'app/src/pages/settings/computerFacts.ts', says: 'codex_folder', without: ['grok'], because: CODEX_FOLDER },
  { file: 'server/src/modules/machines/availability.ts', says: 'codex_folder', without: ['grok'], because: CODEX_FOLDER },
  { file: 'runner/agents.mjs', says: 'codex_folder', without: ['grok'], because: CODEX_FOLDER },
  { file: `${GUIDE}your-computer/troubleshooting.mdx`, says: 'Codex can always read', without: ['grok'], because: CODEX_FOLDER },
  { file: 'server/src/platform/pageAgents/pack.yml', says: 'A page that says none', without: ['grok'], because: 'an older page knows these two' },
  { file: PAGES, says: 'const agent =', without: ['grok'], because: NEXT_SENTENCE },
  { file: PAGES, says: 'const both =', without: ['grok'], because: NEXT_SENTENCE },
  { file: PAGES, says: 'for documents and chats in the app', without: ['codex'], because: 'the function before it names Claude Code and Codex' },
  { file: PAGES, says: 'One computer and two AI accounts', without: ['grok'], because: PICTURE },
  { file: `${GUIDE}get-started/connect-your-computer.mdx`, says: 'story="pages-router--one-computer"', without: ['grok'], because: PICTURE },
  { file: ACCOUNTS, says: 'story="pages--computer-paused"', without: ['grok'], because: PICTURE },
  { file: ACCOUNTS, says: 'You can install more than one', without: ['codex'], because: 'it is about the limits of Grok Build and what needs Claude Code' },
  { file: ACCOUNTS, says: 'With an API key or a token for', because: 'addresses' },
  { file: `${GUIDE}your-computer/grok-build.mdx`, says: 'If you choose Grok Build yourself', without: ['codex'], because: 'the page is about Grok Build' },
  { file: `${GUIDE}product/documents-and-decks.mdx`, says: 'Codex is asked to check a report', without: ['grok'], because: 'each agent has its own lines there' },
  { file: `${GUIDE}how-it-works/how-it-fits-together.mdx`, says: 'Telegram)', without: ['grok'], because: 'the drawing names Grok Build on its next line' },
  { file: RUNS_WHERE, says: 'unless you set another address', because: 'addresses' },
  { file: RUNS_WHERE, says: 'If you set another address in', because: 'addresses' },
  { file: RUNS_WHERE, says: 'sends its requests to another address', because: 'addresses' },
  { file: RUNS_WHERE, says: 'A build uses an AI account', because: 'builds' },
  { file: RUNS_WHERE, says: 'While the agent works', without: ['claude'], because: 'only these two give their reasoning' },
  { file: RUNS_WHERE, says: 'It also asks Codex again soon', without: ['claude'], because: 'the line names the command of each agent' },
  ...['The agent keeps its own sign-in', 'the runner sends the tool\'s name', 'also stores a scrambled mark', 'What the runner sends about your', 'talk to their own model'].map(says => ({ file: RUNS_WHERE, says, without: ['grok'], because: ACCOUNT_FACTS })),
  { file: 'docs-site/content/learn/tutorials/get-set-up/connect-your-computer.mdx', says: 'Run one command so Legan can work', without: ['grok'], because: BY_EMAIL },
  { file: 'docs-site/content/use-cases/index.mdx', says: 'Send the request in the app, by email or by Telegram', without: ['grok'], because: BY_EMAIL },
  { file: 'runner/cli.mjs', says: 'legan account list', without: ['grok'], because: NEXT_RUNNER },
  { file: 'runner/package.json', says: 'Runs Legan work with', without: ['grok'], because: NEXT_RUNNER },
  { file: 'runner/install/install.sh', says: 'not as the administrator', without: ['grok'], because: NEXT_RUNNER },
]

const isIn = (file, place) => file === place || (place.endsWith('/') && file.startsWith(place))

export function agentsIn(text) {
  const ids = [...(/^export const AGENT_IDS = \[([^\]]*)\]/m.exec(text)?.[1] ?? '').matchAll(/'(\w+)'/g)].map(([, id]) => id)
  const agents = Object.fromEntries([...text.matchAll(/^  (\w+): \{\n([\s\S]*?)^  \},$/gm)].map(([, id, body]) => {
    const name = /^    name: '([^']+)',$/m.exec(body)?.[1]
    const can = /^    can: \{\n([\s\S]*?)^    \},$/m.exec(body)?.[1] ?? ''
    return [id, { name, can: Object.fromEntries([...can.matchAll(/^      (\w+): (true|false),$/gm)].map(([, ability, yes]) => [ability, yes === 'true'])) }]
  }))
  const whole = ids.length > 1 && ids.join() === Object.keys(agents).join() && ids.every(id => agents[id].name && 'documents' in agents[id].can)
  if (!whole) throw new Error(`${LIST} is written in another way, so ci/checks/agent-names.mjs can’t read its agents.`)
  return agents
}

export function linesNamingSome(text, agents) {
  return text.split('\n').flatMap((line, i) => {
    const missing = Object.keys(agents).filter(id => !line.includes(agents[id].name))
    const named = Object.keys(agents).length - missing.length
    return named > 1 && missing.length ? [{ line: i + 1, text: line, missing }] : []
  })
}

export function check({ root, agents = agentsIn(readFileSync(join(root, LIST), 'utf8')), allowed = ALLOWED }) {
  const used = new Set()
  const allows = (file, text, missing) => {
    const fits = allowed.filter(one => isIn(file, one.file) && (!one.says || text.includes(one.says)))
    for (const one of fits) used.add(one)
    return fits.some(one => missing.every(id => one.without ? one.without.includes(id) : agents[id].can[one.because] === false))
  }
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', ...PLACES], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(file => file && !LEFT_OUT.test(file))
  const problems = files.flatMap(file => {
    let bytes
    try {
      bytes = readFileSync(join(root, file))
    } catch {
      return []
    }
    if (bytes.includes(0)) return []
    return linesNamingSome(bytes.toString('utf8'), agents)
      .filter(({ text, missing }) => !allows(file, text, missing))
      .map(({ line, missing }) => `${file}:${line} names some agents and leaves out ${missing.map(id => agents[id].name).join(' and ')}.`)
  })
  const stale = allowed.filter(one => !used.has(one)).map(one => `ci/checks/agent-names.mjs allows a line in ${one.file}${one.says ? ` with “${one.says}”` : ''}, and no line there needs it.`)
  return [...problems, ...stale]
}
