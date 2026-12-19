import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadQuestionBank } from '../data/loadBank';
import {
  applyAnswerToNodeStates,
  buildMilestoneSnapshot,
  classifyNodeQuadrant,
  createInitialNodeStates,
  isAnswerCalibrated,
  selectFixedSeedExam,
  selectNextAdaptiveQuestion,
} from '../engine/catEngine';
import {
  clearProfileCookies,
  readProfileCookies,
  writeProfileCookies,
} from '../engine/cookieStorage';
import { buildDagIndex } from '../engine/dag';
import { pickPeerColor } from '../engine/exportBundle';
import { scoreResponse } from '../engine/scoring';
import type {
  ActiveSession,
  AnswerRecord,
  ConfidenceLevel,
  CritiqueTag,
  DomainFocus,
  DomainId,
  ExamMode,
  FeedbackTiming,
  LLMConfig,
  LLMProbeRecord,
  NodeQuadrant,
  PeerProfileSnapshot,
  QuestionBankBundle,
  UserProfile,
} from '../types/benchmark';

const STORAGE_KEYS = {
  profile: 'hb_profile_v2',
  session: 'hb_active_session_v2',
  peers: 'hb_peer_profiles_v2',
  llm: 'hb_llm_config_v1',
};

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

export interface StartSessionOptions {
  mode: ExamMode;
  domainFocus?: DomainFocus;
  targetCount: number | 'all_unanswered';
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

  const [profile, setProfile] = useState<UserProfile>(() => {
    const cookieProfile = readProfileCookies(bundle);
    const localProfile = safeReadJson<UserProfile | null>(STORAGE_KEYS.profile, null);
    const initial = createInitialNodeStates(bundle.ontology.nodes);

    if (cookieProfile) {
      const sameUser = localProfile && localProfile.profileId === cookieProfile.profileId;
      const mergedStates = { ...initial, ...cookieProfile.nodeStates };
      if (sameUser && localProfile.nodeStates) {
        // Restore verbose misconception text from matching local profile without overriding Cookie scores
        for (const [id, st] of Object.entries(mergedStates)) {
          const localSt = localProfile.nodeStates[id];
          if (localSt && Array.isArray(localSt.misconceptions) && localSt.misconceptions.length > 0) {
            st.misconceptions = localSt.misconceptions;
          }
        }
      }
      const fresh = createFreshProfile(bundle, cookieProfile.displayName || '我');
      return {
        ...fresh,
        profileId: cookieProfile.profileId || fresh.profileId,
        displayName: cookieProfile.displayName || '我',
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
      return createFreshProfile(bundle);
    }
    return {
      ...localProfile,
      schemaVersion: '2.0.0',
      ontologyVersion: bundle.ontology.version,
      nodeStates: { ...initial, ...localProfile.nodeStates },
      history: Array.isArray(localProfile.history) ? localProfile.history : [],
      critiques: localProfile.critiques ?? {},
      milestones: Array.isArray(localProfile.milestones) ? localProfile.milestones : [],
    };
  });

  const [activeSession, setActiveSession] = useState<ActiveSession | null>(() => {
    return safeReadJson<ActiveSession | null>(STORAGE_KEYS.session, null);
  });

  const [peers, setPeers] = useState<PeerProfileSnapshot[]>(() => {
    return safeReadJson<PeerProfileSnapshot[]>(STORAGE_KEYS.peers, []);
  });

  const [llmConfig, setLlmConfig] = useState<LLMConfig>(() => {
    return safeReadJson<LLMConfig>(STORAGE_KEYS.llm, {
      enabled: false,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini',
    });
  });

  useEffect(() => {
    // Primary persistence for scores & mastery progress: user's own browser Cookie (zero server storage)
    writeProfileCookies(profile, bundle);
    // Optional local cache for verbose history/critiques/milestones only
    safeWriteJson(STORAGE_KEYS.profile, profile);
  }, [profile, bundle]);

  useEffect(() => {
    if (activeSession) {
      safeWriteJson(STORAGE_KEYS.session, activeSession);
    } else {
      localStorage.removeItem(STORAGE_KEYS.session);
    }
  }, [activeSession]);

  useEffect(() => {
    safeWriteJson(STORAGE_KEYS.peers, peers);
  }, [peers]);

  useEffect(() => {
    safeWriteJson(STORAGE_KEYS.llm, llmConfig);
  }, [llmConfig]);

  const updateProfileMeta = useCallback((displayName: string, affiliation?: string) => {
    setProfile((prev) => ({
      ...prev,
      displayName: displayName.trim() || '我',
      affiliation: affiliation?.trim() || undefined,
      updatedAt: new Date().toISOString(),
    }));
  }, []);

  const resetProfile = useCallback(() => {
    clearProfileCookies();
    localStorage.removeItem(STORAGE_KEYS.profile);
    localStorage.removeItem(STORAGE_KEYS.session);
    setActiveSession(null);
    setProfile(createFreshProfile(bundle, profile.displayName));
  }, [bundle, profile.displayName]);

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

      if (opts.mode === 'fixed_seed') {
        const seed = opts.seed?.trim() || 'LAB-2026';
        const numericCount =
          opts.targetCount === 'all_unanswered' ? bundle.questions.length : opts.targetCount;
        const orderedQuestionIds = selectFixedSeedExam(
          bundle,
          seed,
          numericCount,
          domainFocus
        );
        if (orderedQuestionIds.length === 0) return null;
        const session: ActiveSession = {
          id: generateId('sess'),
          mode: 'fixed_seed',
          domainFocus,
          feedbackTiming,
          targetCount: orderedQuestionIds.length,
          seed,
          allowRepeat: true,
          orderedQuestionIds,
          answeredQuestionIds: [],
          currentQuestionId: orderedQuestionIds[0],
          currentReasonTag: `同卷对标 (${seed})`,
          currentSubmittedAnswer: null,
          questionStartedAt: Date.now(),
          startedAt: new Date().toISOString(),
        };
        setActiveSession(session);
        return session;
      }

      // Compute scoped unanswered count for 'all_unanswered'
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
    [bundle, dag, profile.history, profile.nodeStates]
  );

