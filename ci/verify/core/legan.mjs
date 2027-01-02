import { freePort, SECRETS, serverProcess, startPostgres, startTelegram } from '../../acceptance/local.mjs'
import { settingOf } from '../../products.mjs'
import { startSite } from './site.mjs'

export const SWITCHES = { mcp: 'MCP', bot: 'BOT_THREAD', hub: 'HUB', grok: 'GROK_BUILD', subagents: 'SUBAGENTS', addresses: 'OWN_SOURCES', 'messages-now': 'MESSAGES_NOW', 'office-closed': 'OFFICE' }

const NOT_JUST_ON = { grok: { GROK_BUILD: 'on', GROK_BUILD_OPENS: '2020-01-01T00:00:00Z' }, 'office-closed': { OFFICE: 'off' } }

const switchedOn = switches => Object.assign({}, ...switches.map(name => NOT_JUST_ON[name] ?? { [SWITCHES[name]]: 'on' }))

export const startOptions = ({ port, twoAddresses = false, invitations = false, switches = [] }) => ({ sitePort: port, twoAddresses, invitations, switches })

export const serverSettings = ({ builders = '', bots = '', invitations = false, switches = [], apps = null }) => ({
  FACTORY_BUILDERS: builders,
  ...(invitations ? { INVITES_OPEN_FOR: 'all', FACTORY_MEMBERS_FOR: 'all' } : {}),
  ...(bots ? { BOT_THREAD: 'list', BOT_THREAD_ACCOUNTS: bots } : {}),
  ...switchedOn(switches),
  ...(switches.includes('mcp') && { MCP_HOST: 'mcp.localhost', FACTORY_LIMIT_HOLD: builders, BACKEND_ORIGIN: 'http://127.0.0.1' }),
  ...(apps ? { ...Object.fromEntries(Object.entries(apps).map(([key, address]) => [settingOf(key), address])), EDGE_SECRET: SECRETS.edge, LEGAN_LOOPBACK_PROXIES: 'off' } : { LEGAN_LOOPBACK_PROXIES: 'on' }),
})

export const databaseChanges = ({ invitations = false }) => (invitations ? ['alter table if exists identity_members drop constraint if exists identity_members_one_per_workspace'] : [])

export async function startLegan({ root, worker, work, stops, assets, sitePort, passThrough = null, headers, persistent = false, watch = false, secrets = SECRETS, builders = process.env.FACTORY_BUILDERS ?? '', bots = '', twoAddresses = false, invitations = false, switches = [], say = () => {} }) {
  const pg = await startPostgres(work, { persistent })
  stops.push(() => pg.stop())
  const telegram = await startTelegram()
  stops.push(() => telegram.stop())
  const serverPort = await freePort()
  const site = await startSite({ port: sitePort ?? await freePort(), backend: `http://127.0.0.1:${serverPort}`, assets, passThrough, headers, worker, twoAddresses, ...(twoAddresses ? { edgeSecret: SECRETS.edge } : {}) })
  stops.push(() => site.close())
  const server = serverProcess({ ...(root ? { root } : {}), work, databaseUrl: pg.url, port: serverPort, origin: site.origin, telegramUrl: telegram.url, watch, secrets, env: serverSettings({ builders, bots, invitations, switches, apps: site.apps }) })
  stops.unshift(() => server.stop())
  say('starting the server and running migrations')
  await server.start()
  return { pg, telegram, site, server }
}
