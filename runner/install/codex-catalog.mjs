import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as secureServer } from 'node:https'
import { join } from 'node:path'
import { onlyInCi } from '../test/real-processes.mjs'

export function sampleCatalog(home, file, prefix, model) {
  onlyInCi('The Codex model list')
  const list = JSON.parse(execFileSync(file, [...prefix, 'debug', 'models', '--bundled'], { encoding: 'utf8', maxBuffer: 64e6 }))
  const base = list.models.find(item => item.slug === model)
  const slug = 'gpt-sample-listed'
  const instructions = 'SAMPLE-CATALOG'
  const listed = {
    ...base, slug, display_name: 'Sample', priority: -100, base_instructions: instructions,
    ...(base.model_messages && { model_messages: { ...base.model_messages, instructions_template: instructions } }),
  }
  const catalog = { ...list, models: [listed, ...list.models] }
  const keys = mkdtempSync(join(home, 'catalog-'))
  const make = (...args) => execFileSync('openssl', args, { cwd: keys, stdio: 'ignore' })
  const hosts = ['chatgpt.com', 'api.openai.com', 'ab.chatgpt.com']
  writeFileSync(join(keys, 'names'), `subjectAltName=${hosts.map(name => 'DNS:' + name).join(',')}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`)
  writeFileSync(join(keys, 'top'), '[req]\ndistinguished_name=d\nx509_extensions=v\nprompt=no\n[d]\nCN=Sample\n[v]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n')
  make('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-config', 'top', '-keyout', 'top.key', '-out', 'top.pem')
  make('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=sample', '-keyout', 'one.key', '-out', 'one.csr')
  make('x509', '-req', '-in', 'one.csr', '-CA', 'top.pem', '-CAkey', 'top.key', '-CAcreateserial', '-days', '1', '-extfile', 'names', '-out', 'one.pem')
  const listen = async handler => {
    const secure = secureServer({ key: readFileSync(join(keys, 'one.key')), cert: readFileSync(join(keys, 'one.pem')) }, handler)
    const server = createServer((req, res) => res.writeHead(404).end()).on('connect', (req, socket) => {
      socket.on('error', () => {})
      if (!hosts.some(host => req.url === host + ':443')) return socket.destroy()
      socket.write('HTTP/1.1 200 OK\r\n\r\n')
      secure.emit('connection', socket)
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = `http://127.0.0.1:${server.address().port}`
    const own = mkdtempSync(join(home, 'listed-'))
    writeFileSync(join(own, 'auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'made-up' }))
    const ca = join(keys, 'top.pem')
    const env = { CODEX_HOME: own, HTTPS_PROXY: url, https_proxy: url, NO_PROXY: '', no_proxy: '', CODEX_CA_CERTIFICATE: ca, SSL_CERT_FILE: ca }
    return { env, close() { secure.closeAllConnections(); server.close() } }
  }
  return { slug, instructions, catalog, listen }
}
