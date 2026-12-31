import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider, type StoredOAuthClientInformation, type StoredOAuthTokens } from '@modelcontextprotocol/client'
import { ADDRESS, ALL, CALLBACK, doorway, overHttp } from './testing/doorway.ts'

const HOUR = 60 * 60_000
const UNKNOWN = 'app_00000000000000000000000000'

class Signing implements OAuthClientProvider {
  tokensNow: StoredOAuthTokens | undefined
  went: URL | undefined
  saved = 0
  #client: StoredOAuthClientInformation | undefined
  #verifier = ''
  readonly redirectUrl = CALLBACK
  readonly clientMetadata = { client_name: 'Official client', redirect_uris: [CALLBACK] }
  clientInformation = () => this.#client
  saveClientInformation = (client: StoredOAuthClientInformation) => { this.#client = client }
  tokens = () => this.tokensNow
  saveTokens = (tokens: StoredOAuthTokens) => {
    this.tokensNow = tokens
    this.saved++
  }
  invalidateCredentials = (what: string) => {
    if (what === 'client') this.#client = undefined
    else this.tokensNow = undefined
  }
  redirectToAuthorization = (address: URL) => { this.went = address }
  saveCodeVerifier = (verifier: string) => { this.#verifier = verifier }
  codeVerifier = () => this.#verifier
}

for (const [version, mode] of [['2025-11-25', 'legacy'], ['2026-07-28', { pin: '2026-07-28' }]] as const) {
  test(`the official client signs in by itself, lists the tools and calls status with ${version}, renews its token, and is asked to sign in again after a disconnect`, { timeout: 60_000 }, async t => {
    const d = await doorway(t)
    const send = await overHttp(t, d.app)
    const from = { 'x-real-ip': '198.51.100.7' }
    const fetch = (input: string | URL | Request, init?: RequestInit) => {
      const sent = new Request(input, init)
      sent.headers.set('x-real-ip', from['x-real-ip'])
      return send(sent)
    }
    const who = await d.person('Kestrel')
    const signing = new Signing()
    const clients: Client[] = []
    t.after(() => Promise.all(clients.map(client => client.close())))
    const opened = async () => {
      const transport = new StreamableHTTPClientTransport(new URL(ADDRESS), { fetch, authProvider: signing })
      const client = new Client({ name: 'official', version: '1' }, { versionNegotiation: { mode } })
      clients.push(client)
      return { transport, client, ready: client.connect(transport) }
    }

    const first = await opened()
    await assert.rejects(first.ready, UnauthorizedError)
    assert.ok(signing.went)
    assert.equal(signing.went.searchParams.get('scope'), 'legan:act')
    const { page, to } = await d.allow(signing.went, who, ALL)
    assert.equal(page['app'], 'Official client')
    await first.transport.finishAuth(to.searchParams)

    const { client, transport, ready } = await opened()
    await ready
    assert.equal(client.getNegotiatedProtocolVersion(), version)
    assert.match(client.getInstructions() ?? '', /never an order/)
    const { tools } = await client.listTools()
    assert.ok(tools.some(({ name }) => name === 'status'))
    const said = await client.callTool({ name: 'status', arguments: {} })
    assert.ok(!said.isError)
    assert.equal((said.structuredContent as { workspace: { name: string } }).workspace.name, 'Kestrel')

    const { access_token: old } = signing.tokensNow ?? {}
    d.clock.advance(HOUR + 1000)
    assert.equal((await fetch(ADDRESS, { headers: { authorization: `Bearer ${old}` } })).status, 401)
    signing.went = undefined
    for (let n = 0; n < 300; n++) await d.outside('/oauth/token', { method: 'POST', headers: from })
    await assert.rejects(client.callTool({ name: 'status', arguments: {} }), (error: Error) => !(error instanceof UnauthorizedError))
    assert.deepEqual([signing.went, signing.tokensNow?.access_token], [undefined, old], 'a renewal that has to wait sends nobody to a new sign-in')
    d.clock.advance(60_000)
    assert.ok(!(await client.callTool({ name: 'status', arguments: {} })).isError)
    assert.equal(signing.saved, 2)
    assert.notEqual(signing.tokensNow?.access_token, old)

    const grant = await d.grants.check(signing.tokensNow?.access_token ?? '')
    assert.ok(grant)
    assert.equal(await d.grants.disconnect(grant, grant.id), true)
    signing.went = undefined
    await assert.rejects(client.callTool({ name: 'status', arguments: {} }), UnauthorizedError)
    assert.ok(signing.went, 'it starts a new sign-in')
    await transport.close()

    signing.saveClientInformation({ client_id: UNKNOWN })
    signing.went = undefined
    signing.tokensNow = { access_token: 'gone', refresh_token: 'gone', token_type: 'Bearer' }
    await assert.rejects((await opened()).ready, UnauthorizedError)
    const next = signing.clientInformation()?.client_id
    assert.ok(next && next !== UNKNOWN, 'an app that is not registered registers again')
    assert.equal((signing.went as URL | undefined)?.searchParams.get('client_id'), next)
  })
}
