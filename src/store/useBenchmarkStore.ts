import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadQuestionBank } from '../data/loadBank';
import {
  connectOrCreateCloudGist,
  createNewSyncFileHandle,
  openExistingSyncFileHandle,
  pullArchiveFromCloudGist,
  pushArchiveToCloudGist,
  sanitizeUserId,
  writeJsonToFileHandle,
  type LocalFileHandle,
} from '../engine/accountSync';
import {
  applyAnswerToNodeStates,
  buildMilestoneSnapshot,
  classifyNodeQuadrant,
  createInitialNodeStates,
  isAnswerCalibrated,
  rebuildNodeStatesFromHistory,
  restoreRungDetails,
  selectFixedSeedExam,
  selectNodeRetest,
  selectTopicQuestions,
  selectNextAdaptiveQuestion,
} from '../engine/catEngine';
import {
  clearProfileCookies,
  readProfileCookies,
  writeProfileCookies,
} from '../engine/cookieStorage';
import { buildDagIndex } from '../engine/dag';
import {
  buildFullProfileArchive,
  migrateArchiveToProfile,
  pickPeerColor,
} from '../engine/exportBundle';
import {
  beginGitHubOAuthLogin,
  completeGitHubOAuthCallback,
  extractOAuthParamsFromSearch,
  fetchOAuthConfig,
  type OAuthPublicConfig,
} from '../engine/githubOAuth';
import { scoreResponse } from '../engine/scoring';
import type {
  AccountSession,
  ActiveSession,
  AnswerRecord,
  ConfidenceLevel,
  CritiqueTag,
  DomainFocus,
  DomainId,
  ExamMode,
  PaperTopic,
  FeedbackTiming,
  KnownAccountSummary,
  LLMConfig,
  LLMProbeRecord,
  NodeQuadrant,
  PeerProfileSnapshot,
  QuestionBankBundle,
  SyncStatus,
  UserProfile,
} from '../types/benchmark';

const GUEST_STORAGE_KEYS = {
  profile: 'hb_profile_v2',
  session: 'hb_active_session_v2',
};

const SHARED_STORAGE_KEYS = {
  peers: 'hb_peer_profiles_v2',
  llm: 'hb_llm_config_v1',
  accountSession: 'hb_account_session_v1',
  knownAccounts: 'hb_known_accounts_v1',
};

const DEFAULT_GUEST_ACCOUNT: AccountSession = {
  mode: 'guest',
  userId: 'guest',
  displayName: '访客',
  syncProvider: 'local',
};

// Numeric GitHub identities must never share storage with a same-named local user.
function userProfileKey(userId: string, githubId?: number): string {
  if (githubId) return `hb_github_profile_v2::${githubId}`;
  return `hb_user_profile_v2::${sanitizeUserId(userId)}`;
}

function userSessionKey(userId: string, githubId?: number): string {
  if (githubId) return `hb_github_session_v2::${githubId}`;
  return `hb_user_session_v2::${sanitizeUserId(userId)}`;
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function createFreshProfile(bundle: QuestionBankBundle, displayName = '我'): UserProfile {
  const now = new Date().toISOString();
  return {
    schemaVersion: '2.0.0',
    profileId: generateId('prof'),
    displayName,
    ontologyVersion: bundle.ontology.version,
    createdAt: now,
    updatedAt: now,
    nodeStates: createInitialNodeStates(bundle.ontology.nodes),
    history: [],
    critiques: {},
    milestones: [],
  };
}

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota issues
  }
}

function loadGuestProfile(bundle: QuestionBankBundle): UserProfile {
  const cookieProfile = readProfileCookies(bundle);
  const localProfile = safeReadJson<UserProfile | null>(GUEST_STORAGE_KEYS.profile, null);
  const initial = createInitialNodeStates(bundle.ontology.nodes);

  if (cookieProfile) {
    const sameUser = localProfile && localProfile.profileId === cookieProfile.profileId;
    const mergedStates = { ...initial, ...cookieProfile.nodeStates };
    if (sameUser && localProfile.nodeStates) {
      for (const [id, st] of Object.entries(mergedStates)) {
        const localSt = localProfile.nodeStates[id];
        if (localSt && Array.isArray(localSt.misconceptions) && localSt.misconceptions.length > 0) {
          st.misconceptions = localSt.misconceptions;
        }
      }
    }
    restoreRungDetails(mergedStates, sameUser ? localProfile.history ?? [] : []);
    const fresh = createFreshProfile(bundle, cookieProfile.displayName || '访客');
    return {
      ...fresh,
      profileId: cookieProfile.profileId || fresh.profileId,
      displayName: cookieProfile.displayName || '访客',
      affiliation: sameUser ? localProfile.affiliation : undefined,
      createdAt: sameUser ? localProfile.createdAt : fresh.createdAt,
      updatedAt: sameUser ? localProfile.updatedAt : fresh.updatedAt,
      nodeStates: mergedStates,
      history: sameUser && Array.isArray(localProfile.history) ? localProfile.history : [],
      critiques: sameUser ? localProfile.critiques ?? {} : {},
      milestones: sameUser && Array.isArray(localProfile.milestones) ? localProfile.milestones : [],
      cookieStats: cookieProfile.cookieStats,
    };
  }

  if (!localProfile || !localProfile.nodeStates) {
    return createFreshProfile(bundle, '访客');
  }
  return migrateArchiveToProfile(localProfile, bundle) ?? createFreshProfile(bundle, '访客');
}

