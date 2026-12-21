import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  completeGitHubOAuthCallback, createOAuthAuthorizeRequest, extractOAuthParamsFromSearch,
  fetchOAuthConfig, type OAuthPublicConfig,
} from '../engine/githubOAuth';

const config: OAuthPublicConfig = {
  clientId: 'demo', workerUrl: 'https://relay.example.com', scope: 'gist', configured: true,
};
const site = 'https://brunch-life.github.io/human_benchmark/';
const storage = new Map<string, string>();
const key = 'hb_github_oauth_pending_v1';
const network = vi.fn<typeof fetch>();
const replaceState = vi.fn();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => storage.get(k),
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  vi.stubGlobal('window', {
    location: new URL(site + '?seed=ROBOT-9#report'),
    history: { replaceState, state: null },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function start(merge = true) {
  const url = new URL(await createOAuthAuthorizeRequest(config, merge));
  const pending = JSON.parse(storage.get(key)!);
  const callback = extractOAuthParamsFromSearch(`?code=example&state=${pending.state}`);
  return { url, pending, callback };
}

describe('GitHub OAuth', () => {
  it('requests gist only with a clean redirect, independent state and S256 PKCE', async () => {
    const { url, pending } = await start();
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'demo', scope: 'gist', redirect_uri: site, state: pending.state,
      code_challenge_method: 'S256',
    });
    for (const value of [pending.codeVerifier, pending.state, url.searchParams.get('code_challenge')]) {
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(url.href).not.toContain(pending.codeVerifier);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.codeVerifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    expect(url.searchParams.get('code_challenge')).toBe(challenge);
    expect((await start()).pending.state).not.toBe(pending.state);
  });

  it('strips OAuth fields only', () => {
    expect(extractOAuthParamsFromSearch('?code=abc&state=xyz&seed=LAB-2026&error=x&error_description=y'))
      .toEqual({ code: 'abc', state: 'xyz', error: 'x', errorDescription: 'y', cleanedSearch: '?seed=LAB-2026' });
  });

  it.each(['missing', 'mismatch', 'expired', 'changed relay'])('blocks %s before exchange', async reason => {
    const { pending, callback } = await start();
    if (reason === 'missing') storage.clear();
    if (reason === 'mismatch') callback.state = 'wrong';
    if (reason === 'expired') storage.set(key, JSON.stringify({ ...pending, createdAt: Date.now() - 901_000 }));
    const cfg = reason === 'changed relay' ? { ...config, workerUrl: 'https://different.example' } : config;
    await expect(completeGitHubOAuthCallback(cfg, callback)).rejects.toThrow(/校验失败|配置缺失/);
    expect(storage.has(key)).toBe(false);
    expect(network).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledWith(null, '', site + '#report');
  });

  it('restores the missing seed on denial without displaying untrusted error text', async () => {
    const { callback } = await start();
    window.location.href = site;
    await expect(completeGitHubOAuthCallback(config, { ...callback, code: null, error: 'access_denied' }))
      .rejects.toThrow('取消');
    expect(replaceState).toHaveBeenLastCalledWith(null, '', site + '?seed=ROBOT-9#report');
    expect(network).not.toHaveBeenCalled();
  });

  it('exchanges once, fetches the authenticated user, and preserves opt-out', async () => {
    const { pending, callback } = await start(false);
    network.mockResolvedValueOnce(Response.json({ access_token: 'test-bearer', scope: 'gist' }))
      .mockResolvedValueOnce(Response.json({
        id: 19, login: 'Ada', name: ' Ada Li ', avatar_url: 'https://avatars.githubusercontent.com/u/19',
      }));
    const result = completeGitHubOAuthCallback(config, callback);
    expect(storage.has(key)).toBe(false);
    await expect(result).resolves.toEqual({
      accessToken: 'test-bearer', githubId: 19, userId: 'Ada', displayName: 'Ada Li',
      avatarUrl: 'https://avatars.githubusercontent.com/u/19', mergeGuest: false,
    });
    await expect(completeGitHubOAuthCallback(config, callback)).rejects.toThrow('校验失败');
    expect(network).toHaveBeenCalledTimes(2);
    const [[exchange, init], [user, info]] = network.mock.calls;
    expect(exchange).toBe(config.workerUrl + '/api/oauth/exchange');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      code: 'example', code_verifier: pending.codeVerifier, redirect_uri: site,
    });
    expect(user).toBe('https://api.github.com/user');
    expect(info?.headers).toMatchObject({ Authorization: 'Bearer test-bearer' });
  });

  it.each([
    [502, 'upstream_unreachable', '登录服务暂时无法连接 GitHub'],
    [400, 'incorrect_client_credentials', '应用凭据配置异常'],
    [400, 'bad_verification_code', '授权码无效或已过期'],
    [400, 'redirect_uri_mismatch', '回调地址不匹配'],
    [400, 'unverified_user_email', '验证主邮箱'],
  ] as const)('distinguishes %i %s without exposing upstream text', async (status, error, message) => {
    const { callback } = await start();
    network.mockResolvedValueOnce(Response.json({ error, message: 'do not echo' }, { status }));
    await expect(completeGitHubOAuthCallback(config, callback)).rejects.toThrow(message);
    expect(network).toHaveBeenCalledTimes(1);
    expect(storage.has(key)).toBe(false);
  });

  it('keeps unconfigured sites usable, and resolves a client id from a configured Worker', async () => {
    vi.stubEnv('VITE_GITHUB_CLIENT_ID', '');
    vi.stubEnv('VITE_OAUTH_WORKER_URL', '');
    network.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ workerUrl: config.workerUrl }))
      .mockResolvedValueOnce(Response.json({ ok: true, clientId: 'demo', scope: 'gist' }));
    expect((await fetchOAuthConfig()).configured).toBe(false);
    expect(await fetchOAuthConfig()).toEqual(config);
    expect(network.mock.calls[2][0]).toBe(config.workerUrl + '/api/oauth/config');
  });

  it('honors build overrides but rejects non-local HTTP Workers', async () => {
    vi.stubEnv('VITE_GITHUB_CLIENT_ID', config.clientId);
    vi.stubEnv('VITE_OAUTH_WORKER_URL', config.workerUrl + '/');
    expect(await fetchOAuthConfig()).toEqual(config);
    vi.stubEnv('VITE_OAUTH_WORKER_URL', 'http://relay.example.com');
    expect((await fetchOAuthConfig()).configured).toBe(false);
    expect(network).not.toHaveBeenCalled();
  });
});
