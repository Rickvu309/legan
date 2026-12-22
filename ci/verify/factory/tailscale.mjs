import { logCall, readTool } from './state.mjs'

const home = process.env.STAND_IN_HOME
const args = process.argv.slice(2)
const { mode, address = '127.0.0.1', name = 'verify-computer', peers = [] } = readTool(home, 'tailscale')
logCall(home, 'tailscale', args)

const quit = (code, line) => {
  if (line) console.error(line)
  process.exit(code)
}

const node = (host, ip, online) => ({ HostName: host, DNSName: `${host}.stand-in.ts.net.`, OS: 'linux', TailscaleIPs: [ip], Online: online })
const [command, ...rest] = args
if (mode === 'missing') quit(127, 'tailscale: not found')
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
} else quit(1, `stand-in tailscale: no "${args.join(' ')}"; it knows version, ip and status [--json]`)
