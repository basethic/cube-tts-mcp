import { createHash, randomBytes } from 'node:crypto';

const base = (process.env.CUBE_TTS_TEST_BASE_URL || 'http://127.0.0.1:31415').replace(/\/$/, '');
const password = process.env.CUBE_TTS_OAUTH_PASSWORD || '';
const resource = `${base}/mcp`;
const redirectUri = 'https://chatgpt.com/connector/oauth/cube-tts-smoke-test';

if (!password) throw new Error('CUBE_TTS_OAUTH_PASSWORD is required for the OAuth smoke test');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function jsonRequest(url, options = {}, expectedStatuses = [200]) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* handled by assertion below */ }
  assert(expectedStatuses.includes(response.status), `${url} returned ${response.status}: ${text.slice(0, 500)}`);
  assert(data !== null, `${url} did not return JSON`);
  return { response, data };
}

const health = await jsonRequest(`${base}/health`);
assert(health.data.version === '0.5.8', 'Health endpoint is not version 0.5.8');

const protectedMetadata = await jsonRequest(`${base}/.well-known/oauth-protected-resource`);
assert(protectedMetadata.data.resource === resource, 'Protected resource identifier is incorrect');

const authorizationMetadata = await jsonRequest(`${base}/.well-known/oauth-authorization-server`);
assert(authorizationMetadata.data.code_challenge_methods_supported?.includes('S256'), 'S256 is not advertised');
assert(authorizationMetadata.data.registration_endpoint === `${base}/oauth/register`, 'DCR endpoint is incorrect');
assert(authorizationMetadata.data.client_id_metadata_document_supported === true, 'CIMD is not advertised');
for (const method of ['none', 'client_secret_post', 'client_secret_basic']) {
  assert(
    authorizationMetadata.data.token_endpoint_auth_methods_supported?.includes(method),
    `Token endpoint authentication method is not advertised: ${method}`,
  );
}

const cimdClientId = `${base}/oauth/test-cimd-client.json`;
const cimdRedirectUri = 'https://chatgpt.com/connector/oauth/cube-tts-cimd-smoke-test';
const cimdVerifier = randomBytes(48).toString('base64url');
const cimdChallenge = createHash('sha256').update(cimdVerifier).digest('base64url');
const cimdState = randomBytes(16).toString('base64url');
const cimdAuthorizeParams = new URLSearchParams({
  response_type: 'code',
  client_id: cimdClientId,
  redirect_uri: cimdRedirectUri,
  scope: 'tts.generate',
  state: cimdState,
  code_challenge: cimdChallenge,
  code_challenge_method: 'S256',
  resource,
});
const cimdAuthorizePage = await fetch(`${base}/oauth/authorize?${cimdAuthorizeParams}`);
assert(cimdAuthorizePage.status === 200, `CIMD authorization page returned ${cimdAuthorizePage.status}`);
const cimdAuthorizeForm = new URLSearchParams(cimdAuthorizeParams);
cimdAuthorizeForm.set('password', password);
const cimdAuthorization = await fetch(`${base}/oauth/authorize`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: cimdAuthorizeForm,
  redirect: 'manual',
});
assert(cimdAuthorization.status === 303, `CIMD authorization approval returned ${cimdAuthorization.status}`);
const cimdCallback = new URL(cimdAuthorization.headers.get('location'));
assert(cimdCallback.searchParams.get('state') === cimdState, 'CIMD OAuth state was not preserved');
const cimdCode = cimdCallback.searchParams.get('code');
assert(cimdCode, 'CIMD authorization code is missing');
const cimdToken = await jsonRequest(`${base}/oauth/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code: cimdCode,
    redirect_uri: cimdRedirectUri,
    client_id: cimdClientId,
    code_verifier: cimdVerifier,
    resource,
  }),
});
assert(cimdToken.data.access_token && cimdToken.data.refresh_token, 'CIMD token exchange failed');
const cimdRefresh = await jsonRequest(`${base}/oauth/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: cimdToken.data.refresh_token,
    client_id: cimdClientId,
    resource,
  }),
});
assert(cimdRefresh.data.access_token && cimdRefresh.data.refresh_token, 'CIMD refresh rotation failed');
const cimdInitialize = await jsonRequest(resource, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${cimdRefresh.data.access_token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 90,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'cube-cimd-mcp-test', version: '1.0.0' },
    },
  }),
});
assert(cimdInitialize.data.result?.serverInfo?.version === '0.5.8', 'CIMD-authenticated MCP initialization failed');
const cimdSessionId = cimdInitialize.response.headers.get('mcp-session-id');
assert(cimdSessionId, 'CIMD-authenticated MCP session ID is missing');
const cimdMcpHeaders = {
  authorization: `Bearer ${cimdRefresh.data.access_token}`,
  'mcp-session-id': cimdSessionId,
  'mcp-protocol-version': '2025-06-18',
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};
await fetch(resource, {
  method: 'POST',
  headers: cimdMcpHeaders,
  body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
});
const cimdVoices = await jsonRequest(resource, {
  method: 'POST',
  headers: cimdMcpHeaders,
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 91,
    method: 'tools/call',
    params: { name: 'list_tts_voices', arguments: {} },
  }),
});
assert(cimdVoices.data.result?.structuredContent?.voices?.length === 4, 'CIMD-authenticated MCP tool call failed');

