import type { FullProfileArchive } from '../types/benchmark';

// Ambient minimal types for File System Access API (not present in all TS DOM libs)
export interface LocalWritableStream {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

export interface LocalFileHandle {
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<LocalWritableStream>;
}

interface PickerWindow extends Window {
  showSaveFilePicker?: (opts?: {
    suggestedName?: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<LocalFileHandle>;
  showOpenFilePicker?: (opts?: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<LocalFileHandle[]>;
}

export function sanitizeUserId(userId: string): string {
  return (
    userId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'phd_user'
  );
}

export function getGistArchiveFilename(userId: string): string {
  return `human_benchmark_phd_archive_${sanitizeUserId(userId)}.json`;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
}

interface GistFileMeta {
  filename: string;
  content?: string;
  raw_url?: string;
  truncated?: boolean;
}

interface GistResponse {
  public: boolean;
  id: string;
  description: string;
  updated_at: string;
  files: Record<string, GistFileMeta>;
}

async function github<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`https://api.github.com/gists${path}`, {
    ...init, headers: githubHeaders(token), cache: 'no-store', redirect: 'error',
    credentials: 'omit', signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401) throw new Error('GitHub 登录已失效，请重新授权后再同步。');
  if (!res.ok) throw new Error(`GitHub Gist 请求失败（${res.status}），请检查授权或稍后重试。`);
  return res.json();
}

async function getArchiveFile(token: string, gistId: string, filename: string) {
  const gist = await github<GistResponse>(token, '/' + encodeURIComponent(gistId));
  if (gist.public !== false) throw new Error('此 Gist 不是 Secret Gist，已停止同步。');
  const file = gist.files?.[filename];
  if (!file) throw new Error('未找到匹配的云端档案文件，已停止同步。');
  return file;
}

export async function connectOrCreateCloudGist(
  token: string,
  userId: string,
  fallbackArchive: FullProfileArchive
): Promise<{ gistId: string; remoteArchive: FullProfileArchive | null; createdNew: boolean }> {
  const filename = getGistArchiveFilename(userId);
  // Only search the authenticated user's unlisted Gists. Never treat a failed
  // read as an empty archive, or create duplicates if the first page is full.
  for (let page = 1; ; page++) {
    const list = await github<GistResponse[]>(token, `?per_page=100&page=${page}`);
    const found = list.find(g => g.public === false && g.files?.[filename]);
    if (found) {
      const remoteArchive = await pullArchiveFromCloudGist(token, found.id, userId);
      return { gistId: found.id, remoteArchive, createdNew: false };
    }
    if (list.length < 100) break;
  }

  const created = await github<GistResponse>(token, '', {
    method: 'POST',
    body: JSON.stringify({
      description: `Human Benchmark PhD Longitudinal Archive (${sanitizeUserId(userId)})`,
      public: false,
      files: { [filename]: { content: JSON.stringify(fallbackArchive, null, 2) } },
    }),
  });
  if (!created.id || created.public !== false) throw new Error('未能确认 Secret Gist 的创建结果。');
  return { gistId: created.id, remoteArchive: null, createdNew: true };
}

export async function pushArchiveToCloudGist(
  token: string,
  gistId: string,
  userId: string,
  archive: FullProfileArchive
): Promise<{ updatedAt: string }> {
  const filename = getGistArchiveFilename(userId);
  // The owner can change visibility after login, including on legacy PAT sessions.
  await getArchiveFile(token, gistId, filename);
  const updated = await github<GistResponse>(token, '/' + encodeURIComponent(gistId), {
    method: 'PATCH',
    body: JSON.stringify({ files: { [filename]: { content: JSON.stringify(archive, null, 2) } } }),
  });
  return { updatedAt: updated.updated_at || new Date().toISOString() };
}

export async function pullArchiveFromCloudGist(
  token: string,
  gistId: string,
  userId: string
): Promise<FullProfileArchive> {
  const file = await getArchiveFile(token, gistId, getGistArchiveFilename(userId));
  let text = file.content;
  if (file.truncated || !text) {
    if (!file.raw_url || new URL(file.raw_url).origin !== 'https://gist.githubusercontent.com') {
      throw new Error('无法取得完整的云端档案。');
    }
    // Secret Gist raw links are readable without forwarding the GitHub bearer.
    const raw = await fetch(file.raw_url, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    if (!raw.ok) throw new Error('下载完整云端档案失败。');
    text = await raw.text();
  }
  try {
    const archive = JSON.parse(text);
    if (!archive?.nodeStates || typeof archive.nodeStates !== 'object' || Array.isArray(archive.nodeStates)) {
      throw new Error();
    }
    return archive;
  } catch {
    throw new Error('云端档案格式异常，已停止同步，不会覆盖原文件。');
  }
}

// ==================== Local Disk File Auto-Sync ====================

export function isFileSystemSyncSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as PickerWindow;
  return typeof w.showSaveFilePicker === 'function' && typeof w.showOpenFilePicker === 'function';
}

export async function createNewSyncFileHandle(
  suggestedName = 'my_phd_profile.json'
): Promise<LocalFileHandle | null> {
  const w = window as PickerWindow;
  if (!w.showSaveFilePicker) return null;
  try {
    return await w.showSaveFilePicker({
      suggestedName,
      types: [{ description: 'JSON Archive', accept: { 'application/json': ['.json'] } }],
    });
  } catch {
    return null;
  }
}

export async function openExistingSyncFileHandle(): Promise<{
  handle: LocalFileHandle;
  text: string;
} | null> {
  const w = window as PickerWindow;
  if (!w.showOpenFilePicker) return null;
  try {
    const handles = await w.showOpenFilePicker({
      multiple: false,
      types: [{ description: 'JSON Archive', accept: { 'application/json': ['.json'] } }],
    });
    const handle = handles[0];
    if (!handle) return null;
    const file = await handle.getFile();
    const text = await file.text();
    return { handle, text };
  } catch {
    return null;
  }
}

export async function writeJsonToFileHandle(
  handle: LocalFileHandle,
  payload: unknown
): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(payload, null, 2));
  await writable.close();
}
