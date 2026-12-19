import type {
  CookieStats,
  NodeState,
  QuestionBankBundle,
  RungOutcome,
  UserProfile,
} from '../types/benchmark';
import {
  createInitialNodeStates,
  getCalibrationAlignedCount,
  getTotalAnsweredCount,
  sigmoid,
} from './catEngine';

export const COOKIE_BASE_NAME = 'hb_scores_v2';
const CHUNK_COUNT_NAME = `${COOKIE_BASE_NAME}_n`;
const MAX_COOKIE_CHUNK_LEN = 3500;
const MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 365 days

type CompactNodeTuple = [
  number, // 0: round(theta * 100)
  number, // 1: round(uncertainty * 100)
  number, // 2: directCount
  number, // 3: propagatedCount
  number, // 4: correctCount
  number, // 5: wrongCount
  number, // 6: dontKnowCount
  number, // 7: maxVerifiedDifficulty
  number, // 8: minFailedDifficulty (0 means null)
  number, // 9: luckyHitFlag (0 | 1)
  string, // 10: one character per level, L1..L4
];

interface CompactCookiePayload {
  v: 2;
  id: string;
  n: string;
  a: number;
  c: number;
  q: string;
  s: Record<number, CompactNodeTuple>;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function utf8ToBase64Url(str: string): string {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

function base64UrlToUtf8(b64url: string): string {
  return new TextDecoder().decode(base64UrlToBytes(b64url));
}

function getSortedQuestionIds(bundle: QuestionBankBundle): string[] {
  // v2 stores answers by bit index. Keep its 192 IDs first, then append new sets.
  const ids = bundle.questions.map(q => q.id);
  const sorted = (list: string[]) => list.sort((a, b) => a.localeCompare(b));
  return [...sorted(ids.filter(id => !id.startsWith('v3_'))),
          ...sorted(ids.filter(id => id.startsWith('v3_')))];
}

function getSortedNodes(bundle: QuestionBankBundle) {
  return [...bundle.ontology.nodes].sort((a, b) => a.id.localeCompare(b.id));
}

const RUNG_CODE: Record<RungOutcome, string> = {
  pass: 'p', shaky: 's', fail: 'f', unsure: 'u', guess: 'g',
  partial: 'm', mistake: 'x', skipped: 'k',
};
const CODE_RUNG = Object.fromEntries(Object.entries(RUNG_CODE).map(([k, v]) => [v, k as RungOutcome]));

function encodeRungStr(rungResults?: Record<number, RungOutcome>): string {
  let out = '';
  for (let d = 1; d <= 4; d++) {
    const r = rungResults?.[d];
    out += r ? RUNG_CODE[r] : '.';
  }
  return out;
}

function decodeRungStr(str: string): Record<number, RungOutcome> {
  const res: Record<number, RungOutcome> = {};
  for (let d = 1; d <= 4; d++) {
    const ch = str?.[d - 1];
    if (CODE_RUNG[ch]) res[d] = CODE_RUNG[ch];
  }
  return res;
}

export function serializeProfileToCookieValue(
  profile: UserProfile,
  bundle: QuestionBankBundle
): string {
  const sortedQIds = getSortedQuestionIds(bundle);
  const answeredSet = new Set<string>([
    ...profile.history.map((h) => h.questionId),
    ...(profile.cookieStats?.answeredQuestionIds ?? []),
  ]);

  const byteLen = Math.ceil(sortedQIds.length / 8);
  const bitmask = new Uint8Array(byteLen);
  for (let i = 0; i < sortedQIds.length; i++) {
    if (answeredSet.has(sortedQIds[i])) {
      bitmask[i >> 3] |= 1 << (i & 7);
    }
  }

  const sortedNodes = getSortedNodes(bundle);
  const sparseStates: Record<number, CompactNodeTuple> = {};
  for (let i = 0; i < sortedNodes.length; i++) {
    const node = sortedNodes[i];
    const st = profile.nodeStates[node.id];
    if (!st || (st.directCount === 0 && st.propagatedCount === 0)) continue;
    sparseStates[i] = [
      Math.round(st.theta * 100),
      Math.round(st.uncertainty * 100),
      st.directCount,
      st.propagatedCount,
      st.correctCount,
      st.wrongCount,
      st.dontKnowCount,
      st.maxVerifiedDifficulty,
      st.minFailedDifficulty ?? 0,
      st.luckyHitFlag ? 1 : 0,
      encodeRungStr(st.rungResults),
    ];
  }

  const payload: CompactCookiePayload = {
    v: 2,
    id: profile.profileId,
    n: (profile.displayName || '我').slice(0, 24),
    a: getTotalAnsweredCount(profile),
    c: getCalibrationAlignedCount(profile.history, profile.cookieStats),
    q: bytesToBase64Url(bitmask),
    s: sparseStates,
  };

  return utf8ToBase64Url(JSON.stringify(payload));
}

export function deserializeProfileFromCookieValue(
  encoded: string,
  bundle: QuestionBankBundle
): (Partial<UserProfile> & { nodeStates: Record<string, NodeState>; cookieStats: CookieStats }) | null {
  try {
    const raw = base64UrlToUtf8(encoded);
    const parsed = JSON.parse(raw) as CompactCookiePayload;
    if (!parsed || parsed.v !== 2 || typeof parsed.s !== 'object') {
      return null;
    }

    const sortedQIds = getSortedQuestionIds(bundle);
    const answeredQuestionIds: string[] = [];
    if (typeof parsed.q === 'string' && parsed.q.length > 0) {
      const bitmask = base64UrlToBytes(parsed.q);
      for (let i = 0; i < sortedQIds.length; i++) {
        const byte = bitmask[i >> 3] ?? 0;
        if ((byte & (1 << (i & 7))) !== 0) {
          answeredQuestionIds.push(sortedQIds[i]);
        }
      }
    }

    const nodeStates = createInitialNodeStates(bundle.ontology.nodes);
    const sortedNodes = getSortedNodes(bundle);
    for (const [idxStr, tuple] of Object.entries(parsed.s)) {
      const idx = Number(idxStr);
      const node = sortedNodes[idx];
      if (!node || !Array.isArray(tuple) || tuple.length < 11) continue;
      const theta = tuple[0] / 100;
      const uncertainty = tuple[1] / 100;
      nodeStates[node.id] = {
        ...nodeStates[node.id],
        theta,
        mastery: sigmoid(theta),
        uncertainty,
        directCount: tuple[2],
        propagatedCount: tuple[3],
        correctCount: tuple[4],
        wrongCount: tuple[5],
        dontKnowCount: tuple[6],
        maxVerifiedDifficulty: tuple[7],
        minFailedDifficulty: tuple[8] > 0 ? tuple[8] : null,
        luckyHitFlag: tuple[9] === 1,
        rungResults: decodeRungStr(tuple[10]),
      };
    }

    return {
      profileId: parsed.id,
      displayName: parsed.n || '我',
      nodeStates,
      cookieStats: {
        totalAnswered: parsed.a ?? answeredQuestionIds.length,
        alignedCount: parsed.c ?? 0,
        answeredQuestionIds,
      },
    };
  } catch {
    return null;
  }
}

function parseCookieJar(cookieString: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieString) return map;
  for (const part of cookieString.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) map.set(key, val);
  }
  return map;
}

