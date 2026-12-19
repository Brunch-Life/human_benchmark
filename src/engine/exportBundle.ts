import type {
  FullProfileArchive,
  PeerProfileSnapshot,
  QuestionBankBundle,
  UserProfile,
} from '../types/benchmark';
import {
  classifyNodeQuadrant,
  restoreRungDetails,
  computeCalibrationAccuracy,
  computeDomainSummaries,
  createInitialNodeStates,
  getCalibrationAlignedCount,
  getOverallQuadrantCounts,
  getTotalAnsweredCount,
} from './catEngine';

const PEER_COLORS = ['#0284c7', '#059669', '#d97706', '#e11d48', '#7c3aed', '#0f766e'];

export function pickPeerColor(index: number): string {
  return PEER_COLORS[index % PEER_COLORS.length];
}

/**
 * Desensitized share card for classmates / peers (omits detailed history, critiques & milestones).
 */
export function buildProfileExportPayload(
  profile: UserProfile,
  bundle: QuestionBankBundle
): PeerProfileSnapshot {
  const domainSummaries = computeDomainSummaries(
    bundle.ontology.domains,
    bundle.ontology.nodes,
    profile.nodeStates
  );
  const cleanNodeStates = Object.fromEntries(
    Object.entries(profile.nodeStates).map(([k, st]) => [
      k,
      { ...st, misconceptions: [] },
    ])
  );
  return {
    schemaVersion: '2.0.0',
    profileId: profile.profileId,
    displayName: profile.displayName || '匿名研究员',
    affiliation: profile.affiliation,
    color: '#4f46e5',
    exportedAt: new Date().toISOString(),
    ontologyVersion: bundle.ontology.version,
    nodeStates: cleanNodeStates,
    domainSummaries,
    totalAnswered: getTotalAnsweredCount(profile),
    calibrationAccuracy: computeCalibrationAccuracy(profile.history, profile.cookieStats),
  };
}

/**
 * 100% lossless full personal PhD archive (NEVER includes githubToken or llmConfig.apiKey).
 */
export function buildFullProfileArchive(
  profile: UserProfile,
  bundle: QuestionBankBundle,
  userId?: string
): FullProfileArchive {
  const domainSummaries = computeDomainSummaries(
    bundle.ontology.domains,
    bundle.ontology.nodes,
    profile.nodeStates
  );
  return {
    archiveType: 'human_benchmark_full_archive',
    schemaVersion: '2.0.0',
    profileId: profile.profileId,
    userId: userId || undefined,
    displayName: profile.displayName || '我',
    affiliation: profile.affiliation,
    color: '#4f46e5',
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
    exportedAt: new Date().toISOString(),
    ontologyVersion: bundle.ontology.version,
    nodeStates: profile.nodeStates,
    history: profile.history,
    critiques: profile.critiques,
    milestones: profile.milestones ?? [],
    cookieStats: profile.cookieStats,
    domainSummaries,
    totalAnswered: getTotalAnsweredCount(profile),
    calibrationAccuracy: computeCalibrationAccuracy(profile.history, profile.cookieStats),
  };
}

/**
 * Forward-compatible migration from any exported archive or legacy backup JSON into a live UserProfile.
 * Newly added ontology nodes are cleanly initialized as unexplored while preserving all old progress.
 */
