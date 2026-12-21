/**
 * Stateless GitHub OAuth Token Exchange Relay for Human Benchmark (GitHub Pages).
 *
 * Security properties:
 * - Zero database / KV / logs: never stores or logs user OAuth codes or access tokens.
 * - Strict Origin whitelist via ALLOWED_ORIGINS.
 * - Keeps GITHUB_CLIENT_SECRET strictly inside Cloudflare Worker Secrets.
 * - Forwards PKCE code_verifier to GitHub OAuth endpoint.
 */

function normalizeOrigin(value) {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '')
    .toLowerCase();
}

function parseAllowedOrigins(raw) {
  return String(raw || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
}

function buildCorsHeaders(requestOrigin, allowedOrigins) {
  const normalized = normalizeOrigin(requestOrigin);
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (normalized && allowedOrigins.includes(normalized)) {
    headers['Access-Control-Allow-Origin'] = requestOrigin.trim().replace(/\/+$/, '');
  }
  return headers;
}

function jsonResponse(body, status, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

export default {
  async fetch(request, env) {
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    const requestOrigin = request.headers.get('Origin') || '';
    const normalizedOrigin = normalizeOrigin(requestOrigin);
    const isOriginAllowed = Boolean(normalizedOrigin && allowedOrigins.includes(normalizedOrigin));
    const corsHeaders = buildCorsHeaders(requestOrigin, allowedOrigins);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      if (!isOriginAllowed) {
        return jsonResponse({ error: 'origin_not_allowed' }, 403, corsHeaders);
      }
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/api/oauth/config')) {
      const configured = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
      return jsonResponse(
        {
          ok: configured,
          clientId: env.GITHUB_CLIENT_ID || null,
          scope: 'gist',
        },
        200,
        corsHeaders
      );
    }

    if (request.method === 'POST' && url.pathname === '/api/oauth/exchange') {
      if (!isOriginAllowed) {
        return jsonResponse(
          {
            error: 'origin_not_allowed',
            message: '当前页面域名未在 OAuth Worker 的 ALLOWED_ORIGINS 白名单中。',
          },
          403,
          corsHeaders
        );
      }

      if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
        return jsonResponse(
          {
            error: 'worker_unconfigured',
            message: 'OAuth Worker 尚未配置 GITHUB_CLIENT_ID 或 GITHUB_CLIENT_SECRET。',
          },
          500,
          corsHeaders
        );
      }

      if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') {
        return jsonResponse({ error: 'expected_json' }, 415, corsHeaders);
      }
      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse(
          { error: 'invalid_json', message: '请求体不是有效的 JSON。' },
          400,
          corsHeaders
        );
      }

      const code = typeof payload?.code === 'string' ? payload.code.trim() : '';
      const redirectUri =
        typeof payload?.redirect_uri === 'string' ? payload.redirect_uri.trim() : '';
      const codeVerifier =
        typeof payload?.code_verifier === 'string' ? payload.code_verifier.trim() : '';

      if (!code) {
        return jsonResponse(
          { error: 'missing_code', message: '缺少 GitHub OAuth 授权码 code。' },
          400,
          corsHeaders
        );
      }

      if (redirectUri !== normalizedOrigin + env.CALLBACK_PATH) {
        return jsonResponse({ error: 'redirect_uri_mismatch' }, 400, corsHeaders);
      }
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
        return jsonResponse({ error: 'invalid_code_verifier' }, 400, corsHeaders);
      }
      const exchangeBody = {
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      };

      let ghRes;
      try {
        ghRes = await fetch('https://github.com/login/oauth/access_token', {
          method: 'POST',
          // This Worker's compatibility date predates fetch_redirect_error.
          // Do not follow redirects: the POST body contains the client secret.
          redirect: 'manual',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': 'Human-Benchmark-OAuth-Relay/1.0',
          },
          body: JSON.stringify(exchangeBody),
        });
      } catch {
        return jsonResponse(
          { error: 'upstream_unreachable', message: '连接 GitHub OAuth 服务失败，请稍后重试。' },
          502,
          corsHeaders
        );
      }

      if (ghRes.status >= 300 && ghRes.status < 400) {
        return jsonResponse({ error: 'upstream_redirect' }, 502, corsHeaders);
      }

      let ghData;
      try {
        ghData = await ghRes.json();
      } catch {
        return jsonResponse(
          { error: 'upstream_invalid_response', message: 'GitHub OAuth 返回格式异常。' },
          502,
          corsHeaders
        );
      }

      if (!ghRes.ok || ghData?.error || !ghData?.access_token) {
        // Never forward upstream error descriptions, request values or refresh tokens.
        const known = ['bad_verification_code', 'incorrect_client_credentials',
          'redirect_uri_mismatch', 'unverified_user_email'];
        const error = known.includes(ghData?.error) ? ghData.error : 'oauth_exchange_failed';
        return jsonResponse({ error }, ghRes.status >= 500 ? 502 : 400, corsHeaders);
      }
      if (ghData.scope !== 'gist') {
        return jsonResponse({ error: 'unexpected_scope' }, 403, corsHeaders);
      }

      return jsonResponse(
        {
          access_token: ghData.access_token,
          token_type: ghData.token_type || 'bearer',
          scope: ghData.scope || '',
        },
        200,
        corsHeaders
      );
    }

    return jsonResponse({ error: 'not_found' }, 404, corsHeaders);
  },
};