export function writeProfileCookies(
  profile: UserProfile,
  bundle: QuestionBankBundle
): void {
  if (typeof document === 'undefined') return;
  const encoded = serializeProfileToCookieValue(profile, bundle);
  const existing = parseCookieJar(document.cookie);
  const oldChunkCount = Number(existing.get(CHUNK_COUNT_NAME) ?? 0);

  if (encoded.length <= MAX_COOKIE_CHUNK_LEN) {
    document.cookie = `${COOKIE_BASE_NAME}=${encoded}; Max-Age=${MAX_AGE_SECONDS}; Path=/; SameSite=Lax`;
    if (oldChunkCount > 0) {
      document.cookie = `${CHUNK_COUNT_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
      for (let i = 0; i < oldChunkCount; i++) {
        document.cookie = `${COOKIE_BASE_NAME}_${i}=; Max-Age=0; Path=/; SameSite=Lax`;
      }
    }
  } else {
    const chunks: string[] = [];
    for (let i = 0; i < encoded.length; i += MAX_COOKIE_CHUNK_LEN) {
      chunks.push(encoded.slice(i, i + MAX_COOKIE_CHUNK_LEN));
    }
    document.cookie = `${COOKIE_BASE_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
    document.cookie = `${CHUNK_COUNT_NAME}=${chunks.length}; Max-Age=${MAX_AGE_SECONDS}; Path=/; SameSite=Lax`;
    for (let i = 0; i < chunks.length; i++) {
      document.cookie = `${COOKIE_BASE_NAME}_${i}=${chunks[i]}; Max-Age=${MAX_AGE_SECONDS}; Path=/; SameSite=Lax`;
    }
    for (let i = chunks.length; i < oldChunkCount; i++) {
      document.cookie = `${COOKIE_BASE_NAME}_${i}=; Max-Age=0; Path=/; SameSite=Lax`;
    }
  }
}

export function readProfileCookies(
  bundle: QuestionBankBundle,
  cookieString?: string
) {
  const jarStr =
    cookieString !== undefined
      ? cookieString
      : typeof document !== 'undefined'
        ? document.cookie
        : '';
  if (!jarStr) return null;
  const jar = parseCookieJar(jarStr);
  const single = jar.get(COOKIE_BASE_NAME);
  if (single) {
    return deserializeProfileFromCookieValue(single, bundle);
  }
  const chunkCount = Number(jar.get(CHUNK_COUNT_NAME) ?? 0);
  if (chunkCount > 0) {
    let combined = '';
    for (let i = 0; i < chunkCount; i++) {
      const part = jar.get(`${COOKIE_BASE_NAME}_${i}`);
      if (!part) return null;
      combined += part;
    }
    return deserializeProfileFromCookieValue(combined, bundle);
  }
  return null;
}

export function clearProfileCookies(): void {
  if (typeof document === 'undefined') return;
  const jar = parseCookieJar(document.cookie);
  const chunkCount = Number(jar.get(CHUNK_COUNT_NAME) ?? 0);
  document.cookie = `${COOKIE_BASE_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
  document.cookie = `${CHUNK_COUNT_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
  for (let i = 0; i < Math.max(chunkCount, 6); i++) {
    document.cookie = `${COOKIE_BASE_NAME}_${i}=; Max-Age=0; Path=/; SameSite=Lax`;
  }
}