function loadUserProfile(bundle: QuestionBankBundle, userId: string, displayName: string, githubId?: number): UserProfile {
  const raw = safeReadJson<unknown>(userProfileKey(userId, githubId), null);
  if (raw) {
    const migrated = migrateArchiveToProfile(raw, bundle);
    if (migrated) return migrated;
  }
  return createFreshProfile(bundle, displayName || userId);
}

function mergeGuestIntoTarget(
  target: UserProfile,
  guest: UserProfile,
  bundle: QuestionBankBundle
): UserProfile {
  if (guest.history.length === 0 && (guest.cookieStats?.totalAnswered ?? 0) === 0) {
    return target;
  }
  const seenAns = new Set(target.history.map((h) => h.id));
  const mergedHistory = [...target.history];
  for (const h of guest.history) {
    if (!seenAns.has(h.id)) {
      mergedHistory.push(h);
      seenAns.add(h.id);
    }
  }
  mergedHistory.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const mergedCritiques = { ...guest.critiques, ...target.critiques };
  const seenMs = new Set((target.milestones ?? []).map((m) => m.id));
  const mergedMilestones = [...(target.milestones ?? [])];
  for (const m of guest.milestones ?? []) {
    if (!seenMs.has(m.id)) mergedMilestones.push(m);
  }

  const rebuiltStates =
    mergedHistory.length > 0
      ? rebuildNodeStatesFromHistory(bundle, mergedHistory)
      : target.nodeStates;

  const answeredSet = new Set<string>([
    ...mergedHistory.map((h) => h.questionId),
    ...(target.cookieStats?.answeredQuestionIds ?? []),
    ...(guest.cookieStats?.answeredQuestionIds ?? []),
  ]);

  return {
    ...target,
    updatedAt: new Date().toISOString(),
    nodeStates: rebuiltStates,
    history: mergedHistory,
    critiques: mergedCritiques,
    milestones: mergedMilestones,
    cookieStats: {
      totalAnswered: Math.max(mergedHistory.length, answeredSet.size),
      alignedCount: mergedHistory.filter(isAnswerCalibrated).length,
      answeredQuestionIds: [...answeredSet],
    },
  };
}

export interface StartSessionOptions {
  mode: ExamMode;
  domainFocus?: DomainFocus;
  targetCount: number | 'all_unanswered';
  topic?: PaperTopic;
  feedbackTiming?: FeedbackTiming;
  seed?: string;
  selectedDomains?: DomainId[];
  selectedQuadrants?: NodeQuadrant[];
  focusNodeIds?: string[];
  allowRepeat?: boolean;
}

