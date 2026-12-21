export interface OAuthPublicConfig {
  clientId: string;
  workerUrl: string;
  scope: 'gist';
  configured: boolean;
}

const pendingKey = 'hb_github_oauth_pending_v1';
const maxAge = 15 * 60_000;
const disabled: OAuthPublicConfig = { clientId: '', workerUrl: '', scope: 'gist', configured: false };

interface PendingLogin {
  clientId: string;
  workerUrl: string;
  state: string;
  codeVerifier: string;
  redirectUri: string;
  mergeGuest: boolean;
  preservedSearch: string;
  preservedHash: string;
  createdAt: number;
}

async function request(url: string, init: RequestInit = {}) {
  return fetch(url, {
    cache: 'no-store', credentials: 'omit', redirect: 'error',
    signal: AbortSignal.timeout(15_000), ...init,
  });
}

export async function fetchOAuthConfig(): Promise<OAuthPublicConfig> {
  let clientId = import.meta.env.VITE_GITHUB_CLIENT_ID?.trim();
  let workerUrl = import.meta.env.VITE_OAUTH_WORKER_URL?.trim();
  try {
    if (!workerUrl) {
      const res = await request(`./oauth-config.json?t=${Date.now()}`);
      if (!res.ok) return disabled;
      const file = await res.json();
      workerUrl = file.workerUrl?.trim();
      clientId ||= file.clientId?.trim();
    }
    if (!workerUrl) return disabled;
    const url = new URL(workerUrl);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return disabled;
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return disabled;
    workerUrl = url.origin;
    if (!clientId) {
      const res = await request(`${workerUrl}/api/oauth/config`);
      if (!res.ok) return disabled;
      const data = await res.json();
      if (!data.ok || data.scope !== 'gist') return disabled;
      clientId = data.clientId?.trim();
    }
    if (!clientId) return disabled;
    return { clientId, workerUrl, scope: 'gist', configured: true };
  } catch {
    // Offline visitors should still be able to take an exam.
    return disabled;
  }
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function extractOAuthParamsFromSearch(search: string) {
  const query = new URLSearchParams(search);
  const code = query.get('code');
  const state = query.get('state');
  const error = query.get('error');
  const errorDescription = query.get('error_description');
  for (const key of ['code', 'state', 'error', 'error_description']) query.delete(key);
  return { code, state, error, errorDescription, cleanedSearch: query.size ? '?' + query : '' };
}

export async function createOAuthAuthorizeRequest(config: OAuthPublicConfig, mergeGuest: boolean) {
  if (!config.configured) throw new Error('本站尚未配置 GitHub 登录。');
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const codeVerifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  const { origin, pathname, search, hash: preservedHash } = window.location;
  const redirectUri = origin + pathname;
  const pending: PendingLogin = {
    clientId: config.clientId, workerUrl: config.workerUrl, state, codeVerifier, redirectUri,
    mergeGuest, preservedSearch: extractOAuthParamsFromSearch(search).cleanedSearch,
    preservedHash, createdAt: Date.now(),
  };
  sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  const query = new URLSearchParams({
    client_id: config.clientId, redirect_uri: redirectUri, scope: 'gist', state,
    code_challenge: base64url(new Uint8Array(hash)), code_challenge_method: 'S256',
  });
  return `https://github.com/login/oauth/authorize?${query}`;
}

export async function beginGitHubOAuthLogin(config: OAuthPublicConfig, mergeGuest: boolean) {
  window.location.assign(await createOAuthAuthorizeRequest(config, mergeGuest));
}

// Consume the one-time state and scrub the URL before awaiting any network I/O.
export async function completeGitHubOAuthCallback(
  configPromise: OAuthPublicConfig | Promise<OAuthPublicConfig>,
  params = extractOAuthParamsFromSearch(window.location.search)
) {
  const { origin, pathname, hash } = window.location;
  const clean = (search: string, fragment: string) =>
    window.history.replaceState(window.history.state, '', origin + pathname + search + fragment);
  clean(params.cleanedSearch, hash);
  let pending: PendingLogin | undefined;
  try {
    const raw = sessionStorage.getItem(pendingKey);
    sessionStorage.removeItem(pendingKey);
    if (raw) pending = JSON.parse(raw);
  } catch {
    throw new Error('无法读取登录状态，请允许本页使用浏览器存储后重试。');
  }
  const age = pending ? Date.now() - pending.createdAt : NaN;
  if (!pending || !params.state || pending.state !== params.state ||
      pending.redirectUri !== origin + pathname || !Number.isFinite(age) || age < 0 || age > maxAge) {
    throw new Error('GitHub 登录状态校验失败或已过期，请在原标签页重新登录。');
  }
  const search = new URLSearchParams(pending.preservedSearch);
  new URLSearchParams(params.cleanedSearch).forEach((value, key) => search.set(key, value));
  clean(search.size ? '?' + search : '', hash || pending.preservedHash);
  if (params.error === 'access_denied') throw new Error('已取消 GitHub 授权，当前进度未变。');
  if (params.error || !params.code) throw new Error('GitHub 授权未完成，请重试。');

  const config = await configPromise;
  if (!config.configured || config.clientId !== pending.clientId || config.workerUrl !== pending.workerUrl) {
    throw new Error('登录配置缺失或已变化，请刷新后重试。');
  }
  const exchange = await request(`${config.workerUrl}/api/oauth/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: params.code, redirect_uri: pending.redirectUri, code_verifier: pending.codeVerifier,
    }),
  });
  if (!exchange.ok) {
    const failure = await exchange.json().catch(() => null);
    switch (failure?.error) {
      case 'bad_verification_code':
        throw new Error('GitHub 授权码无效或已过期，请重新点击登录。');
      case 'incorrect_client_credentials':
        throw new Error('本站 GitHub 应用凭据配置异常，请联系站长。');
      case 'redirect_uri_mismatch':
        throw new Error('GitHub 回调地址不匹配，请从本站首页重新登录。');
      case 'unverified_user_email':
        throw new Error('请先在 GitHub 验证主邮箱，再重新登录。');
      case 'unexpected_scope':
        throw new Error('请检查 GitHub 授权范围，本站只需要 gist 权限。');
      case 'upstream_unreachable':
        throw new Error('登录服务暂时无法连接 GitHub，请稍后重试。');
      default:
        throw new Error(`GitHub 登录服务异常（HTTP ${exchange.status}），请稍后再试。`);
    }
  }
  const data = await exchange.json();
  const accessToken: string = data.access_token;
  if (typeof accessToken !== 'string' || !accessToken || data.scope !== 'gist') {
    throw new Error('GitHub 授权权限不匹配，请重新授权 gist。');
  }
  const res = await request('https://api.github.com/user', {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error('获取 GitHub 账号失败，请重新授权。');
  const user = await res.json();
  if (!user.login || !Number.isSafeInteger(user.id) || user.id <= 0) {
    throw new Error('GitHub 账号信息不完整，请重新登录。');
  }
  return {
    accessToken, githubId: user.id as number, userId: user.login as string,
    displayName: (user.name?.trim() || user.login) as string,
    avatarUrl: user.avatar_url as string | undefined || undefined,
    mergeGuest: pending.mergeGuest === true,
  };
}
