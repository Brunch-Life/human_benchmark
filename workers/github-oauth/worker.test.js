import { afterEach, expect, it, vi } from 'vitest';
import relay from './src/index.js';

const origin = 'https://brunch-life.github.io';
const env = {
  ALLOWED_ORIGINS: origin, CALLBACK_PATH: '/human_benchmark/',
  GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-only-secret',
};
const exchange = 'https://worker.example/api/oauth/exchange';
const payload = { code: 'sample', code_verifier: 'x'.repeat(43), redirect_uri: origin + env.CALLBACK_PATH };
const post = (body, from = origin) => relay.fetch(new Request(exchange, {
  method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}), env);

afterEach(() => vi.unstubAllGlobals());

it('exposes only public settings with no-store and a specific allowed origin', async () => {
  const res = await relay.fetch(new Request('https://worker.example/api/oauth/config', {
    headers: { Origin: origin },
  }), env);
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
  expect(await res.json()).toEqual({ ok: true, clientId: env.GITHUB_CLIENT_ID, scope: 'gist' });
});

it('rejects a foreign origin, wrong Pages project and missing PKCE without calling GitHub', async () => {
  const upstream = vi.fn();
  vi.stubGlobal('fetch', upstream);
  expect((await post(payload, 'https://example.com')).status).toBe(403);
  expect((await post({ ...payload, redirect_uri: origin + '/other/' })).status).toBe(400);
  expect((await post({ ...payload, code_verifier: '' })).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});

it('forwards the verifier and secret only to GitHub, never returns refresh tokens or extra scopes', async () => {
  const upstream = vi.fn()
    .mockResolvedValueOnce(Response.json({ access_token: 'sample', scope: 'gist', refresh_token: 'omit' }))
    .mockResolvedValueOnce(Response.json({ access_token: 'not-authorized', scope: 'repo,gist' }));
  vi.stubGlobal('fetch', upstream);
  expect(await (await post(payload)).json()).toEqual({ access_token: 'sample', token_type: 'bearer', scope: 'gist' });
  const [url, init] = upstream.mock.calls[0];
  expect(url).toBe('https://github.com/login/oauth/access_token');
  expect(JSON.parse(init.body)).toEqual({ ...payload, client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET });
  expect((await post(payload)).status).toBe(403);
});

it('uses manual redirects on workerd and refuses to forward credentials on a 307', async () => {
  const upstream = vi.fn().mockResolvedValueOnce(new Response(null, {
    status: 307, headers: { Location: 'https://elsewhere.invalid/' },
  }));
  vi.stubGlobal('fetch', upstream);
  const res = await post(payload);
  expect(upstream.mock.calls[0][1].redirect).toBe('manual');
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'upstream_redirect' });
});

it('returns only allowlisted error codes without echoing credentials or upstream text', async () => {
  const upstream = vi.fn().mockResolvedValueOnce(Response.json({
    error: 'bad_verification_code', error_description: 'do not return this',
  })).mockResolvedValueOnce(Response.json({ error: 'do not return this' }));
  vi.stubGlobal('fetch', upstream);
  expect(await (await post(payload)).json()).toEqual({ error: 'bad_verification_code' });
  expect(await (await post(payload)).json()).toEqual({ error: 'oauth_exchange_failed' });
});
