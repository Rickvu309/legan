import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { grants } from './index.ts'

const host = 'mcp.legan.app'
const SCOPES = ['legan:read', 'legan:suggest', 'legan:act', 'legan:full']
const RESOURCE = { resource: 'https://mcp.legan.app/mcp', authorization_servers: ['https://mcp.legan.app'], bearer_methods_supported: ['header'], scopes_supported: SCOPES }
const SERVER = {
  issuer: 'https://mcp.legan.app',
  authorization_endpoint: 'https://legan.test/oauth/authorize',
  token_endpoint: 'https://mcp.legan.app/oauth/token',
  registration_endpoint: 'https://mcp.legan.app/oauth/register',
  revocation_endpoint: 'https://mcp.legan.app/oauth/revoke',
  scopes_supported: SCOPES,
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  authorization_response_iss_parameter_supported: true,
  client_id_metadata_document_supported: true,
}

test('an app finds the address, the sign-in and the levels in two documents, and nothing else is told', async t => {
  const { app, platform } = await testApp([identity, workspace, grants], { mcp: { mode: 'on', host } })
  t.after(() => platform.close())
  const ask = async (path: string, at = host) => {
    const res = await app.request(path, { headers: { host: at } })
    return [res.status, await res.json()]
  }
  assert.deepEqual(await ask('/.well-known/oauth-protected-resource'), [200, RESOURCE])
  assert.deepEqual(await ask('/.well-known/oauth-protected-resource/mcp'), [200, RESOURCE])
  assert.deepEqual(await ask('/.well-known/oauth-authorization-server'), [200, SERVER])
  for (const path of ['oauth-protected-resource', 'oauth-protected-resource/mcp', 'oauth-authorization-server']) {
    const res = await app.request(`/.well-known/${path}`, { method: 'HEAD', headers: { host } })
    assert.deepEqual([res.status, res.headers.get('content-type'), await res.text()], [200, 'application/json', ''], path)
  }
  for (const path of ['', 'openid-configuration', 'oauth-authorization-server/mcp', 'oauth-protected-resource/other', 'jwks.json']) assert.equal((await ask(`/.well-known/${path}`))[0], 404, path)
  assert.equal((await ask('/.well-known/oauth-authorization-server', 'legan.test'))[0], 404)
})
