import type {
  PeerProfileSnapshot,
  QuestionBankBundle,
  UserProfile,
} from '../types/benchmark';
import {
  classifyNodeQuadrant,
  computeCalibrationAccuracy,
  computeDomainSummaries,
  getOverallQuadrantCounts,
} from './catEngine';

const PEER_COLORS = ['#0284c7', '#059669', '#d97706', '#e11d48', '#7c3aed', '#0f766e'];

export function pickPeerColor(index: number): string {
  return PEER_COLORS[index % PEER_COLORS.length];
}

export function buildProfileExportPayload(
  profile: UserProfile,
  bundle: QuestionBankBundle
): PeerProfileSnapshot {
  const domainSummaries = computeDomainSummaries(
    bundle.ontology.domains,
    bundle.ontology.nodes,
    profile.nodeStates
  );
  return {
    schemaVersion: '1.0.0',
    profileId: profile.profileId,
    displayName: profile.displayName || '匿名研究员',
    affiliation: profile.affiliation,
    color: '#4f46e5',
    exportedAt: new Date().toISOString(),
    ontologyVersion: bundle.ontology.version,
    nodeStates: profile.nodeStates,
    domainSummaries,
    totalAnswered: profile.history.length,
    calibrationAccuracy: computeCalibrationAccuracy(profile.history),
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

  // Explicitly NEVER includes LLM API key or endpoint settings!
  return {
    bundleType: 'human_benchmark_optimization_feedback',
    schemaVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    ontologyVersion: bundle.ontology.version,
    taker: {
      displayName: profile.displayName || '匿名研究员',
      totalAnswered: profile.history.length,
      calibrationAccuracy: Number(
        computeCalibrationAccuracy(profile.history).toFixed(3)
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
    `- 已作答总题数：${profile.history.length}，置信度校准准确率：${Math.round(
      computeCalibrationAccuracy(profile.history) * 100
    )}%`,
    `- 四象限分布：扎实掌握 ${quadrants.mastered} | 模糊/疑似蒙对 ${quadrants.shaky} | 明确盲区 ${quadrants.blind_spot} | 尚未探测 ${quadrants.unexplored}`,
    '- 各领域掌握度：',
    ...domainSummaries.map(
      (d) =>
        `  - ${d.name} (${d.domainId}): ${Math.round(d.mastery * 100)}% (已测 ${d.answeredCount} 题, 盲区 ${d.blindSpotCount}, 模糊 ${d.shakyCount}, 未测 ${d.unexploredCount})`
    ),
    '',
    '### 需优先核验/扩题的薄弱与模糊节点',
    ...(weakNodes.length > 0
      ? weakNodes.map(
          (x) =>
            `- \`${x.n.id}\` (${x.n.title}): ${x.q === 'blind_spot' ? '盲区' : '模糊'}, mastery=${Math.round(x.st.mastery * 100)}%`
        )
      : ['- 暂无已测薄弱节点，请优先覆盖尚未探测节点。']),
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
    '2. 对标记为 `too_easy` / `missed_core` / `want_deeper` 的考点，补充更高区分度（L3–L5）的 `code_debug` 或 `scenario_diagnosis` 题目；',
    '3. 针对我的 `blind_spot` 与 `shaky` 节点各新增 1–2 道变式核验题（避免背题），保留 YAML `|-` 块语法防 LaTeX 转义；',
    '4. 修改完成后运行 `pnpm run audit && pnpm test -- --run && pnpm run build` 校验 0 错误。',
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
