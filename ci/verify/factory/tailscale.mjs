import { logCall, readTool } from './state.mjs'

const home = process.env.STAND_IN_HOME
const args = process.argv.slice(2)
const { mode, address = '127.0.0.1', name = 'verify-computer', peers = [] } = readTool(home, 'tailscale')
logCall(home, 'tailscale', args)

const quit = (code, line) => {
  if (line) console.error(line)
  process.exit(code)
}

const node = (host, ip, online) => ({ ID: `n-${host}`, UserID: 1, AllowedIPs: [`${ip}/32`], HostName: host, DNSName: `${host}.stand-in.ts.net.`, OS: 'linux', TailscaleIPs: [ip], Online: online })
const [command, ...rest] = args
const known = [{ name, address }, ...peers]
if (command === 'version') console.log('1.104.6')
else if (command === 'ip') {
  if (mode === 'stopped') quit(1, 'Tailscale is stopped.')
  if (mode === 'signed_out') quit(1, 'no current Tailscale IPs; state: NeedsLogin')
  if (rest.includes('-6')) quit(1, 'no Tailscale IPv6 address')
  console.log(address)
} else if (command === 'status') {
  const up = mode === 'ready'
  const status = {
    Version: '1.104.6', BackendState: up ? 'Running' : mode === 'stopped' ? 'Stopped' : 'NeedsLogin', HaveNodeKey: mode !== 'signed_out',
    TailscaleIPs: up ? [address] : null, Self: { ...node(name, address, up), ...(up ? {} : { TailscaleIPs: null }) },
    MagicDNSSuffix: 'stand-in.ts.net', Peer: Object.fromEntries(peers.map((peer, i) => [`nodekey:${i}`, node(peer.name, peer.address, true)])),
  }
  if (rest.some(arg => /^--json/.test(arg))) console.log(JSON.stringify(status, null, 2))
  else if (!up) quit(1, mode === 'stopped' ? 'Tailscale is stopped.' : 'Logged out.')
  else for (const each of [status.Self, ...Object.values(status.Peer)]) console.log(`${each.TailscaleIPs[0]}  ${each.HostName}  linux  -`)
} else if (command === 'get' && rest[0] === 'shields-up') console.log('false')
else if (command === 'whois') {
  const asked = String(rest.at(-1)).replace(/^([\d.]+):\d+$/, '$1')
  const found = known.find(one => one.address === asked) ?? (asked === '127.0.0.1' && peers.length === 1 ? peers[0] : null)
  if (mode !== 'ready' || !found) quit(1, 'peer not found')
  const { ID, UserID, ...rests } = node(found.name, found.address, true)
  console.log(JSON.stringify({ Node: { ...rests, StableID: ID, User: UserID, Addresses: [...new Set([found.address, asked])].map(ip => `${ip}/32`) }, UserProfile: { ID: UserID } }))
} else quit(1, `stand-in tailscale: no "${args.join(' ')}"; it knows version, ip, status [--json], whois and get shields-up`)