  const retestNode = useCallback(
    (nodeId: string): ActiveSession | null => {
      const node = bundle.nodeMap[nodeId];
      const count = Math.max(
        1,
        bundle.questions.filter((q) => q.primary_node_id === nodeId).length
      );
      return startSession({
        mode: 'targeted_deep_dive',
        targetCount: count,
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

        if (activeSession.mode === 'fixed_seed' && activeSession.orderedQuestionIds) {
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
            currentReasonTag: `同卷对标 (${activeSession.seed})`,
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
    [activeSession, bundle, dag, profile.history, profile.nodeStates]
  );

  const advanceNextQuestion = useCallback((): { completed: boolean } => {
    if (!activeSession) return { completed: true };
    if (activeSession.answeredQuestionIds.length >= activeSession.targetCount) {
      setActiveSession(null);
      return { completed: true };
    }

    if (activeSession.mode === 'fixed_seed' && activeSession.orderedQuestionIds) {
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
        currentReasonTag: `同卷对标 (${activeSession.seed})`,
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
  }, [activeSession, bundle, dag, profile.history, profile.nodeStates]);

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
        if (!parsed || !parsed.nodeStates) {
          return { ok: false, message: '无效的个人档案 JSON。' };
        }
        const initial = createInitialNodeStates(bundle.ontology.nodes);
        setProfile({
          schemaVersion: '2.0.0',
          profileId: parsed.profileId || generateId('prof'),
          displayName: parsed.displayName || '导入档案',
          affiliation: parsed.affiliation,
          ontologyVersion: bundle.ontology.version,
          createdAt: parsed.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          nodeStates: { ...initial, ...parsed.nodeStates },
          history: Array.isArray(parsed.history) ? parsed.history : [],
          critiques: parsed.critiques ?? {},
          milestones: Array.isArray(parsed.milestones) ? parsed.milestones : [],
        });
        setActiveSession(null);
        return { ok: true, message: `已恢复档案「${parsed.displayName || '导入档案'}」。` };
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
    setLlmConfig,
    updateProfileMeta,
    resetProfile,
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
