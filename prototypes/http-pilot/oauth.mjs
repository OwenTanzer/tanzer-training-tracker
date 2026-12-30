import { OAuthAuthorizationServer, OAuthError } from '@cloudflare/workers-oauth-provider'

export const scope = 'training.logs:read'
export function authorizationServer(issuer, resource, accessTokenTTL = 300, dynamic = false) {
  const server = new OAuthAuthorizationServer({
    // Provider 1.5.0 permits refresh for any code client by default. Bind
    // issuance to the stored client, never the token request's parameters.
    ...(dynamic ? { tokenExchangeCallback: async ({env,clientId,grantType}) => {
      const client = await server.getOAuthApi(env).lookupClient(clientId)
      const grants = client?.grantTypes
      if (!grants?.includes('authorization_code') || !grants.includes(grantType))
        throw new OAuthError('unauthorized_client')
      if (!grants.includes('refresh_token')) return {refreshTokenTTL:0}
    }} : {}),
    issuer, resources: [resource], scopesSupported: [scope],
    onError: () => {}, // Never log caller-controlled OAuth error descriptions.
    accessTokenTTL, refreshTokenTTL: 900,
    clientIdMetadataDocumentEnabled: false, allowTokenExchangeGrant: false,
  })
  return server
}
