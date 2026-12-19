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
  id: string;
  description: string;
  updated_at: string;
  files: Record<string, GistFileMeta>;
}

async function readGistArchiveFile(
  gist: GistResponse,
  expectedFilename: string,
  token: string
): Promise<FullProfileArchive | null> {
  const fileEntry =
    gist.files?.[expectedFilename] ??
    Object.values(gist.files ?? {}).find((f) =>
      f.filename.startsWith('human_benchmark_phd_archive')
    );
  if (!fileEntry) return null;

  let text = fileEntry.content ?? '';
  if ((fileEntry.truncated || !text) && fileEntry.raw_url) {
    const rawRes = await fetch(fileEntry.raw_url, {
      headers: { Authorization: `Bearer ${token.trim()}` },
    });
    if (rawRes.ok) {
      text = await rawRes.text();
    }
  }
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as FullProfileArchive;
  } catch {
    return null;
  }
}

export async function connectOrCreateCloudGist(
  token: string,
  userId: string,
  fallbackArchive: FullProfileArchive,
  explicitGistId?: string
): Promise<{ gistId: string; remoteArchive: FullProfileArchive | null; createdNew: boolean }> {
  const filename = getGistArchiveFilename(userId);
  const headers = githubHeaders(token);

  if (explicitGistId?.trim()) {
    const res = await fetch(`https://api.github.com/gists/${explicitGistId.trim()}`, {
      headers,
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`无法读取指定 Gist (${res.status}): ${errText.slice(0, 140)}`);
    }
    const gist = (await res.json()) as GistResponse;
    const remoteArchive = await readGistArchiveFile(gist, filename, token);
    return { gistId: gist.id, remoteArchive, createdNew: false };
  }

  // Auto-discover existing private gist for this userId
  const listRes = await fetch('https://api.github.com/gists?per_page=100', { headers });
  if (!listRes.ok) {
    const errText = await listRes.text();
    throw new Error(`GitHub Token 校验失败 (${listRes.status}): ${errText.slice(0, 140)}`);
  }
  const gists = (await listRes.json()) as GistResponse[];
  const found = gists.find(
    (g) => g.files && (filename in g.files)
  );
  if (found) {
    const detailRes = await fetch(`https://api.github.com/gists/${found.id}`, { headers });
    if (detailRes.ok) {
      const detail = (await detailRes.json()) as GistResponse;
      const remoteArchive = await readGistArchiveFile(detail, filename, token);
      return { gistId: found.id, remoteArchive, createdNew: false };
    }
    return { gistId: found.id, remoteArchive: null, createdNew: false };
  }

  // Create a brand new PRIVATE Secret Gist (never public, full Git history!)
  const createRes = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      description: `Human Benchmark PhD Longitudinal Archive (${sanitizeUserId(userId)})`,
      public: false,
      files: {
        [filename]: {
          content: JSON.stringify(fallbackArchive, null, 2),
        },
      },
    }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`创建私密 Gist 失败 (${createRes.status}): ${errText.slice(0, 140)}`);
  }
  const created = (await createRes.json()) as GistResponse;
  return { gistId: created.id, remoteArchive: null, createdNew: true };
}

export async function pushArchiveToCloudGist(
  token: string,
  gistId: string,
  userId: string,
  archive: FullProfileArchive
): Promise<{ updatedAt: string }> {
  const filename = getGistArchiveFilename(userId);
  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    method: 'PATCH',
    headers: githubHeaders(token),
    body: JSON.stringify({
      files: {
        [filename]: {
          content: JSON.stringify(archive, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`云端同步失败 (${res.status}): ${errText.slice(0, 140)}`);
  }
  const updated = (await res.json()) as GistResponse;
  return { updatedAt: updated.updated_at || new Date().toISOString() };
}

export async function pullArchiveFromCloudGist(
  token: string,
  gistId: string,
  userId: string
): Promise<FullProfileArchive | null> {
  const filename = getGistArchiveFilename(userId);
  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    headers: githubHeaders(token),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`拉取云端档案失败 (${res.status}): ${errText.slice(0, 140)}`);
  }
  const gist = (await res.json()) as GistResponse;
  return readGistArchiveFile(gist, filename, token);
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