const rejectedCimd = await fetch(`${base}/oauth/authorize?${new URLSearchParams({
  response_type: 'code',
  client_id: 'https://example.com/oauth/client.json',
  redirect_uri: cimdRedirectUri,
  scope: 'tts.generate',
  code_challenge: cimdChallenge,
  code_challenge_method: 'S256',
  resource,
})}`);
assert(rejectedCimd.status === 400, 'Unapproved CIMD origin was not rejected');

const rejectedRegistration = await jsonRequest(`${base}/oauth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    client_name: 'Cube TTS rejected DCR audit test',
    redirect_uris: ['https://chatgpt.com/connector/oauth/cube-tts-rejected-smoke-test'],
    token_endpoint_auth_method: 'unsupported_test_method',
    grant_types: ['authorization_code'],
    response_types: ['code'],
    scope: 'tts.generate',
  }),
}, [400]);
assert(rejectedRegistration.data.error === 'invalid_client_metadata', 'Rejected DCR error is incorrect');

const discoveryInitialize = await jsonRequest(resource, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 100,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'cube-public-discovery-test', version: '1.0.0' },
    },
  }),
});
assert(discoveryInitialize.data.result?.serverInfo?.version === '0.5.8', 'Public MCP initialization failed');
const discoverySessionId = discoveryInitialize.response.headers.get('mcp-session-id');
assert(discoverySessionId, 'Public discovery session ID is missing');
const discoveryHeaders = {
  'mcp-session-id': discoverySessionId,
  'mcp-protocol-version': '2025-06-18',
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};
await fetch(resource, {
  method: 'POST',
  headers: discoveryHeaders,
  body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
});
const discoveryTools = await jsonRequest(resource, {
  method: 'POST',
  headers: discoveryHeaders,
  body: JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'tools/list', params: {} }),
});
assert(
  discoveryTools.data.result?.tools?.every((tool) => tool.securitySchemes?.[0]?.type === 'oauth2'),
  'Public tool discovery does not expose top-level OAuth securitySchemes',
);
assert(
  discoveryTools.data.result?.tools?.every((tool) => tool._meta?.securitySchemes?.[0]?.type === 'oauth2'),
  'Public tool discovery does not expose compatibility OAuth securitySchemes',
);
const unauthenticatedToolCall = await jsonRequest(resource, {
  method: 'POST',
  headers: discoveryHeaders,
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 102,
    method: 'tools/call',
    params: { name: 'list_tts_voices', arguments: {} },
  }),
});
assert(unauthenticatedToolCall.data.result?.isError === true, 'Unauthenticated tool call was not blocked');
assert(
  unauthenticatedToolCall.data.result?._meta?.['mcp/www_authenticate']?.[0]?.includes('resource_metadata='),
  'MCP OAuth challenge metadata is missing',
);
assert(
  unauthenticatedToolCall.response.headers.get('www-authenticate')?.includes('resource_metadata='),
  'HTTP OAuth challenge header is missing',
);

const registration = await jsonRequest(`${base}/oauth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    client_name: 'Cube TTS OAuth smoke test',
    redirect_uris: [redirectUri],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'tts.generate',
  }),
}, [201]);
const clientId = registration.data.client_id;
assert(typeof clientId === 'string' && clientId.startsWith('cube_'), 'DCR did not return a valid client_id');
assert(registration.data.token_endpoint_auth_method === 'none', 'Public DCR method was not preserved');
assert(registration.data.scope === 'tts.generate', 'Public DCR scope was not preserved');
assert(!registration.data.client_secret, 'Public DCR unexpectedly returned a client secret');

const rejectedPublicNoPkce = await fetch(`${base}/oauth/authorize?${new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: redirectUri,
  scope: 'tts.generate',
  state: randomBytes(16).toString('base64url'),
  resource,
})}`);
assert(rejectedPublicNoPkce.status === 400, 'Public OAuth client without PKCE was not rejected');