export function migrateArchiveToProfile(
  raw: unknown,
  bundle: QuestionBankBundle
): UserProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<FullProfileArchive>;
  if (!parsed.nodeStates || typeof parsed.nodeStates !== 'object') return null;

  const initial = createInitialNodeStates(bundle.ontology.nodes);
  const mergedStates = { ...initial };
  for (const [k, v] of Object.entries(parsed.nodeStates)) {
    if (mergedStates[k] && v && typeof v === 'object') {
      mergedStates[k] = {
        ...mergedStates[k],
        ...v,
        rungResults: { ...(v.rungResults ?? {}) },
        misconceptions: Array.isArray(v.misconceptions) ? [...v.misconceptions] : [],
      };
    }
  }

  const history = Array.isArray(parsed.history) ? parsed.history : [];
  restoreRungDetails(mergedStates, history);
  const answeredSet = new Set<string>([
    ...history.map((h) => h.questionId),
    ...(Array.isArray(parsed.cookieStats?.answeredQuestionIds)
      ? parsed.cookieStats!.answeredQuestionIds
      : []),
  ]);
  const totalAnswered = Math.max(
    history.length,
    parsed.cookieStats?.totalAnswered ?? 0,
    parsed.totalAnswered ?? 0
  );
  const alignedCount =
    history.length > 0
      ? getCalibrationAlignedCount(history, parsed.cookieStats)
      : parsed.cookieStats?.alignedCount ??
        Math.round((parsed.calibrationAccuracy ?? 1) * totalAnswered);

  const now = new Date().toISOString();
  return {
    schemaVersion: '2.0.0',
    profileId:
      parsed.profileId ||
      `prof_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    displayName: parsed.displayName || '导入档案',
    affiliation: parsed.affiliation,
    ontologyVersion: bundle.ontology.version,
    createdAt: parsed.createdAt || now,
    updatedAt: parsed.updatedAt || now,
    nodeStates: mergedStates,
    history,
    critiques: parsed.critiques && typeof parsed.critiques === 'object' ? parsed.critiques : {},
    milestones: Array.isArray(parsed.milestones) ? parsed.milestones : [],
    cookieStats: {
      totalAnswered,
      alignedCount,
      answeredQuestionIds: [...answeredSet],
    },
  };
}

export function buildOptimizationBundle(
  profile: UserProfile,
  bundle: QuestionBankBundle
) {
  const domainSummaries = computeDomainSummaries(
    bundle.ontology.domains,
    bundle.ontology.nodes,
    profile.nodeStates
  );
  const quadrants = getOverallQuadrantCounts(profile.nodeStates);

  const nodeDiagnostics = bundle.ontology.nodes.map((n) => {
    const st = profile.nodeStates[n.id];
    const quadrant = classifyNodeQuadrant(st);
    return {
      nodeId: n.id,
      domainId: n.domain_id,
      title: n.title,
      quadrant,
      mastery: Number(st.mastery.toFixed(3)),
      uncertainty: Number(st.uncertainty.toFixed(3)),
      directCount: st.directCount,
      propagatedCount: st.propagatedCount,
      luckyHitFlag: st.luckyHitFlag,
      maxVerifiedDifficulty: st.maxVerifiedDifficulty,
      minFailedDifficulty: st.minFailedDifficulty,
      misconceptionCount: st.misconceptions.length,
    };
  });

  const critiquesList = Object.values(profile.critiques).map((c) => {
    const q = bundle.questionMap[c.questionId];
    return {
      questionId: c.questionId,
      domainId: q?.domain_id,
      primaryNodeId: q?.primary_node_id,
      difficulty: q?.difficulty,
      type: q?.type,
      tags: c.tags,
      note: c.note,
      updatedAt: c.updatedAt,
    };
  });

  const answerLogs = profile.history.map((h) => ({
    questionId: h.questionId,
    domainId: h.domainId,
    primaryNodeId: h.primaryNodeId,
    difficulty: h.difficulty,
    type: h.type,
    selectedOptionIds: h.selectedOptionIds,
    isDontKnow: h.isDontKnow,
    confidence: h.confidence,
    rawScore: h.rawScore,
    verdict: h.verdict,
    reasonTag: h.reasonTag,
    timeSpentMs: h.timeSpentMs,
  }));

  // Explicitly NEVER includes LLM API key or GitHub Token!
  return {
    bundleType: 'human_benchmark_optimization_feedback',
    schemaVersion: '2.0.0',
    exportedAt: new Date().toISOString(),
    ontologyVersion: bundle.ontology.version,
    taker: {
      displayName: profile.displayName || '匿名研究员',
      totalAnswered: getTotalAnsweredCount(profile),
      calibrationAccuracy: Number(
        computeCalibrationAccuracy(profile.history, profile.cookieStats).toFixed(3)
      ),
    },
    summary: {
      quadrants,
      domainSummaries: domainSummaries.map((d) => ({
        domainId: d.domainId,
        name: d.name,
        mastery: Number(d.mastery.toFixed(3)),
        uncertainty: Number(d.uncertainty.toFixed(3)),
        answeredCount: d.answeredCount,
        masteredCount: d.masteredCount,
        shakyCount: d.shakyCount,
        blindSpotCount: d.blindSpotCount,
        unexploredCount: d.unexploredCount,
      })),
    },
    critiques: critiquesList,
    highRiskMisconceptions: Object.values(profile.nodeStates)
      .flatMap((n) => n.misconceptions)
      .map((m) => ({
        questionId: m.questionId,
        nodeId: m.nodeId,
        domainId: m.domainId,
        isConfident: m.isConfident,
        optionIds: m.optionIds,
        misconceptions: m.misconceptions,
      })),
    nodeDiagnostics,
    answerLogs,
  };
}

export function buildAIOptimizationPrompt(
  profile: UserProfile,
  bundle: QuestionBankBundle
): string {
  const domainSummaries = computeDomainSummaries(
    bundle.ontology.domains,
    bundle.ontology.nodes,
    profile.nodeStates
  );
  const quadrants = getOverallQuadrantCounts(profile.nodeStates);
  const critiques = Object.values(profile.critiques);
  const flaggedByTag = new Map<string, string[]>();
  for (const c of critiques) {
    for (const t of c.tags) {
      if (!flaggedByTag.has(t)) flaggedByTag.set(t, []);
      flaggedByTag.get(t)!.push(c.questionId);
    }
  }

  const weakNodes = bundle.ontology.nodes
    .map((n) => ({
      n,
      st: profile.nodeStates[n.id],
      q: classifyNodeQuadrant(profile.nodeStates[n.id]),
    }))
    .filter((x) => x.q === 'blind_spot' || x.q === 'shaky')
    .sort((a, b) => a.st.mastery - b.st.mastery)
    .slice(0, 12);

  const lines: string[] = [
    '请基于我刚刚导出的 `human_benchmark_optimization_feedback.json` 评测与反馈包，迭代优化 `data/questions/*.yaml` 题库：',
    '',
    '### 当前作答画像摘要',
    `- 已作答总题数：${getTotalAnsweredCount(profile)}，置信度校准准确率：${Math.round(
      computeCalibrationAccuracy(profile.history, profile.cookieStats) * 100
    )}%`,
    `- 四象限分布：已通过 ${quadrants.mastered} | 待复核 ${quadrants.shaky} | 待补习 ${quadrants.blind_spot} | 未测 ${quadrants.unexplored}`,
    '- 各领域掌握度：',
    ...domainSummaries.map(
      (d) =>
        `  - ${d.name} (${d.domainId}): ${Math.round(d.mastery * 100)}% (已测 ${d.answeredCount} 题, 盲区 ${d.blindSpotCount}, 待复核 ${d.shakyCount}, 未测 ${d.unexploredCount})`
    ),
    '',
    '### 需优先核验/扩题的薄弱与待复核节点',
    ...(weakNodes.length > 0
      ? weakNodes.map(
          (x) =>
            `- \`${x.n.id}\` (${x.n.title}): ${x.q === 'blind_spot' ? '盲区' : '待复核'}, mastery=${Math.round(x.st.mastery * 100)}%`
        )
      : ['- 暂无已测薄弱节点，请优先覆盖未测节点。']),
    '',
    '### 单题实时反馈汇总',
    ...(critiques.length > 0
      ? [
          ...Array.from(flaggedByTag.entries()).map(
            ([tag, ids]) => `- [${tag}]: ${ids.join(', ')}`
          ),
          ...critiques
            .filter((c) => c.note.trim().length > 0)
            .map((c) => `- 备注 (${c.questionId}): ${c.note.trim()}`),
        ]
      : ['- 暂无单题吐槽标记。']),
    '',
    '### 请你执行的优化任务',
    '1. 修正所有标记为 `ambiguous` 或 `too_niche` 的题目，改写干扰项或删除歧义表述；',
    '2. 对标记为 `too_easy` / `missed_core` / `want_deeper` 的考点，补充更高区分度的 `code_debug` 或 `scenario_diagnosis` 题目；',
    '3. 针对我的 `blind_spot` 与 `shaky` 节点新增变式核验题，保留 YAML `|-` 块语法防 LaTeX 转义；',
    '4. 修改完成后运行 `pnpm run audit && pnpm test && pnpm run build` 校验 0 错误。',
  ];

  return lines.join('\n');
}

export function triggerJsonDownload(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
