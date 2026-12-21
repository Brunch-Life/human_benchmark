import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const site = new URL('https://brunch-life.github.io/human_benchmark/');
const worker = new URL('../workers/github-oauth/', import.meta.url);
const config = new URL('../public/oauth-config.json', import.meta.url);
const { stdin, stdout } = process;
const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, ...env } = process.env;
const cli = ['--yes', 'wrangler@4.176.0'];

async function ask(label, hidden = false) {
  if (!stdin.isTTY) throw new Error('请使用交互式终端，或提供所需环境变量。');
  stdout.write(label);
  const output = hidden ? new Writable({ write(_data, _encoding, done) { done(); } }) : stdout;
  const rl = createInterface({ input: stdin, output, terminal: true, historySize: 0 });
  try {
    return (await rl.question('')).trim();
  } finally {
    rl.close();
    if (hidden) stdout.write('\n');
  }
}

function wrangler(args, options = {}) {
  const result = spawnSync('npx', [...cli, ...args], {
    cwd: worker, env: { ...env, NO_COLOR: '1' }, encoding: 'utf8', stdio: 'inherit', ...options,
  });
  if (result.status !== 0) throw new Error(`wrangler ${args.join(' ')} 失败，请检查网络及 Cloudflare 权限。`);
  return result.stdout;
}

async function deploy() {
  console.log(`在 https://github.com/settings/applications/new 注册 OAuth App：
Application name: Human Benchmark
Homepage URL: ${site.href}
Redirect URIs → Redirect URI（回调地址，与上面相同）: ${site.href}
不需要额外添加 URI，不勾选 Allow wildcard matching 和 Enable Device Flow。
本命令会部署 human-benchmark-oauth 并更新其 Worker Secrets，不会推送 Git。`);
  const clientId = GITHUB_CLIENT_ID?.trim() || await ask('Client ID: ');
  const secret = GITHUB_CLIENT_SECRET?.trim() || await ask('Client Secret（隐藏输入）: ', true);
  if (!/^[A-Za-z0-9_]{10,32}$/.test(clientId) || !secret || clientId === secret) {
    throw new Error('请核对 OAuth App 的 Client ID 和 Client Secret，勿输入 PAT。');
  }
  try {
    wrangler(['whoami', '--json'], { stdio: 'ignore' });
  } catch {
    wrangler(['login', '--scopes', 'account:read', 'user:read', 'workers_scripts:write', '--use-keyring']);
    wrangler(['whoami', '--json'], { stdio: 'ignore' });
  }
  wrangler(['deploy']);
  const workerUrl = 'https://hb-oauth.brunch-life.com';

  // One update, not two deployments with temporarily mismatched credentials.
  wrangler(['secret', 'bulk'], {
    stdio: ['pipe', 'ignore', 'ignore'],
    input: JSON.stringify({ GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: secret }),
  });
  for (let i = 0; i < 6; i++) {
    try {
      const res = await fetch(`${workerUrl}/api/oauth/config`, {
        headers: { Origin: site.origin }, redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      const info = await res.json();
      if (res.ok && res.headers.get('access-control-allow-origin') === site.origin &&
          info.ok && info.clientId === clientId && info.scope === 'gist') {
        writeFileSync(config, JSON.stringify({ clientId, workerUrl, scope: 'gist' }, null, 2) + '\n');
        console.log('已验证 Worker 配置与跨域响应。将 public/oauth-config.json 与前端改动一起发布到 Pages，再实测授权。');
        return;
      }
    } catch {
      // New custom domains and secret versions can take a moment to propagate.
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Worker 已部署但配置探测未通过，未写公开配置，请检查 自定义域名及 CORS。');
}

deploy().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