const confidentialRedirectUri = 'https://chatgpt.com/connector/oauth/cube-tts-confidential-smoke-test';
const confidentialRegistration = await jsonRequest(`${base}/oauth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    client_name: 'Cube TTS confidential DCR smoke test',
    redirect_uris: [confidentialRedirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'tts.generate',
  }),
}, [201]);
const confidentialClientId = confidentialRegistration.data.client_id;
const confidentialClientSecret = confidentialRegistration.data.client_secret;
assert(
  confidentialRegistration.data.token_endpoint_auth_method === 'client_secret_basic',
  'Default confidential DCR method is not client_secret_basic',
);
assert(typeof confidentialClientSecret === 'string' && confidentialClientSecret.length >= 32, 'DCR client secret is missing');
assert(confidentialRegistration.data.client_secret_expires_at === 0, 'DCR client secret expiry is incorrect');
assert(!confidentialRegistration.data.client_secret_hash, 'DCR exposed the stored client secret hash');

const confidentialVerifier = randomBytes(48).toString('base64url');
const confidentialChallenge = createHash('sha256').update(confidentialVerifier).digest('base64url');
const confidentialState = randomBytes(16).toString('base64url');
const confidentialAuthorizeParams = new URLSearchParams({
  response_type: 'code',
  client_id: confidentialClientId,
  redirect_uri: confidentialRedirectUri,
  scope: 'tts.generate',
  state: confidentialState,
  code_challenge: confidentialChallenge,
  code_challenge_method: 'S256',
  resource,
});
const confidentialAuthorizePage = await fetch(`${base}/oauth/authorize?${confidentialAuthorizeParams}`);
assert(confidentialAuthorizePage.status === 200, `Confidential authorization page returned ${confidentialAuthorizePage.status}`);
const confidentialAuthorizeForm = new URLSearchParams(confidentialAuthorizeParams);
confidentialAuthorizeForm.set('password', password);
const confidentialAuthorization = await fetch(`${base}/oauth/authorize`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: confidentialAuthorizeForm,
  redirect: 'manual',
});
assert(confidentialAuthorization.status === 303, `Confidential authorization approval returned ${confidentialAuthorization.status}`);
const confidentialCallback = new URL(confidentialAuthorization.headers.get('location'));
assert(confidentialCallback.searchParams.get('state') === confidentialState, 'Confidential OAuth state was not preserved');
const confidentialCode = confidentialCallback.searchParams.get('code');
assert(confidentialCode, 'Confidential authorization code is missing');
const basicCredentials = Buffer.from(`${encodeURIComponent(confidentialClientId)}:${encodeURIComponent(confidentialClientSecret)}`).toString('base64');
const confidentialToken = await jsonRequest(`${base}/oauth/token`, {
  method: 'POST',
  headers: {
    authorization: `Basic ${basicCredentials}`,
    'content-type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code: confidentialCode,
    redirect_uri: confidentialRedirectUri,
    code_verifier: confidentialVerifier,
    resource,
  }),
});
assert(confidentialToken.data.access_token && confidentialToken.data.refresh_token, 'Confidential token exchange failed');
const confidentialRefresh = await jsonRequest(`${base}/oauth/token`, {
  method: 'POST',
  headers: {
    authorization: `Basic ${basicCredentials}`,
    'content-type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: confidentialToken.data.refresh_token,
    resource,
  }),
});
assert(confidentialRefresh.data.access_token && confidentialRefresh.data.refresh_token, 'Confidential refresh rotation failed');

const postRedirectUri = 'https://chatgpt.com/connector/oauth/cube-tts-post-smoke-test';
const postRegistration = await jsonRequest(`${base}/oauth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    client_name: 'Cube TTS client_secret_post smoke test',
    redirect_uris: [postRedirectUri],
    token_endpoint_auth_method: 'client_secret_post',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'tts.generate',
  }),
}, [201]);
assert(postRegistration.data.token_endpoint_auth_method === 'client_secret_post', 'DCR did not preserve client_secret_post');
assert(postRegistration.data.client_secret, 'client_secret_post registration did not return a secret');
const postAuthorizeParams = new URLSearchParams({
  response_type: 'code',
  client_id: postRegistration.data.client_id,
  redirect_uri: postRedirectUri,
  scope: 'tts.generate',
  state: randomBytes(16).toString('base64url'),
  resource,
});
const postAuthorizeForm = new URLSearchParams(postAuthorizeParams);
postAuthorizeForm.set('password', password);
const postAuthorization = await fetch(`${base}/oauth/authorize`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: postAuthorizeForm,
  redirect: 'manual',
});
assert(postAuthorization.status === 303, `client_secret_post authorization returned ${postAuthorization.status}`);
const postCode = new URL(postAuthorization.headers.get('location')).searchParams.get('code');
assert(postCode, 'client_secret_post authorization code is missing');
const postToken = await jsonRequest(`${base}/oauth/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code: postCode,
    redirect_uri: postRedirectUri,
    client_id: postRegistration.data.client_id,
    client_secret: postRegistration.data.client_secret,
    resource,
  }),
});
assert(postToken.data.access_token && postToken.data.refresh_token, 'Confidential non-PKCE client_secret_post exchange failed');

const verifier = randomBytes(48).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const state = randomBytes(16).toString('base64url');
const authorizeParams = new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: redirectUri,
  scope: 'tts.generate',
  state,
  code_challenge: challenge,
  code_challenge_method: 'S256',
  resource,
});

const authorizePage = await fetch(`${base}/oauth/authorize?${authorizeParams}`);
assert(authorizePage.status === 200, `Authorization page returned ${authorizePage.status}`);
assert((await authorizePage.text()).includes('Cube.bg Local TTS'), 'Authorization page content is missing');

const authorizeForm = new URLSearchParams(authorizeParams);
authorizeForm.set('password', password);
const authorization = await fetch(`${base}/oauth/authorize`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: authorizeForm,
  redirect: 'manual',
});
assert(authorization.status === 303, `Authorization approval returned ${authorization.status}`);
const callback = new URL(authorization.headers.get('location'));
assert(callback.origin === 'https://chatgpt.com', 'Authorization redirected to an unexpected origin');
assert(callback.searchParams.get('state') === state, 'OAuth state was not preserved');
const code = callback.searchParams.get('code');
assert(code, 'Authorization code is missing');

const token = await jsonRequest(`${base}/oauth/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: verifier,
    resource,
  }),
});
assert(token.data.token_type === 'Bearer', 'Token type is not Bearer');
assert(token.data.access_token && token.data.refresh_token, 'Access or refresh token is missing');

