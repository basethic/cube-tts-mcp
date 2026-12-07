import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import express from 'express';

const STATE_SCHEMA_VERSION = '1.0';
const CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 8;
const DCR_WINDOW_MS = 60 * 60 * 1000;
const MAX_DCR_PER_IP = 20;
const MAX_STORED_CLIENTS = 200;
const CIMD_CACHE_TTL_MS = 10 * 60 * 1000;
const CIMD_FETCH_TIMEOUT_MS = 5000;
const CIMD_MAX_DOCUMENT_BYTES = 64 * 1024;
const TOKEN_ENDPOINT_AUTH_METHODS = new Set(['none', 'client_secret_post', 'client_secret_basic']);

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function sha256Base64Url(value) {
  return createHash('sha256').update(String(value)).digest('base64url');
}

function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

function secureEqual(left, right) {
  const leftDigest = createHash('sha256').update(String(left)).digest();
  const rightDigest = createHash('sha256').update(String(right)).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function defaultState() {
  return {
    schema_version: STATE_SCHEMA_VERSION,
    clients: {},
    authorization_codes: {},
    access_tokens: {},
    refresh_tokens: {},
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function parseScopes(value, supportedScopes) {
  const scopes = [...new Set(String(value || '').split(/\s+/).filter(Boolean))];
  if (scopes.length === 0) return null;
  if (scopes.some((scope) => !supportedScopes.includes(scope))) return null;
  return scopes;
}

function oauthError(res, status, error, description) {
  res.status(status).json({ error, error_description: description });
}

function parseBasicClientCredentials(value) {
  const match = String(value || '').match(/^Basic\s+(.+)$/i);
  if (!match) return null;
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0) return null;
    return {
      clientId: decodeURIComponent(decoded.slice(0, separator)),
      clientSecret: decodeURIComponent(decoded.slice(separator + 1)),
    };
  } catch {
    return null;
  }
}

export function createOAuthService({
  root,
  issuer,
  resource,
  adminToken,
  oauthPassword,
  supportedScopes = ['tts.generate'],
  allowedRedirectOrigins = ['https://chatgpt.com'],
  cimdAllowedOrigins = ['https://chatgpt.com'],
  allowInsecureCimd = false,
  fetchClientMetadata = globalThis.fetch,
}) {
  const oauthRoot = path.join(root, 'var', 'oauth');
  const statePath = path.join(oauthRoot, 'state.json');
  const dcrAuditPath = path.join(oauthRoot, 'dcr-audit.jsonl');
  const cimdAuditPath = path.join(oauthRoot, 'cimd-audit.jsonl');
  const tokenAuditPath = path.join(oauthRoot, 'token-audit.jsonl');
  const failedLogins = new Map();
  const dcrAttempts = new Map();
  const cimdCache = new Map();

  fs.mkdirSync(oauthRoot, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(oauthRoot, 0o700); } catch { /* best effort on shared hosting */ }

  function readState() {
    let state = defaultState();
    if (fs.existsSync(statePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        state = { ...state, ...parsed };
      } catch (error) {
        throw new Error(`OAuth state is unreadable: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    }
    const now = Date.now();
    for (const [key, value] of Object.entries(state.authorization_codes)) {
      if (!value.expires_at || value.expires_at <= now) delete state.authorization_codes[key];
    }
    for (const [key, value] of Object.entries(state.access_tokens)) {
      if (!value.expires_at || value.expires_at <= now) delete state.access_tokens[key];
    }
    for (const [key, value] of Object.entries(state.refresh_tokens)) {
      if (!value.expires_at || value.expires_at <= now) delete state.refresh_tokens[key];
    }
    return state;
  }

  function writeState(state) {
    const temporary = `${statePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, statePath);
    try { fs.chmodSync(statePath, 0o600); } catch { /* best effort on shared hosting */ }
  }

  function writeDcrAudit(req, body, outcome) {
    const record = {
      timestamp: new Date().toISOString(),
      content_type: String(req.headers['content-type'] || '').slice(0, 160),
      user_agent: String(req.headers['user-agent'] || '').slice(0, 240),
      request_keys: Object.keys(body || {}).sort().slice(0, 80),
      client_name: typeof body?.client_name === 'string' ? body.client_name.slice(0, 160) : null,
      redirect_uris: Array.isArray(body?.redirect_uris)
        ? body.redirect_uris.filter((value) => typeof value === 'string').slice(0, 10)
        : null,
      token_endpoint_auth_method: typeof body?.token_endpoint_auth_method === 'string'
        ? body.token_endpoint_auth_method
        : null,
      grant_types: Array.isArray(body?.grant_types) ? body.grant_types.slice(0, 10) : null,
      response_types: Array.isArray(body?.response_types) ? body.response_types.slice(0, 10) : null,
      scope: typeof body?.scope === 'string' ? body.scope.slice(0, 500) : null,
      ...outcome,
    };
    try {
      fs.appendFileSync(dcrAuditPath, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
      fs.chmodSync(dcrAuditPath, 0o600);
    } catch {
      // Diagnostics must never break OAuth registration.
    }
  }

  function writeCimdAudit(clientId, outcome) {
    const record = {
      timestamp: new Date().toISOString(),
      client_id: String(clientId || '').slice(0, 2048),
      ...outcome,
    };
    try {
      fs.appendFileSync(cimdAuditPath, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
      fs.chmodSync(cimdAuditPath, 0o600);
    } catch {
      // Diagnostics must never break OAuth authorization.
    }
  }

  function clientIdHint(value) {
    const clientId = String(value || '');
    if (clientId.length <= 24) return clientId || null;
    return `${clientId.slice(0, 14)}...${clientId.slice(-6)}`;
  }

  function writeTokenAudit(req, body, outcome) {
    const authorization = String(req.headers.authorization || '');
    const basic = parseBasicClientCredentials(authorization);
    const bodyClientId = typeof body?.client_id === 'string' ? body.client_id : '';
    const record = {
      timestamp: new Date().toISOString(),
      content_type: String(req.headers['content-type'] || '').slice(0, 160),
      user_agent: String(req.headers['user-agent'] || '').slice(0, 240),
      request_keys: Object.keys(body || {}).sort().slice(0, 80),
      grant_type: typeof body?.grant_type === 'string' ? body.grant_type : null,
      client_id_hint: clientIdHint(basic?.clientId || bodyClientId),
      authorization_scheme: authorization
        ? (authorization.split(/\s+/, 1)[0] || 'present').slice(0, 40)
        : 'none',
      has_client_id: Boolean(bodyClientId || basic?.clientId),
      has_client_secret: typeof body?.client_secret === 'string' && body.client_secret.length > 0,
      has_code: typeof body?.code === 'string' && body.code.length > 0,
      has_code_verifier: typeof body?.code_verifier === 'string' && body.code_verifier.length > 0,
      has_refresh_token: typeof body?.refresh_token === 'string' && body.refresh_token.length > 0,
      redirect_uri: typeof body?.redirect_uri === 'string' ? body.redirect_uri.slice(0, 2048) : null,
      resource: typeof body?.resource === 'string' ? body.resource.slice(0, 2048) : null,
      ...outcome,
    };
    try {
      fs.appendFileSync(tokenAuditPath, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
      fs.chmodSync(tokenAuditPath, 0o600);
    } catch {
      // Diagnostics must never break OAuth token exchange.
    }
  }

  function validRedirectUri(value) {
    try {
      const redirect = new URL(value);
      if (redirect.protocol !== 'https:') return false;
      if (!allowedRedirectOrigins.includes(redirect.origin)) return false;
      if (redirect.origin === 'https://chatgpt.com') {
        return redirect.pathname.startsWith('/connector/oauth/')
          || redirect.pathname === '/connector_platform_oauth_redirect';
      }
      return true;
    } catch {
      return false;
    }
  }

  function validCimdClientId(value) {
    try {
      const clientId = new URL(value);
      if (clientId.username || clientId.password || clientId.search || clientId.hash) return false;
      if (!cimdAllowedOrigins.includes(clientId.origin)) return false;
      if (clientId.protocol !== 'https:') {
        const isLoopback = clientId.hostname === '127.0.0.1' || clientId.hostname === 'localhost';
        if (!allowInsecureCimd || clientId.protocol !== 'http:' || !isLoopback) return false;
      }
      return clientId.pathname.startsWith('/oauth/') && clientId.pathname.endsWith('.json');
    } catch {
      return false;
    }
  }

  function validateCimdDocument(clientId, document) {
    if (!document || typeof document !== 'object' || Array.isArray(document)) {
      throw new Error('CIMD document must be a JSON object.');
    }
    const redirectUris = Array.isArray(document.redirect_uris)
      ? [...new Set(document.redirect_uris.filter((value) => typeof value === 'string'))]
      : [];
    if (redirectUris.length === 0 || redirectUris.length > 10 || redirectUris.some((uri) => !validRedirectUri(uri))) {
      throw new Error('CIMD document contains no approved ChatGPT redirect URI.');
    }
    const tokenMethods = Array.isArray(document.token_endpoint_auth_methods_supported)
      ? document.token_endpoint_auth_methods_supported.filter((value) => typeof value === 'string')
      : [];
    if (!tokenMethods.includes('none')) {
      throw new Error('CIMD client does not support public-client token exchange.');
    }
    const grantTypes = Array.isArray(document.grant_types) ? document.grant_types : ['authorization_code', 'refresh_token'];
    const responseTypes = Array.isArray(document.response_types) ? document.response_types : ['code'];
    if (!grantTypes.includes('authorization_code') || !responseTypes.includes('code')) {
      throw new Error('CIMD client does not support the authorization-code flow.');
    }
    return {
      client_id: clientId,
      client_name: String(document.client_name || 'ChatGPT CIMD client').slice(0, 120),
      redirect_uris: redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: grantTypes.filter((value) => ['authorization_code', 'refresh_token'].includes(value)),
      response_types: responseTypes.filter((value) => value === 'code'),
      scope: supportedScopes.join(' '),
      client_kind: 'cimd',
    };
  }

  async function resolveCimdClient(clientId) {
    if (!validCimdClientId(clientId)) return null;
    const cached = cimdCache.get(clientId);
    if (cached && cached.expires_at > Date.now()) return cached.client;

    try {
      const response = await fetchClientMetadata(clientId, {
        method: 'GET',
        headers: { accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(CIMD_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`CIMD endpoint returned HTTP ${response.status}.`);
      const contentType = String(response.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) throw new Error('CIMD endpoint did not return JSON.');
      const reader = response.body?.getReader();
      if (!reader) throw new Error('CIMD document has no body.');
      const chunks = [];
      let size = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > CIMD_MAX_DOCUMENT_BYTES) {
            await reader.cancel();
            throw new Error('CIMD document is too large.');
          }
          chunks.push(Buffer.from(value));
        }
      } finally { reader.releaseLock(); }
      const raw = Buffer.concat(chunks).toString('utf8');
      const document = JSON.parse(raw);
      const client = validateCimdDocument(clientId, document);
      for (const [id, value] of cimdCache) if (value.expires_at <= Date.now()) cimdCache.delete(id);
      if (cimdCache.size >= 200) cimdCache.delete(cimdCache.keys().next().value);
      cimdCache.set(clientId, { client, expires_at: Date.now() + CIMD_CACHE_TTL_MS });
      writeCimdAudit(clientId, {
        result: 'accepted',
        redirect_uris: client.redirect_uris,
        token_endpoint_auth_method: client.token_endpoint_auth_method,
      });
      return client;
    } catch (error) {
      writeCimdAudit(clientId, {
        result: 'rejected',
        error: error instanceof Error ? error.message.slice(0, 500) : 'Unknown CIMD error',
      });
      return null;
    }
  }

  async function validateAuthorizationRequest(params) {
    const state = readState();
    const client = state.clients[params.client_id] || await resolveCimdClient(params.client_id);
    if (!client) return { error: 'Unknown OAuth client' };
    if (params.response_type !== 'code') return { error: 'Only response_type=code is supported' };
    if (!client.redirect_uris.includes(params.redirect_uri) || !validRedirectUri(params.redirect_uri)) {
      return { error: 'Invalid redirect_uri' };
    }
    const validPkce = params.code_challenge_method === 'S256'
      && /^[A-Za-z0-9_-]{43,128}$/.test(params.code_challenge || '');
    const confidentialClient = ['client_secret_basic', 'client_secret_post']
      .includes(client.token_endpoint_auth_method);
    if (!validPkce && !confidentialClient) {
      return { error: 'PKCE with code_challenge_method=S256 is required' };
    }
    if (params.resource !== resource) return { error: 'Invalid resource' };
    const scopes = parseScopes(params.scope, supportedScopes);
    if (!scopes) return { error: 'Invalid or missing scope' };
    return { state, client, scopes };
  }

  function loginKey(req) {
    return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
  }

  function blockedLogin(req) {
    const key = loginKey(req);
    const record = failedLogins.get(key);
    if (!record) return false;
    if (Date.now() - record.started_at > FAILED_LOGIN_WINDOW_MS) {
      failedLogins.delete(key);
      return false;
    }
    return record.count >= MAX_FAILED_LOGINS;
  }

  function recordFailedLogin(req) {
    const key = loginKey(req);
    const current = failedLogins.get(key);
    if (!current || Date.now() - current.started_at > FAILED_LOGIN_WINDOW_MS) {
      failedLogins.set(key, { count: 1, started_at: Date.now() });
      return;
    }
    current.count += 1;
  }

  function clearFailedLogin(req) {
    failedLogins.delete(loginKey(req));
  }

  function allowRegistration(req) {
    const key = loginKey(req);
    const current = dcrAttempts.get(key);
    if (!current || Date.now() - current.started_at > DCR_WINDOW_MS) {
      dcrAttempts.set(key, { count: 1, started_at: Date.now() });
      return true;
    }
    if (current.count >= MAX_DCR_PER_IP) return false;
    current.count += 1;
    return true;
  }

  function authorizationPage(params, errorMessage = '') {
    const hidden = Object.entries(params)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
      .join('\n');
    const errorBlock = errorMessage
      ? `<div class="error" role="alert">${escapeHtml(errorMessage)}</div>`
      : '';
    return `<!doctype html>
<html lang="bg">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Cube.bg Local TTS — достъп</title>
  <style>
    :root { color-scheme: light; --blue:#1769c2; --navy:#102b52; --aqua:#2bb7b3; --bg:#f4f8fc; --text:#26384d; }
    * { box-sizing:border-box; }
    body { margin:0; min-height:100vh; display:grid; place-items:center; padding:24px; background:linear-gradient(145deg,#eef5fc,#f8fbfd); font-family:system-ui,-apple-system,"Segoe UI",sans-serif; color:var(--text); }
    main { width:min(460px,100%); background:#fff; border:1px solid #dce8f3; border-radius:20px; padding:30px; box-shadow:0 18px 50px rgba(27,68,110,.12); }
    .mark { width:52px; height:52px; display:grid; place-items:center; border-radius:15px; color:white; font-weight:800; background:linear-gradient(135deg,var(--blue),var(--aqua)); }
    h1 { margin:18px 0 8px; color:var(--navy); font-size:1.6rem; }
    p { line-height:1.55; }
    label { display:block; margin:22px 0 8px; font-weight:700; color:var(--navy); }
    input[type=password] { width:100%; padding:13px 14px; border:1px solid #b9cde0; border-radius:11px; font:inherit; }
    input[type=password]:focus { outline:3px solid rgba(43,183,179,.2); border-color:var(--aqua); }
    button { width:100%; margin-top:18px; padding:13px 16px; border:0; border-radius:11px; background:var(--blue); color:white; font:700 1rem inherit; cursor:pointer; }
    button:hover { background:#125aa8; }
    .scope { padding:12px 14px; border-radius:11px; background:var(--bg); font-size:.94rem; }
    .error { margin-top:16px; padding:11px 13px; border-radius:10px; background:#fff4dc; color:#694900; border:1px solid #f0cf82; }
    small { display:block; margin-top:18px; color:#61758b; line-height:1.45; }
  </style>
</head>
<body>
  <main>
    <div class="mark" aria-hidden="true">C</div>
    <h1>Разрешаване на Cube.bg Local TTS</h1>
    <p>ChatGPT иска защитен достъп до локалния генератор на British English аудио.</p>
    <div class="scope"><strong>Разрешение:</strong> създаване и получаване на Cube.bg TTS файлове.</div>
    ${errorBlock}
    <form method="post" action="/oauth/authorize" autocomplete="off">
      ${hidden}
      <label for="password">Парола за свързване</label>
      <input id="password" name="password" type="password" required autofocus>
      <button type="submit">Разреши достъпа</button>
    </form>
    <small>Разрешавай достъп само когато свързваш официалния Cube.bg агент в ChatGPT.</small>
  </main>
</body>
</html>`;
  }

  function issueTokens(state, { clientId, scopes }) {
    const accessToken = randomToken();
    const refreshToken = randomToken();
    const now = Date.now();
    if (state.clients[clientId]) state.clients[clientId].last_used_at = now;
    state.access_tokens[sha256(accessToken)] = {
      client_id: clientId,
      scope: scopes.join(' '),
      resource,
      issued_at: now,
      expires_at: now + ACCESS_TOKEN_TTL_MS,
    };
    state.refresh_tokens[sha256(refreshToken)] = {
      client_id: clientId,
      scope: scopes.join(' '),
      resource,
      issued_at: now,
      expires_at: now + REFRESH_TOKEN_TTL_MS,
    };
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope: scopes.join(' '),
    };
  }

  async function authenticateTokenClient(req, body, state) {
    const basic = parseBasicClientCredentials(req.headers.authorization);
    const bodyClientId = typeof body.client_id === 'string' ? body.client_id : '';
    const clientId = basic?.clientId || bodyClientId;
    const client = state.clients[clientId] || await resolveCimdClient(clientId);
    if (!client) return { error: 'Unknown OAuth client.' };

    const method = client.token_endpoint_auth_method || 'none';
    if (method === 'none') {
      if (basic || body.client_secret) return { error: 'Unexpected client authentication.' };
      return { clientId, client };
    }

    if (method === 'client_secret_basic') {
      if (!basic || (bodyClientId && bodyClientId !== clientId)) {
        return { error: 'HTTP Basic client authentication is required.' };
      }
      if (!client.client_secret_hash || !secureEqual(sha256(basic.clientSecret), client.client_secret_hash)) {
        return { error: 'Invalid OAuth client credentials.' };
      }
      return { clientId, client };
    }

    if (method === 'client_secret_post') {
      if (basic || !bodyClientId || typeof body.client_secret !== 'string') {
        return { error: 'Form client authentication is required.' };
      }
      if (!client.client_secret_hash || !secureEqual(sha256(body.client_secret), client.client_secret_hash)) {
        return { error: 'Invalid OAuth client credentials.' };
      }
      return { clientId, client };
    }

    return { error: 'Unsupported OAuth client authentication method.' };
  }

  function installRoutes(app) {
    const protectedResourceMetadata = (_req, res) => {
      res.json({
        resource,
        authorization_servers: [issuer],
        scopes_supported: supportedScopes,
        resource_documentation: `${issuer}/oauth/help`,
      });
    };
    app.get('/.well-known/oauth-protected-resource', protectedResourceMetadata);
    app.get('/.well-known/oauth-protected-resource/mcp', protectedResourceMetadata);

    app.get('/.well-known/oauth-authorization-server', (_req, res) => {
      res.json({
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        registration_endpoint: `${issuer}/oauth/register`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        registration_endpoint_auth_methods_supported: ['none'],
        client_id_metadata_document_supported: true,
        scopes_supported: supportedScopes,
      });
    });

    if (allowInsecureCimd) {
      app.get('/oauth/test-cimd-client.json', (_req, res) => {
        res.json({
          client_name: 'Cube TTS CIMD smoke-test client',
          redirect_uris: ['https://chatgpt.com/connector/oauth/cube-tts-cimd-smoke-test'],
          token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          scope: supportedScopes.join(' '),
        });
      });
    }

    app.get('/oauth/help', (_req, res) => {
      res.type('text/plain').send('Cube.bg Local TTS OAuth 2.1 endpoint for the private ChatGPT plugin.');
    });

    app.post('/oauth/register', (req, res) => {
      const body = req.body || {};
      const fail = (status, error, description) => {
        writeDcrAudit(req, body, { status, result: 'rejected', error, error_description: description });
        return oauthError(res, status, error, description);
      };
      try {
        if (!allowRegistration(req)) {
          return fail(429, 'temporarily_unavailable', 'Too many client registrations. Try again later.');
        }
        const redirectUris = Array.isArray(body.redirect_uris) ? [...new Set(body.redirect_uris)] : [];
        if (redirectUris.length === 0 || redirectUris.length > 10 || redirectUris.some((uri) => !validRedirectUri(uri))) {
          return fail(400, 'invalid_redirect_uri', 'Only approved HTTPS ChatGPT redirect URIs are accepted.');
        }
        const tokenEndpointAuthMethod = body.token_endpoint_auth_method || 'client_secret_basic';
        if (!TOKEN_ENDPOINT_AUTH_METHODS.has(tokenEndpointAuthMethod)) {
          return fail(400, 'invalid_client_metadata', 'Unsupported token_endpoint_auth_method.');
        }
        const grantTypes = body.grant_types || ['authorization_code', 'refresh_token'];
        const responseTypes = body.response_types || ['code'];
        if (!Array.isArray(grantTypes) || grantTypes.some((value) => !['authorization_code', 'refresh_token'].includes(value))) {
          return fail(400, 'invalid_client_metadata', 'Unsupported grant type.');
        }
        if (!Array.isArray(responseTypes) || responseTypes.some((value) => value !== 'code')) {
          return fail(400, 'invalid_client_metadata', 'Unsupported response type.');
        }
        const scopes = parseScopes(body.scope || supportedScopes.join(' '), supportedScopes);
        if (!scopes) {
          return fail(400, 'invalid_client_metadata', 'Unsupported or missing scope.');
        }
        const state = readState();
        const staleClientCutoff = Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000);
        for (const [storedClientId, storedClient] of Object.entries(state.clients)) {
          if (!storedClient.last_used_at && storedClient.client_id_issued_at < staleClientCutoff) {
            delete state.clients[storedClientId];
          }
        }
        if (Object.keys(state.clients).length >= MAX_STORED_CLIENTS) {
          return fail(503, 'temporarily_unavailable', 'OAuth client capacity reached.');
        }
        const clientId = `cube_${randomToken(24)}`;
        const clientSecret = tokenEndpointAuthMethod === 'none' ? null : randomToken(32);
        const client = {
          client_id: clientId,
          client_id_issued_at: Math.floor(Date.now() / 1000),
          client_name: String(body.client_name || 'ChatGPT Cube TTS').slice(0, 120),
          redirect_uris: redirectUris,
          token_endpoint_auth_method: tokenEndpointAuthMethod,
          grant_types: grantTypes,
          response_types: responseTypes,
          scope: scopes.join(' '),
        };
        if (clientSecret) client.client_secret_hash = sha256(clientSecret);
        for (const field of ['client_uri', 'logo_uri', 'tos_uri', 'policy_uri', 'software_id', 'software_version']) {
          if (typeof body[field] === 'string' && body[field].length <= 2048) client[field] = body[field];
        }
        if (Array.isArray(body.contacts)) {
          client.contacts = body.contacts.filter((value) => typeof value === 'string').slice(0, 10);
        }
        state.clients[clientId] = client;
        writeState(state);
        const registrationResponse = { ...client };
        delete registrationResponse.client_secret_hash;
        if (clientSecret) {
          registrationResponse.client_secret = clientSecret;
          registrationResponse.client_secret_expires_at = 0;
        }
        writeDcrAudit(req, body, {
          status: 201,
          result: 'registered',
          registered_client_id: clientId,
          registered_token_endpoint_auth_method: tokenEndpointAuthMethod,
          client_secret_returned: Boolean(clientSecret),
        });
        res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
        return res.status(201).json(registrationResponse);
      } catch (error) {
        return fail(
          500,
          'server_error',
          `Registration failed: ${error instanceof Error ? error.message : 'unknown server error'}`,
        );
      }
    });

    app.get('/oauth/authorize', async (req, res) => {
      const params = {
        response_type: req.query.response_type,
        client_id: req.query.client_id,
        redirect_uri: req.query.redirect_uri,
        scope: req.query.scope,
        state: req.query.state,
        code_challenge: req.query.code_challenge,
        code_challenge_method: req.query.code_challenge_method,
        resource: req.query.resource,
      };
      const validation = await validateAuthorizationRequest(params);
      if (validation.error) return res.status(400).type('text/plain').send(validation.error);
      res.set({
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'X-Frame-Options': 'DENY',
      });
      return res.type('html').send(authorizationPage(params));
    });

    app.post('/oauth/authorize', express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
      const params = {
        response_type: req.body.response_type,
        client_id: req.body.client_id,
        redirect_uri: req.body.redirect_uri,
        scope: req.body.scope,
        state: req.body.state,
        code_challenge: req.body.code_challenge,
        code_challenge_method: req.body.code_challenge_method,
        resource: req.body.resource,
      };
      const validation = await validateAuthorizationRequest(params);
      if (validation.error) return res.status(400).type('text/plain').send(validation.error);
      if (blockedLogin(req)) return res.status(429).type('text/plain').send('Too many failed login attempts. Try again later.');
      if (!oauthPassword || !secureEqual(req.body.password || '', oauthPassword)) {
        recordFailedLogin(req);
        res.set({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
        return res.status(401).type('html').send(authorizationPage(params, 'Невалидна парола.'));
      }
      clearFailedLogin(req);
      const state = readState();
      const code = randomToken();
      state.authorization_codes[sha256(code)] = {
        client_id: params.client_id,
        redirect_uri: params.redirect_uri,
        scope: validation.scopes.join(' '),
        resource,
        code_challenge: params.code_challenge || null,
        issued_at: Date.now(),
        expires_at: Date.now() + CODE_TTL_MS,
      };
      writeState(state);
      const destination = new URL(params.redirect_uri);
      destination.searchParams.set('code', code);
      if (params.state) destination.searchParams.set('state', params.state);
      return res.redirect(303, destination.toString());
    });

    app.post('/oauth/token', express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const body = req.body || {};
      const fail = (status, error, description, details = {}) => {
        writeTokenAudit(req, body, {
          status,
          result: 'rejected',
          error,
          error_description: description,
          ...details,
        });
        return oauthError(res, status, error, description);
      };
      if (body.grant_type === 'authorization_code') {
        let state = readState();
        const authenticatedClient = await authenticateTokenClient(req, body, state);
        // Re-read after asynchronous metadata lookup to avoid stale token/code state.
        state = readState();
        if (authenticatedClient.error) {
          return fail(401, 'invalid_client', authenticatedClient.error);
        }
        const codeKey = sha256(body.code || '');
        const authorizationCode = state.authorization_codes[codeKey];
        if (!authorizationCode) {
          return fail(400, 'invalid_grant', 'Authorization code is invalid or expired.');
        }
        if (authorizationCode.client_id !== authenticatedClient.clientId
          || authorizationCode.redirect_uri !== body.redirect_uri
          || authorizationCode.resource !== body.resource) {
          return fail(400, 'invalid_grant', 'Authorization code context does not match.', {
            client_matches: authorizationCode.client_id === authenticatedClient.clientId,
            redirect_uri_matches: authorizationCode.redirect_uri === body.redirect_uri,
            resource_matches: authorizationCode.resource === body.resource,
            expected_resource: authorizationCode.resource,
          });
        }
        if (authorizationCode.code_challenge) {
          if (!body.code_verifier || sha256Base64Url(body.code_verifier) !== authorizationCode.code_challenge) {
            return fail(400, 'invalid_grant', 'PKCE verification failed.');
          }
        } else if (authenticatedClient.client.token_endpoint_auth_method === 'none') {
          return fail(400, 'invalid_grant', 'PKCE is required for public OAuth clients.');
        }
        delete state.authorization_codes[codeKey];
        const scopes = authorizationCode.scope.split(' ');
        const tokens = issueTokens(state, { clientId: authenticatedClient.clientId, scopes });
        writeState(state);
        writeTokenAudit(req, body, {
          status: 200,
          result: 'token_issued',
          registered_token_endpoint_auth_method: authenticatedClient.client.token_endpoint_auth_method,
          issued_scope: scopes.join(' '),
        });
        return res.json(tokens);
      }

      if (body.grant_type === 'refresh_token') {
        let state = readState();
        const authenticatedClient = await authenticateTokenClient(req, body, state);
        // Re-read after asynchronous metadata lookup to avoid stale token/code state.
        state = readState();
        if (authenticatedClient.error) {
          return fail(401, 'invalid_client', authenticatedClient.error);
        }
        const refreshKey = sha256(body.refresh_token || '');
        const refreshToken = state.refresh_tokens[refreshKey];
        if (!refreshToken || refreshToken.client_id !== authenticatedClient.clientId || refreshToken.resource !== body.resource) {
          return fail(400, 'invalid_grant', 'Refresh token is invalid or expired.');
        }
        delete state.refresh_tokens[refreshKey];
        const scopes = refreshToken.scope.split(' ');
        const tokens = issueTokens(state, { clientId: authenticatedClient.clientId, scopes });
        writeState(state);
        writeTokenAudit(req, body, {
          status: 200,
          result: 'refresh_rotated',
          registered_token_endpoint_auth_method: authenticatedClient.client.token_endpoint_auth_method,
          issued_scope: scopes.join(' '),
        });
        return res.json(tokens);
      }

      return fail(400, 'unsupported_grant_type', 'Supported grants: authorization_code and refresh_token.');
    });

    app.post('/oauth/revoke', express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
      const state = readState();
      const key = sha256(req.body.token || '');
      delete state.access_tokens[key];
      delete state.refresh_tokens[key];
      writeState(state);
      res.status(200).send('');
    });
  }

  function verifyBearer(value) {
    if (!value) return null;
    if (adminToken && secureEqual(value, adminToken)) {
      return { kind: 'admin', client_id: 'cube-admin', scopes: supportedScopes, resource };
    }
    const state = readState();
    const access = state.access_tokens[sha256(value)];
    if (!access || access.resource !== resource || access.expires_at <= Date.now()) return null;
    const scopes = access.scope.split(' ').filter(Boolean);
    if (!supportedScopes.every((scope) => scopes.includes(scope))) return null;
    return { kind: 'oauth', client_id: access.client_id, scopes, resource };
  }

  function challengeHeader(error = 'invalid_token', description = 'Authentication is required') {
    const metadata = `${issuer}/.well-known/oauth-protected-resource`;
    return `Bearer resource_metadata="${metadata}", scope="${supportedScopes.join(' ')}", error="${error}", error_description="${description}"`;
  }

  const publicDiscoveryMethods = new Set([
    'initialize',
    'notifications/initialized',
    'ping',
    'tools/list',
    'resources/list',
    'resources/templates/list',
    'prompts/list',
  ]);

  function authenticateMcpRequest(req, res, next) {
    const authorization = String(req.headers.authorization || '');
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    const identity = verifyBearer(match?.[1]);
    if (identity) {
      req.cubeAuth = identity;
      return next();
    }

    const method = typeof req.body?.method === 'string' ? req.body.method : '';
    if (publicDiscoveryMethods.has(method)) return next();

    const challenge = challengeHeader(
      'insufficient_scope',
      'Connect Cube.bg Local TTS to continue',
    );
    res.set('WWW-Authenticate', challenge);

    if (method === 'tools/call') {
      return res.status(200).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        result: {
          content: [{
            type: 'text',
            text: 'Authentication required: connect Cube.bg Local TTS before calling this tool.',
          }],
          _meta: {
            'mcp/www_authenticate': [challenge],
          },
          isError: true,
        },
      });
    }

    return res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized' },
      id: req.body?.id ?? null,
    });
  }

  return {
    installRoutes,
    authenticateMcpRequest,
    challengeHeader,
    securitySchemes: [{ type: 'oauth2', scopes: supportedScopes }],
  };
}
