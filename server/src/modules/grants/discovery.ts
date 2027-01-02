import type { Lane } from './parts.ts'
import type { Level } from './store.ts'

const LEVELS = ['read', 'suggest', 'act', 'full'] as const satisfies readonly Level[]

export const discovery: Lane = (app, { platform, address }) => {
  if (!address) return
  const issuer = new URL(address).origin
  const scopes = LEVELS.map(level => `legan:${level}`)
  for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    app.get(path, c => c.json({ resource: address, authorization_servers: [issuer], bearer_methods_supported: ['header'], scopes_supported: scopes }))
  }
  app.get('/.well-known/oauth-authorization-server', c => c.json({
    issuer,
    authorization_endpoint: `${platform.config.siteOrigin}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    scopes_supported: scopes,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  }))
}