const initialize = await jsonRequest(`${resource}`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${token.data.access_token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'cube-oauth-smoke-test', version: '1.0.0' },
    },
  }),
});
assert(initialize.data.result?.serverInfo?.version === '0.5.8', 'OAuth MCP initialization failed');
const sessionId = initialize.response.headers.get('mcp-session-id');
assert(sessionId, 'MCP session ID is missing');

const mcpHeaders = {
  authorization: `Bearer ${token.data.access_token}`,
  'mcp-session-id': sessionId,
  'mcp-protocol-version': '2025-06-18',
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};
await fetch(resource, {
  method: 'POST',
  headers: mcpHeaders,
  body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
});

const tools = await jsonRequest(resource, {
  method: 'POST',
  headers: mcpHeaders,
  body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
});
const toolNames = tools.data.result?.tools?.map((tool) => tool.name) || [];
for (const requiredTool of ['list_tts_voices', 'generate_tts_batch', 'get_tts_job', 'get_tts_artifact']) {
  assert(toolNames.includes(requiredTool), `Missing MCP tool: ${requiredTool}`);
}
assert(
  tools.data.result.tools.every((tool) => tool.securitySchemes?.[0]?.type === 'oauth2'),
  'Top-level OAuth securitySchemes metadata is missing',
);
assert(
  tools.data.result.tools.every((tool) => tool._meta?.securitySchemes?.[0]?.type === 'oauth2'),
  'OAuth securitySchemes compatibility metadata is missing',
);

const refreshed = await jsonRequest(`${base}/oauth/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: token.data.refresh_token,
    client_id: clientId,
    resource,
  }),
});
assert(refreshed.data.access_token && refreshed.data.refresh_token, 'Refresh token rotation failed');

const revocation = await fetch(`${base}/oauth/revoke`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ token: refreshed.data.access_token }),
});
assert(revocation.status === 200, 'Token revocation failed');

const rejected = await jsonRequest(resource, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${refreshed.data.access_token}`,
    'mcp-session-id': sessionId,
    'mcp-protocol-version': '2025-06-18',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'list_tts_voices', arguments: {} },
  }),
});
assert(rejected.data.result?.isError === true, 'Revoked access token was not rejected');
assert(
  rejected.data.result?._meta?.['mcp/www_authenticate']?.[0]?.includes('resource_metadata='),
  'Revoked-token OAuth challenge metadata is missing',
);

console.log(JSON.stringify({
  status: 'passed',
  service_version: health.data.version,
  oauth: 'CIMD/public PKCE + confidential custom-client compatibility + RFC 7591 DCR fallback',
  cimd: true,
  cimd_authenticated_mcp: true,
  confidential_without_pkce: true,
  token_endpoint_auth_methods: authorizationMetadata.data.token_endpoint_auth_methods_supported,
  public_discovery: true,
  tool_auth_challenge: true,
  mcp_tools: toolNames,
}, null, 2));
