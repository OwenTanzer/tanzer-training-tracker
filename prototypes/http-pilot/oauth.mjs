import { OAuthAuthorizationServer } from '@cloudflare/workers-oauth-provider'

export const scope = 'training.logs:read'
export function authorizationServer(issuer, resource, accessTokenTTL = 300) {
  return new OAuthAuthorizationServer({
    issuer, resources: [resource], scopesSupported: [scope],
    onError: () => {}, // Never log caller-controlled OAuth error descriptions.
    accessTokenTTL, refreshTokenTTL: 900,
    clientIdMetadataDocumentEnabled: false, allowTokenExchangeGrant: false,
  })
}