export function useBenchmarkStore() {
  const bundle = useMemo(() => loadQuestionBank(), []);
  const dag = useMemo(() => buildDagIndex(bundle.ontology.nodes), [bundle]);

  const [accountSession, setAccountSession] = useState<AccountSession>(() => {
    const saved = safeReadJson<AccountSession | null>(
      SHARED_STORAGE_KEYS.accountSession,
      null
    );
    return saved && saved.userId ? saved : DEFAULT_GUEST_ACCOUNT;
  });

  const [knownAccounts, setKnownAccounts] = useState<KnownAccountSummary[]>(() => {
    return safeReadJson<KnownAccountSummary[]>(SHARED_STORAGE_KEYS.knownAccounts, []);
  });

  const [profile, setProfile] = useState<UserProfile>(() => {
    const savedAcct = safeReadJson<AccountSession | null>(
      SHARED_STORAGE_KEYS.accountSession,
      null
    );
    if (savedAcct && savedAcct.mode === 'user' && savedAcct.userId) {
      return loadUserProfile(bundle, savedAcct.userId, savedAcct.displayName, savedAcct.githubId);
    }
    return loadGuestProfile(bundle);
  });

  const [activeSession, setActiveSession] = useState<ActiveSession | null>(() => {
    const savedAcct = safeReadJson<AccountSession | null>(
      SHARED_STORAGE_KEYS.accountSession,
      null
    );
    const key =
      savedAcct && savedAcct.mode === 'user' && savedAcct.userId
        ? userSessionKey(savedAcct.userId, savedAcct.githubId)
        : GUEST_STORAGE_KEYS.session;
    return safeReadJson<ActiveSession | null>(key, null);
  });

  const [peers, setPeers] = useState<PeerProfileSnapshot[]>(() => {
    return safeReadJson<PeerProfileSnapshot[]>(SHARED_STORAGE_KEYS.peers, []);
  });

  const [llmConfig, setLlmConfig] = useState<LLMConfig>(() => {
    return safeReadJson<LLMConfig>(SHARED_STORAGE_KEYS.llm, {
      enabled: false,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini',
    });
  });

  const [oauthConfig, setOAuthConfig] = useState<OAuthPublicConfig | null>(null);
  const [oauthBusy, setOAuthBusy] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has('code') || params.has('error');
  });
  const [oauthBanner, setOAuthBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const handledRef = useRef(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(
    accountSession.lastSyncedAt ?? null
  );
  const [syncFileName, setSyncFileName] = useState<string | null>(null);
  const fileHandleRef = useRef<LocalFileHandle | null>(null);
  // Mount (including StrictMode replay) must not push stale cached data.
  const lastPushedUpdatedAtRef = useRef<string | null>(profile.updatedAt);
  const skipNextAutoSyncRef = useRef<boolean>(true);

  const upsertKnownAccount = useCallback((acct: AccountSession) => {
    if (acct.mode !== 'user') return;
    setKnownAccounts((prev) => {
      const rest = prev.filter((a) => a.userId !== acct.userId || a.syncProvider !== acct.syncProvider);
      return [
        {
          userId: acct.userId,
          displayName: acct.displayName,
          avatarUrl: acct.avatarUrl,
          syncProvider: acct.syncProvider,
          gistId: acct.gistId,
          lastActiveAt: new Date().toISOString(),
        },
        ...rest,
      ];
    });
  }, []);

  // Persist account metadata & known accounts
  useEffect(() => {
    if (accountSession.mode === 'guest') localStorage.removeItem(SHARED_STORAGE_KEYS.accountSession);
    else safeWriteJson(SHARED_STORAGE_KEYS.accountSession, accountSession);
  }, [accountSession]);

  useEffect(() => {
    safeWriteJson(SHARED_STORAGE_KEYS.knownAccounts, knownAccounts);
  }, [knownAccounts]);

  // Persist profile into isolated Guest OR User namespace
  useEffect(() => {
    if (accountSession.mode === 'guest') {
      writeProfileCookies(profile, bundle);
      safeWriteJson(GUEST_STORAGE_KEYS.profile, profile);
    } else {
      safeWriteJson(userProfileKey(accountSession.userId, accountSession.githubId), profile);
    }
  }, [profile, bundle, accountSession.mode, accountSession.userId, accountSession.githubId]);

  // Persist active exam session into isolated Guest OR User namespace
  useEffect(() => {
    const key =
      accountSession.mode === 'guest'
        ? GUEST_STORAGE_KEYS.session
        : userSessionKey(accountSession.userId, accountSession.githubId);
    if (activeSession) {
      safeWriteJson(key, activeSession);
    } else {
      localStorage.removeItem(key);
    }
  }, [activeSession, accountSession.mode, accountSession.userId, accountSession.githubId]);

  useEffect(() => {
    safeWriteJson(SHARED_STORAGE_KEYS.peers, peers);
  }, [peers]);

  useEffect(() => {
    safeWriteJson(SHARED_STORAGE_KEYS.llm, llmConfig);
  }, [llmConfig]);

  // Debounced auto-sync to GitHub Secret Gist (for cloud users) & bound local disk file
  useEffect(() => {
    if (skipNextAutoSyncRef.current) {
      skipNextAutoSyncRef.current = false;
      return;
    }

    const timer = window.setTimeout(async () => {
      const archive = buildFullProfileArchive(
        profile,
        bundle,
        accountSession.mode === 'user' ? accountSession.userId : undefined
      );

      // 1. Optional local disk file auto-write
      if (fileHandleRef.current) {
        try {
          await writeJsonToFileHandle(fileHandleRef.current, archive);
          setLastSyncedAt(new Date().toISOString());
        } catch (err) {
          setSyncError(`本地文件写入失败: ${(err as Error).message}`);
        }
      }

      // 2. GitHub Secret Gist hot-sync
      if (
        accountSession.mode === 'user' &&
        accountSession.syncProvider === 'github_gist' &&
        accountSession.githubToken &&
        accountSession.gistId &&
        lastPushedUpdatedAtRef.current !== profile.updatedAt
      ) {
        setSyncStatus('syncing');
        setSyncError(null);
        try {
          const res = await pushArchiveToCloudGist(
            accountSession.githubToken,
            accountSession.gistId,
            accountSession.userId,
            archive
          );
          lastPushedUpdatedAtRef.current = profile.updatedAt;
          setSyncStatus('synced');
          setLastSyncedAt(res.updatedAt);
          setAccountSession(prev => prev.gistId === accountSession.gistId
            ? { ...prev, lastSyncedAt: res.updatedAt, syncedProfileAt: profile.updatedAt } : prev);
        } catch (err) {
          setSyncStatus('error');
          setSyncError((err as Error).message);
        }
      }
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [
    profile,
    bundle,
    accountSession.mode,
    accountSession.userId,
    accountSession.syncProvider,
    accountSession.githubToken,
    accountSession.gistId,
  ]);

  const updateProfileMeta = useCallback((displayName: string, affiliation?: string) => {
    const cleanName = displayName.trim() || '我';
    setProfile((prev) => ({
      ...prev,
      displayName: cleanName,
      affiliation: affiliation?.trim() || undefined,
      updatedAt: new Date().toISOString(),
    }));
    setAccountSession((prev) =>
      prev.mode === 'user' ? { ...prev, displayName: cleanName } : prev
    );
  }, []);

  const resetProfile = useCallback(() => {
    if (accountSession.mode === 'guest') {
      clearProfileCookies();
      localStorage.removeItem(GUEST_STORAGE_KEYS.profile);
      localStorage.removeItem(GUEST_STORAGE_KEYS.session);
      setActiveSession(null);
      setProfile(createFreshProfile(bundle, '访客'));
    } else {
      localStorage.removeItem(userProfileKey(accountSession.userId, accountSession.githubId));
      localStorage.removeItem(userSessionKey(accountSession.userId, accountSession.githubId));
      setActiveSession(null);
      setProfile(createFreshProfile(bundle, accountSession.displayName));
    }
  }, [bundle, accountSession]);

  // ==================== Account Management ====================

  const loginCloudAccount = useCallback(
    async (identity: Awaited<ReturnType<typeof completeGitHubOAuthCallback>>) => {
      const { userId, githubId, displayName, accessToken, avatarUrl, mergeGuest } = identity;
      const reauthorizing = accountSession.syncProvider === 'github_gist';
      if (reauthorizing && accountSession.githubId && accountSession.githubId !== githubId) {
        throw new Error('授权账号与当前 GitHub 账号不一致。请切回访客后再换号。');
      }
      const local = loadUserProfile(bundle, userId, displayName, githubId);
      const guest = mergeGuest
        ? (accountSession.mode === 'guest' ? profile : loadGuestProfile(bundle))
        : null;
      // Never seed a new Gist from a local account with the same login.
      const base = { ...local, displayName };
      let next = guest ? mergeGuestIntoTarget(base, guest, bundle) : base;
      const conn = await connectOrCreateCloudGist(
        accessToken, userId, buildFullProfileArchive(next, bundle, userId)
      );
      if (!conn.createdNew) {
        const remote = migrateArchiveToProfile(conn.remoteArchive, bundle);
        if (!remote) throw new Error('无法读取云端档案，已停止同步。');
        remote.displayName = conn.remoteArchive?.displayName?.trim() || displayName;
        next = remote;
        // A revoked token may have left answers on this device that never reached GitHub.
        if (reauthorizing && accountSession.githubId === githubId &&
            accountSession.syncedProfileAt !== local.updatedAt) {
          next = mergeGuestIntoTarget(next, local, bundle);
        }
        if (guest) next = mergeGuestIntoTarget(next, guest, bundle);
        if (next !== remote) {
          await pushArchiveToCloudGist(
            accessToken, conn.gistId, userId, buildFullProfileArchive(next, bundle, userId)
          );
        }
      }

      const now = new Date().toISOString();
      const nextAcct: AccountSession = {
        mode: 'user', userId, githubId, avatarUrl, displayName: next.displayName,
        syncProvider: 'github_gist', gistId: conn.gistId, githubToken: accessToken,
        lastSyncedAt: now, syncedProfileAt: next.updatedAt,
      };
      fileHandleRef.current = null;
      setSyncFileName(null);
      skipNextAutoSyncRef.current = true;
      lastPushedUpdatedAtRef.current = next.updatedAt;
      setAccountSession(nextAcct);
      upsertKnownAccount(nextAcct);
      setProfile(next);
      setActiveSession(safeReadJson<ActiveSession | null>(userSessionKey(userId, githubId), null));
      setSyncStatus('synced');
      setSyncError(null);
      setLastSyncedAt(now);
      return `已登录 GitHub @${userId}，已${conn.createdNew ? '创建' : '恢复'}云端档案（${next.history.length} 条作答）。`;
    },
    [accountSession, profile, bundle, upsertKnownAccount]
  );

  const startGitHubOAuth = useCallback(async (mergeGuestProgress: boolean) => {
    if (!oauthConfig?.configured) throw new Error('本站尚未配置 GitHub 登录。');
    await beginGitHubOAuthLogin(oauthConfig, mergeGuestProgress);
  }, [oauthConfig]);

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;
    const params = extractOAuthParamsFromSearch(window.location.search);
    const config = fetchOAuthConfig();
    void config.then(setOAuthConfig);
    if (params.code === null && params.error === null) return;

    void completeGitHubOAuthCallback(config, params)
      .then(loginCloudAccount)
      .then(text => setOAuthBanner({ ok: true, text }))
      .catch(error => setOAuthBanner({
        ok: false,
        text: error instanceof TypeError || error instanceof DOMException
          ? '登录服务暂不可用，请检查网络后重试。'
          : error.message,
      }))
      .finally(() => setOAuthBusy(false));
  }, [loginCloudAccount]);

  const loginLocalAccount = useCallback(
    (params: { userId: string; displayName: string; mergeGuestProgress: boolean }) => {
      const uid = sanitizeUserId(params.userId);
      const display = params.displayName.trim() || params.userId.trim() || uid;
      const guestSnap =
        accountSession.mode === 'guest' ? profile : loadGuestProfile(bundle);
      let nextProf = loadUserProfile(bundle, uid, display);
      nextProf = { ...nextProf, displayName: nextProf.displayName || display };
      if (params.mergeGuestProgress) {
        nextProf = mergeGuestIntoTarget(nextProf, guestSnap, bundle);
      }
      const nextAcct: AccountSession = {
        mode: 'user',
        userId: uid,
        displayName: nextProf.displayName,
        syncProvider: 'local',
      };
      skipNextAutoSyncRef.current = true;
      fileHandleRef.current = null;
      setSyncFileName(null);
      setLastSyncedAt(null);
      setOAuthBanner(null);
      safeWriteJson(userProfileKey(uid), nextProf);
      setAccountSession(nextAcct);
      upsertKnownAccount(nextAcct);
      setProfile(nextProf);
      setActiveSession(safeReadJson<ActiveSession | null>(userSessionKey(uid), null));
      setSyncStatus('idle');
      setSyncError(null);
      return { ok: true, message: `已切换至本地专属账号「${nextProf.displayName}」。` };
    },
    [accountSession.mode, profile, bundle, upsertKnownAccount]
  );

  const switchToGuest = useCallback(() => {
    skipNextAutoSyncRef.current = true;
    fileHandleRef.current = null;
    setSyncFileName(null);
    setOAuthBanner(null);
    setLastSyncedAt(null);
    setAccountSession(DEFAULT_GUEST_ACCOUNT);
    setProfile(loadGuestProfile(bundle));
    setActiveSession(safeReadJson<ActiveSession | null>(GUEST_STORAGE_KEYS.session, null));
    setSyncStatus('idle');
    setSyncError(null);
  }, [bundle]);

  const syncCloudNow = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    if (
      accountSession.mode !== 'user' ||
      accountSession.syncProvider !== 'github_gist' ||
      !accountSession.githubToken ||
      !accountSession.gistId
    ) {
      return { ok: false, message: '当前不是已绑定的云端账号。' };
    }
    setSyncStatus('syncing');
    setSyncError(null);
    try {
      const archive = buildFullProfileArchive(profile, bundle, accountSession.userId);
      const res = await pushArchiveToCloudGist(
        accountSession.githubToken,
        accountSession.gistId,
        accountSession.userId,
        archive
      );
      lastPushedUpdatedAtRef.current = profile.updatedAt;
      setSyncStatus('synced');
      setLastSyncedAt(res.updatedAt);
      setAccountSession(prev => prev.gistId === accountSession.gistId
        ? { ...prev, lastSyncedAt: res.updatedAt, syncedProfileAt: profile.updatedAt } : prev);
      return { ok: true, message: '已推送最新档案至 GitHub Secret Gist。' };
    } catch (err) {
      const msg = (err as Error).message;
      setSyncStatus('error');
      setSyncError(msg);
      return { ok: false, message: msg };
    }
  }, [accountSession, profile, bundle]);

  const pullCloudNow = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    if (
      accountSession.mode !== 'user' ||
      accountSession.syncProvider !== 'github_gist' ||
      !accountSession.githubToken ||
      !accountSession.gistId
    ) {
      return { ok: false, message: '当前不是已绑定的云端账号。' };
    }
    setSyncStatus('syncing');
    setSyncError(null);
    try {
      const remote = await pullArchiveFromCloudGist(
        accountSession.githubToken,
        accountSession.gistId,
        accountSession.userId
      );
      if (!remote) {
        setSyncStatus('error');
        return { ok: false, message: '云端 Gist 中尚未找到档案内容。' };
      }
      const migrated = migrateArchiveToProfile(remote, bundle);
      if (!migrated) {
        setSyncStatus('error');
        return { ok: false, message: '云端档案格式无法解析。' };
      }
      skipNextAutoSyncRef.current = true;
      lastPushedUpdatedAtRef.current = migrated.updatedAt;
      setProfile(migrated);
      const now = new Date().toISOString();
      setAccountSession(prev => ({ ...prev, lastSyncedAt: now, syncedProfileAt: migrated.updatedAt }));
      setSyncStatus('synced');
      setLastSyncedAt(now);
      return { ok: true, message: `已从云端恢复 ${migrated.history.length} 条答题记录。` };
    } catch (err) {
      const msg = (err as Error).message;
      setSyncStatus('error');
      setSyncError(msg);
      return { ok: false, message: msg };
    }
  }, [accountSession, bundle]);

  const bindNewLocalSyncFile = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    const suggested =
      accountSession.mode === 'user'
        ? `human_benchmark_${accountSession.userId}.json`
        : 'my_phd_profile.json';
    const handle = await createNewSyncFileHandle(suggested);
    if (!handle) return { ok: false, message: '已取消或浏览器不支持直接写本地文件。' };
    try {
      const archive = buildFullProfileArchive(
        profile,
        bundle,
        accountSession.mode === 'user' ? accountSession.userId : undefined
      );
      await writeJsonToFileHandle(handle, archive);
      fileHandleRef.current = handle;
      setSyncFileName(handle.name);
      setLastSyncedAt(new Date().toISOString());
      return { ok: true, message: `已绑定本地文件「${handle.name}」，每次作答将自动写入。` };
    } catch (err) {
      return { ok: false, message: `绑定失败: ${(err as Error).message}` };
    }
  }, [accountSession, profile, bundle]);

  const openAndBindLocalSyncFile = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    const res = await openExistingSyncFileHandle();
    if (!res) return { ok: false, message: '已取消或浏览器不支持直接读写本地文件。' };
    try {
      const parsed = JSON.parse(res.text);
      const migrated = migrateArchiveToProfile(parsed, bundle);
      if (!migrated) return { ok: false, message: '所选 JSON 不是有效的档案文件。' };
      fileHandleRef.current = res.handle;
      setSyncFileName(res.handle.name);
      skipNextAutoSyncRef.current = true;
      setProfile(migrated);
      setLastSyncedAt(new Date().toISOString());
      return {
        ok: true,
        message: `已从「${res.handle.name}」恢复档案并开启实时自动落盘（${migrated.history.length} 条流水）。`,
      };
    } catch (err) {
      return { ok: false, message: `读取失败: ${(err as Error).message}` };
    }
  }, [bundle]);

  const unbindLocalSyncFile = useCallback(() => {
    fileHandleRef.current = null;
    setSyncFileName(null);
  }, []);

  const recalculateFromHistory = useCallback(() => {
    if (profile.history.length === 0) return { ok: false, message: '当前没有完整答题流水可重算。' };
    const rebuilt = rebuildNodeStatesFromHistory(bundle, profile.history);
    setProfile((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      nodeStates: rebuilt,
      cookieStats: {
        totalAnswered: prev.history.length,
        alignedCount: prev.history.filter(isAnswerCalibrated).length,
        answeredQuestionIds: [...new Set(prev.history.map((h) => h.questionId))],
      },
    }));
    return {
      ok: true,
      message: `已基于 ${profile.history.length} 条历史作答重新计算最新图谱！`,
    };
  }, [bundle, profile.history]);

  // ==================== Milestones & Exam Engine ====================

  const saveMilestone = useCallback(
    (label: string) => {
      const snap = buildMilestoneSnapshot(label, profile, bundle);
      setProfile((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        milestones: [snap, ...(prev.milestones ?? [])],
      }));
      return snap;
    },
    [bundle, profile]
  );

  const deleteMilestone = useCallback((id: string) => {
    setProfile((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      milestones: (prev.milestones ?? []).filter((m) => m.id !== id),
    }));
  }, []);

  const startSession = useCallback(
    (opts: StartSessionOptions): ActiveSession | null => {
      const feedbackTiming: FeedbackTiming = opts.feedbackTiming ?? 'instant';
      const domainFocus: DomainFocus = opts.domainFocus ?? 'embodied_centric';
      const allowRepeat = Boolean(opts.allowRepeat);
      const previouslyAnswered = allowRepeat
        ? []
        : [
            ...new Set([
              ...profile.history.map((h) => h.questionId),
              ...(profile.cookieStats?.answeredQuestionIds ?? []),
            ]),
          ];
      const prevSet = new Set(previouslyAnswered);

      const retestId = opts.mode === 'targeted_deep_dive' && allowRepeat &&
        opts.focusNodeIds?.length === 1 ? opts.focusNodeIds[0] : undefined;
      if (opts.mode === 'fixed_seed' || opts.topic || retestId) {
        const seed = opts.mode === 'fixed_seed' ? opts.seed?.trim() || 'LAB-2026' : undefined;
        const numericCount =
          opts.targetCount === 'all_unanswered' ? bundle.questions.length : opts.targetCount;
        const orderedQuestionIds = opts.topic
          ? selectTopicQuestions(bundle, opts.topic)
          : retestId
            ? selectNodeRetest(bundle, retestId, profile)
            : selectFixedSeedExam(bundle, seed!, numericCount, domainFocus);
        if (orderedQuestionIds.length === 0) return null;
        const session: ActiveSession = {
          id: generateId('sess'),
          mode: opts.mode,
          topic: opts.topic,
          domainFocus,
          feedbackTiming,
          targetCount: orderedQuestionIds.length,
          seed,
          allowRepeat: true,
          orderedQuestionIds,
          answeredQuestionIds: [],
          currentQuestionId: orderedQuestionIds[0],
          currentReasonTag: opts.topic ?? (retestId ? '阶梯重测' : `同卷对标 (${seed})`),
          currentSubmittedAnswer: null,
          questionStartedAt: Date.now(),
          startedAt: new Date().toISOString(),
        };
        setActiveSession(session);
        return session;
      }

      const scopedUnanswered = bundle.questions.filter((q) => {
        if (prevSet.has(q.id)) return false;
        if (opts.focusNodeIds && opts.focusNodeIds.length > 0) {
          return opts.focusNodeIds.includes(q.primary_node_id);
        }
        const domainOk =
          !opts.selectedDomains ||
          opts.selectedDomains.length === 0 ||
          opts.selectedDomains.includes(q.domain_id);
        const st = profile.nodeStates[q.primary_node_id];
        const quad = st ? classifyNodeQuadrant(st) : 'unexplored';
        const quadOk =
          !opts.selectedQuadrants ||
          opts.selectedQuadrants.length === 0 ||
          opts.selectedQuadrants.includes(quad);
        return domainOk && quadOk;
      });

      if (opts.targetCount === 'all_unanswered' && !scopedUnanswered.length) return null;

      const resolvedCount =
        opts.targetCount === 'all_unanswered'
          ? Math.max(1, scopedUnanswered.length)
          : opts.targetCount;

      const first =
        selectNextAdaptiveQuestion({
          bundle,
          dag,
          nodeStates: profile.nodeStates,
          answeredQuestionIds: previouslyAnswered,
          mode: opts.mode,
          domainFocus,
          targetCount: resolvedCount,
          selectedDomains: opts.selectedDomains,
          selectedQuadrants: opts.selectedQuadrants,
          focusNodeIds: opts.focusNodeIds,
          lastAnswer: null,
        }) ??
        selectNextAdaptiveQuestion({
          bundle,
          dag,
          nodeStates: profile.nodeStates,
          answeredQuestionIds: [],
          mode: opts.mode,
          domainFocus,
          targetCount: resolvedCount,
          selectedDomains: opts.selectedDomains,
          selectedQuadrants: opts.selectedQuadrants,
          focusNodeIds: opts.focusNodeIds,
          lastAnswer: null,
        });

      if (!first) return null;

      const session: ActiveSession = {
        id: generateId('sess'),
        mode: opts.mode,
        domainFocus,
        feedbackTiming,
        targetCount: resolvedCount,
        selectedDomains: opts.selectedDomains,
        selectedQuadrants: opts.selectedQuadrants,
        focusNodeIds: opts.focusNodeIds,
        allowRepeat,
        answeredQuestionIds: [],
        currentQuestionId: first.question.id,
        currentReasonTag: first.reasonTag,
        currentSubmittedAnswer: null,
        questionStartedAt: Date.now(),
        startedAt: new Date().toISOString(),
      };
      setActiveSession(session);
      return session;
    },
    [bundle, dag, profile.history, profile.cookieStats, profile.nodeStates]
  );

  const retestNode = useCallback(
    (nodeId: string): ActiveSession | null => {
      const node = bundle.nodeMap[nodeId];
      return startSession({
        mode: 'targeted_deep_dive',
        targetCount: 'all_unanswered',
        focusNodeIds: [nodeId],
        selectedDomains: node ? [node.domain_id] : undefined,
        feedbackTiming: 'instant',
        allowRepeat: true,
      });
    },
    [bundle, startSession]
  );

  const submitAnswer = useCallback(
    (
      selectedOptionIds: string[],
      isDontKnow: boolean,
      confidence: ConfidenceLevel
    ): { record: AnswerRecord; autoAdvanced: boolean; completed: boolean } | null => {
      if (!activeSession || !activeSession.currentQuestionId) return null;
      const question = bundle.questionMap[activeSession.currentQuestionId];
      if (!question) return null;

      const score = scoreResponse(question, selectedOptionIds, isDontKnow, confidence);
      const nowIso = new Date().toISOString();
      const timeSpentMs = Math.max(0, Date.now() - activeSession.questionStartedAt);

      const record: AnswerRecord = {
        id: generateId('ans'),
        sessionId: activeSession.id,
        questionId: question.id,
        domainId: question.domain_id,
        primaryNodeId: question.primary_node_id,
        difficulty: question.difficulty,
        type: question.type,
        selectedOptionIds: score.selectedOptionIds,
        isDontKnow,
        confidence,
        rawScore: score.rawScore,
        verdict: score.verdict,
        reasonTag: activeSession.currentReasonTag,
        timeSpentMs,
        timestamp: nowIso,
      };

      const nextNodeStates = applyAnswerToNodeStates(
        profile.nodeStates,
        dag,
        question,
        score,
        confidence,
        nowIso
      );

      setProfile((prev) => {
        const nextHistory = [...prev.history, record];
        const prevAnswered = prev.cookieStats?.answeredQuestionIds ?? [];
        const prevTotal = prev.cookieStats?.totalAnswered ?? prev.history.length;
        const prevAligned = prev.cookieStats?.alignedCount ?? 0;
        const nextCookieStats = {
          totalAnswered: Math.max(nextHistory.length, prevTotal + 1),
          alignedCount:
            prev.history.length > 0
              ? nextHistory.filter(isAnswerCalibrated).length
              : prevAligned + (isAnswerCalibrated(record) ? 1 : 0),
          answeredQuestionIds: [...new Set([...prevAnswered, question.id])],
        };
        return {
          ...prev,
          updatedAt: nowIso,
          nodeStates: nextNodeStates,
          history: nextHistory,
          cookieStats: nextCookieStats,
        };
      });

      const nextAnsweredInSession = [
        ...activeSession.answeredQuestionIds,
        question.id,
      ];

      if (activeSession.feedbackTiming === 'deferred') {
        if (nextAnsweredInSession.length >= activeSession.targetCount) {
          setActiveSession(null);
          return { record, autoAdvanced: true, completed: true };
        }

        if (activeSession.orderedQuestionIds) {
          const nextQId =
            activeSession.orderedQuestionIds[nextAnsweredInSession.length] ?? null;
          if (!nextQId) {
            setActiveSession(null);
            return { record, autoAdvanced: true, completed: true };
          }
          setActiveSession({
            ...activeSession,
            answeredQuestionIds: nextAnsweredInSession,
            currentQuestionId: nextQId,
            currentReasonTag: activeSession.currentReasonTag,
            currentSubmittedAnswer: null,
            questionStartedAt: Date.now(),
          });
          return { record, autoAdvanced: true, completed: false };
        }

        const adaptiveMode: 'adaptive_panorama' | 'targeted_deep_dive' =
          activeSession.mode === 'targeted_deep_dive'
            ? 'targeted_deep_dive'
            : 'adaptive_panorama';
        const combinedAnswered = activeSession.allowRepeat
          ? nextAnsweredInSession
          : [
              ...new Set([
                ...profile.history.map((h) => h.questionId),
                ...(profile.cookieStats?.answeredQuestionIds ?? []),
                ...nextAnsweredInSession,
              ]),
            ];
        const nextSelection =
          selectNextAdaptiveQuestion({
            bundle,
            dag,
            nodeStates: nextNodeStates,
            answeredQuestionIds: combinedAnswered,
            mode: adaptiveMode,
            domainFocus: activeSession.domainFocus ?? 'embodied_centric',
            targetCount: activeSession.targetCount,
            selectedDomains: activeSession.selectedDomains,
            selectedQuadrants: activeSession.selectedQuadrants,
            focusNodeIds: activeSession.focusNodeIds,
            lastAnswer: record,
          }) ??
          selectNextAdaptiveQuestion({
            bundle,
            dag,
            nodeStates: nextNodeStates,
            answeredQuestionIds: nextAnsweredInSession,
            mode: adaptiveMode,
            domainFocus: activeSession.domainFocus ?? 'embodied_centric',
            targetCount: activeSession.targetCount,
            selectedDomains: activeSession.selectedDomains,
            selectedQuadrants: activeSession.selectedQuadrants,
            focusNodeIds: activeSession.focusNodeIds,
            lastAnswer: record,
          });

        if (!nextSelection) {
          setActiveSession(null);
          return { record, autoAdvanced: true, completed: true };
        }

        setActiveSession({
          ...activeSession,
          answeredQuestionIds: nextAnsweredInSession,
          currentQuestionId: nextSelection.question.id,
          currentReasonTag: nextSelection.reasonTag,
          currentSubmittedAnswer: null,
          questionStartedAt: Date.now(),
        });
        return { record, autoAdvanced: true, completed: false };
      }

      setActiveSession({
        ...activeSession,
        answeredQuestionIds: nextAnsweredInSession,
        currentSubmittedAnswer: record,
      });
      return { record, autoAdvanced: false, completed: false };
    },
    [activeSession, bundle, dag, profile.history, profile.cookieStats, profile.nodeStates]
  );

  const advanceNextQuestion = useCallback((): { completed: boolean } => {
    if (!activeSession) return { completed: true };
    if (activeSession.answeredQuestionIds.length >= activeSession.targetCount) {
      setActiveSession(null);
      return { completed: true };
    }

    if (activeSession.orderedQuestionIds) {
      const nextQId =
        activeSession.orderedQuestionIds[activeSession.answeredQuestionIds.length] ??
        null;
      if (!nextQId) {
        setActiveSession(null);
        return { completed: true };
      }
      setActiveSession({
        ...activeSession,
        currentQuestionId: nextQId,
        currentReasonTag: activeSession.currentReasonTag,
        currentSubmittedAnswer: null,
        questionStartedAt: Date.now(),
      });
      return { completed: false };
    }

    const adaptiveMode: 'adaptive_panorama' | 'targeted_deep_dive' =
      activeSession.mode === 'targeted_deep_dive'
        ? 'targeted_deep_dive'
        : 'adaptive_panorama';
    const combinedAnswered = activeSession.allowRepeat
      ? activeSession.answeredQuestionIds
      : [
          ...new Set([
            ...profile.history.map((h) => h.questionId),
            ...(profile.cookieStats?.answeredQuestionIds ?? []),
            ...activeSession.answeredQuestionIds,
          ]),
        ];
    const nextSelection =
      selectNextAdaptiveQuestion({
        bundle,
        dag,
        nodeStates: profile.nodeStates,
        answeredQuestionIds: combinedAnswered,
        mode: adaptiveMode,
        domainFocus: activeSession.domainFocus ?? 'embodied_centric',
        targetCount: activeSession.targetCount,
        selectedDomains: activeSession.selectedDomains,
        selectedQuadrants: activeSession.selectedQuadrants,
        focusNodeIds: activeSession.focusNodeIds,
        lastAnswer: activeSession.currentSubmittedAnswer,
      }) ??
      selectNextAdaptiveQuestion({
        bundle,
        dag,
        nodeStates: profile.nodeStates,
        answeredQuestionIds: activeSession.answeredQuestionIds,
        mode: adaptiveMode,
        domainFocus: activeSession.domainFocus ?? 'embodied_centric',
        targetCount: activeSession.targetCount,
        selectedDomains: activeSession.selectedDomains,
        selectedQuadrants: activeSession.selectedQuadrants,
        focusNodeIds: activeSession.focusNodeIds,
        lastAnswer: activeSession.currentSubmittedAnswer,
      });

    if (!nextSelection) {
      setActiveSession(null);
      return { completed: true };
    }

    setActiveSession({
      ...activeSession,
      currentQuestionId: nextSelection.question.id,
      currentReasonTag: nextSelection.reasonTag,
      currentSubmittedAnswer: null,
      questionStartedAt: Date.now(),
    });
    return { completed: false };
  }, [activeSession, bundle, dag, profile.history, profile.cookieStats, profile.nodeStates]);

  const finishSession = useCallback(() => {
    setActiveSession(null);
  }, []);

  const toggleFeedbackTiming = useCallback((timing: FeedbackTiming) => {
    setActiveSession((prev) => (prev ? { ...prev, feedbackTiming: timing } : null));
  }, []);

  const saveCritique = useCallback(
    (questionId: string, tags: CritiqueTag[], note: string) => {
      setProfile((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        critiques: {
          ...prev.critiques,
          [questionId]: {
            questionId,
            tags,
            note,
            updatedAt: new Date().toISOString(),
          },
        },
      }));
    },
    []
  );

  const attachLLMProbe = useCallback((answerId: string, probe: LLMProbeRecord) => {
    setProfile((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      history: prev.history.map((h) =>
        h.id === answerId ? { ...h, llmProbeResult: probe } : h
      ),
    }));
  }, []);

  const importPeerProfile = useCallback((rawJson: string): { ok: boolean; message: string } => {
    try {
      const parsed = JSON.parse(rawJson) as PeerProfileSnapshot;
      if (!parsed || !parsed.nodeStates || !parsed.domainSummaries) {
        return { ok: false, message: 'JSON 格式不匹配：缺少 nodeStates 或 domainSummaries 字段。' };
      }
      setPeers((prev) => {
        const filtered = prev.filter((p) => p.profileId !== parsed.profileId);
        const colored: PeerProfileSnapshot = {
          ...parsed,
          color: pickPeerColor(filtered.length),
        };
        return [...filtered, colored];
      });
      return { ok: true, message: `已导入同学档案「${parsed.displayName}」。` };
    } catch (err) {
      return { ok: false, message: `解析 JSON 失败：${(err as Error).message}` };
    }
  }, []);

  const removePeerProfile = useCallback((profileId: string) => {
    setPeers((prev) => prev.filter((p) => p.profileId !== profileId));
  }, []);

  const importOwnProfile = useCallback(
    (rawJson: string): { ok: boolean; message: string } => {
      try {
        const parsed = JSON.parse(rawJson);
        const migrated = migrateArchiveToProfile(parsed, bundle);
        if (!migrated) {
          return { ok: false, message: '无效的个人档案 JSON。' };
        }
        setProfile(migrated);
        setActiveSession(null);
        return {
          ok: true,
          message: `已无损恢复档案「${migrated.displayName}」（${migrated.history.length} 条流水 / ${(migrated.milestones ?? []).length} 个快照）。`,
        };
      } catch (err) {
        return { ok: false, message: `解析失败：${(err as Error).message}` };
      }
    },
    [bundle]
  );

  return {
    bundle,
    dag,
    profile,
    activeSession,
    peers,
    llmConfig,
    accountSession,
    knownAccounts,
    syncStatus,
    syncError,
    lastSyncedAt,
    syncFileName,
    setLlmConfig,
    updateProfileMeta,
    resetProfile,
    oauthConfig,
    oauthBusy,
    oauthBanner,
    startGitHubOAuth,
    dismissOAuthBanner: () => setOAuthBanner(null),
    loginLocalAccount,
    switchToGuest,
    syncCloudNow,
    pullCloudNow,
    bindNewLocalSyncFile,
    openAndBindLocalSyncFile,
    unbindLocalSyncFile,
    recalculateFromHistory,
    saveMilestone,
    deleteMilestone,
    startSession,
    retestNode,
    submitAnswer,
    advanceNextQuestion,
    finishSession,
    toggleFeedbackTiming,
    saveCritique,
    attachLLMProbe,
    importPeerProfile,
    removePeerProfile,
    importOwnProfile,
  };
}
