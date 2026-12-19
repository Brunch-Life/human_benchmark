import type {
  AnswerRecord,
  ConceptNode,
  DomainFocus,
  DomainId,
  DomainInfo,
  DomainSummary,
  MilestoneSnapshot,
  NodeQuadrant,
  NodeState,
  QuestionBankBundle,
  QuestionItem,
  RungOutcome,
  ScoreResult,
  UserProfile,
} from '../types/benchmark';
import {
  buildDagIndex,
  getDirectDependents,
  getDirectPrerequisites,
  getPrereqsByHop,
  type DagIndex,
} from './dag';

const THETA_MIN = -3.2;
const THETA_MAX = 3.2;

export const EMBODIED_CENTRIC_WEIGHTS: Record<DomainId, number> = {
  embodied_ai: 0.38,
  rl: 0.13,
  math_code: 0.13,
  ml_dl: 0.12,
  gen_world: 0.1,
  llm_vlm: 0.07,
  ai_infra: 0.07,
};

export function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

// Centered around L1–L2 (1.85) so beginners untested at theta=0 are matched to gentle entry items
export function itemDifficultyBeta(difficulty: number): number {
  return (difficulty - 1.85) * 0.85;
}

export function expectedCorrectProb(
  theta: number,
  difficulty: number,
  questionType: QuestionItem['type'],
  isDontKnow = false
): number {
  const beta = itemDifficultyBeta(difficulty);
  const c = isDontKnow ? 0 : questionType === 'multi_choice' ? 0.06 : 0.2;
  return c + (1 - c) * sigmoid(1.3 * (theta - beta));
}

export function createInitialNodeState(node: ConceptNode): NodeState {
  return {
    nodeId: node.id,
    domainId: node.domain_id,
    theta: 0,
    mastery: 0.5,
    uncertainty: 1.0,
    directCount: 0,
    propagatedCount: 0,
    correctCount: 0,
    wrongCount: 0,
    dontKnowCount: 0,
    maxVerifiedDifficulty: 0,
    minFailedDifficulty: null,
    luckyHitFlag: false,
    lastVerdict: null,
    rungResults: {},
    misconceptions: [],
  };
}

export function createInitialNodeStates(
  nodes: ConceptNode[]
): Record<string, NodeState> {
  const map: Record<string, NodeState> = {};
  for (const n of nodes) {
    map[n.id] = createInitialNodeState(n);
  }
  return map;
}

export function cloneNodeStates(
  states: Record<string, NodeState>
): Record<string, NodeState> {
  const next: Record<string, NodeState> = {};
  for (const [k, v] of Object.entries(states)) {
    next[k] = {
      ...v,
      rungResults: { ...(v.rungResults ?? {}) },
      misconceptions: [...v.misconceptions],
    };
  }
  return next;
}

function verdictToRungOutcome(verdict: ScoreResult['verdict']): RungOutcome {
  if (verdict === 'solid_hit') return 'pass';
  if (verdict === 'lucky_or_shaky_hit' || verdict === 'partial_hit') return 'shaky';
  return 'fail';
}

function applySingleNodeDelta(
  state: NodeState,
  question: QuestionItem,
  score: ScoreResult,
  confidence: AnswerRecord['confidence'],
  weight: number,
  isPrimary: boolean,
  timestamp: string
): void {
  const beta = itemDifficultyBeta(question.difficulty);
  const p = sigmoid(state.theta - beta);
  let deltaTheta = 0;

  switch (score.verdict) {
    case 'solid_hit': {
      deltaTheta = 1.45 * (1 - p);
      if (isPrimary) {
        state.uncertainty = clamp(state.uncertainty * 0.5, 0.16, 1.0);
        state.correctCount += 1;
        state.maxVerifiedDifficulty = Math.max(
          state.maxVerifiedDifficulty,
          question.difficulty
        );
        if (question.difficulty >= 2) {
          state.luckyHitFlag = false;
        }
      } else {
        state.uncertainty = clamp(state.uncertainty * 0.84, 0.22, 1.0);
      }
      break;
    }
    case 'lucky_or_shaky_hit': {
      const mult = confidence === 'unsure' ? 0.65 : 0.2;
      deltaTheta = mult * (1 - p);
      if (isPrimary) {
        state.uncertainty = Math.max(state.uncertainty * 0.82, 0.58);
        state.correctCount += 1;
        state.luckyHitFlag = true;
      } else {
        state.uncertainty = Math.max(state.uncertainty * 0.94, 0.55);
      }
      break;
    }
    case 'partial_hit': {
      deltaTheta = 0.25 * (0.5 - p);
      if (isPrimary) {
        state.uncertainty = Math.max(state.uncertainty * 0.78, 0.55);
        state.luckyHitFlag = true;
      }
      break;
    }
    case 'confident_misconception': {
      deltaTheta = -1.45 * p;
      if (isPrimary) {
        state.uncertainty = clamp(state.uncertainty * 0.52, 0.18, 1.0);
        state.wrongCount += 1;
        state.minFailedDifficulty =
          state.minFailedDifficulty === null
            ? question.difficulty
            : Math.min(state.minFailedDifficulty, question.difficulty);
        state.misconceptions.push({
          questionId: question.id,
          nodeId: question.primary_node_id,
          domainId: question.domain_id,
          optionIds: score.selectedOptionIds,
          misconceptions: score.triggeredMisconceptions.map((m) => m.reason),
          timestamp,
          isConfident: true,
        });
      } else {
        state.uncertainty = clamp(state.uncertainty * 0.88, 0.28, 1.0);
      }
      break;
    }
    case 'clean_blind_spot':
    case 'clean_dont_know': {
      deltaTheta = -1.15 * p;
      if (isPrimary) {
        state.uncertainty = clamp(state.uncertainty * 0.55, 0.2, 1.0);
        if (score.verdict === 'clean_dont_know') {
          state.dontKnowCount += 1;
        } else {
          state.wrongCount += 1;
        }
        state.minFailedDifficulty =
          state.minFailedDifficulty === null
            ? question.difficulty
            : Math.min(state.minFailedDifficulty, question.difficulty);
        if (score.triggeredMisconceptions.length > 0) {
          state.misconceptions.push({
            questionId: question.id,
            nodeId: question.primary_node_id,
            domainId: question.domain_id,
            optionIds: score.selectedOptionIds,
            misconceptions: score.triggeredMisconceptions.map((m) => m.reason),
            timestamp,
            isConfident: false,
          });
        }
      } else {
        state.uncertainty = clamp(state.uncertainty * 0.9, 0.3, 1.0);
      }
      break;
    }
  }

  state.theta = clamp(state.theta + deltaTheta * weight, THETA_MIN, THETA_MAX);
  state.mastery = sigmoid(state.theta);
  if (isPrimary) {
    state.directCount += 1;
    state.lastVerdict = score.verdict;
    state.rungResults = {
      ...(state.rungResults ?? {}),
      [question.difficulty]: verdictToRungOutcome(score.verdict),
    };
  } else {
    state.propagatedCount += 1;
  }
}

export function applyAnswerToNodeStates(
  currentStates: Record<string, NodeState>,
  dag: DagIndex,
  question: QuestionItem,
  score: ScoreResult,
  confidence: AnswerRecord['confidence'],
  timestamp: string
): Record<string, NodeState> {
  const next = cloneNodeStates(currentStates);
  const primary = next[question.primary_node_id];
  if (!primary) return next;

  applySingleNodeDelta(primary, question, score, confidence, 1.0, true, timestamp);

  for (const secId of question.secondary_node_ids ?? []) {
    const sec = next[secId];
    if (sec && secId !== question.primary_node_id) {
      applySingleNodeDelta(sec, question, score, confidence, 0.35, false, timestamp);
    }
  }

  // DAG Belief Propagation
  if (score.verdict === 'solid_hit' && question.difficulty >= 2) {
    const prereqs = getPrereqsByHop(dag, question.primary_node_id, 2);
    const isHigh = question.difficulty >= 3;
    for (const { id, hop } of prereqs) {
      const target = next[id];
      if (!target) continue;
      const w = hop === 1 ? (isHigh ? 0.42 : 0.28) : isHigh ? 0.18 : 0.12;
      if (target.theta < primary.theta) {
        target.theta = clamp(
          target.theta + w * (primary.theta - target.theta),
          THETA_MIN,
          THETA_MAX
        );
        target.mastery = sigmoid(target.theta);
      }
      target.uncertainty = Math.max(0.42, target.uncertainty * (isHigh ? 0.82 : 0.88));
      target.propagatedCount += 1;
    }
  } else if (score.rawScore === 0 && question.difficulty <= 2) {
    const dependents = getDirectDependents(dag, question.primary_node_id);
    for (const depId of dependents) {
      const target = next[depId];
      if (!target) continue;
      if (target.theta > primary.theta - 0.2) {
        target.theta = clamp(
          target.theta - 0.32 * (target.theta - primary.theta),
          THETA_MIN,
          THETA_MAX
        );
        target.mastery = sigmoid(target.theta);
      }
      target.uncertainty = Math.max(target.uncertainty, 0.62);
    }
  }

  return next;
}

export function classifyNodeQuadrant(state: NodeState): NodeQuadrant {
  if (state.directCount === 0 && state.uncertainty > 0.58) {
    return 'unexplored';
  }
  const hasConfidentMisconception = state.misconceptions.some((m) => m.isConfident);
  if (
    ((state.directCount >= 1 &&
      state.mastery >= 0.68 &&
      state.uncertainty <= 0.56 &&
      !state.luckyHitFlag &&
      !hasConfidentMisconception) ||
      (state.directCount === 0 &&
        state.propagatedCount >= 1 &&
        state.mastery >= 0.7 &&
        state.uncertainty <= 0.58))
  ) {
    return 'mastered';
  }
  if (
    state.mastery <= 0.38 ||
    (state.minFailedDifficulty !== null &&
      state.minFailedDifficulty <= 2 &&
      state.maxVerifiedDifficulty < 3)
  ) {
    return 'blind_spot';
  }
  return 'shaky';
}

export function getMasteryBadgeKind(
  state: NodeState
): 'direct_mastered' | 'inferred_mastered' | null {
  if (classifyNodeQuadrant(state) !== 'mastered') return null;
  return state.directCount >= 1 ? 'direct_mastered' : 'inferred_mastered';
}

export function computeDomainSummaries(
  domains: DomainInfo[],
  nodes: ConceptNode[],
  nodeStates: Record<string, NodeState>
): DomainSummary[] {
  return domains.map((d) => {
    const dNodes = nodes.filter((n) => n.domain_id === d.id);
    let masterySum = 0;
    let uncSum = 0;
    let answeredCount = 0;
    let masteredCount = 0;
    let shakyCount = 0;
    let blindSpotCount = 0;
    let unexploredCount = 0;

    for (const n of dNodes) {
      const st = nodeStates[n.id] ?? createInitialNodeState(n);
      masterySum += st.mastery;
      uncSum += st.uncertainty;
      answeredCount += st.directCount;
      const q = classifyNodeQuadrant(st);
      if (q === 'mastered') masteredCount++;
      else if (q === 'shaky') shakyCount++;
      else if (q === 'blind_spot') blindSpotCount++;
      else unexploredCount++;
    }

    const total = dNodes.length || 1;
    return {
      domainId: d.id,
      name: d.name,
      shortName: d.short_name,
      color: d.color,
      mastery: masterySum / total,
      uncertainty: uncSum / total,
      answeredCount,
      masteredCount,
      shakyCount,
      blindSpotCount,
      unexploredCount,
      totalNodes: dNodes.length,
    };
  });
}

export function isAnswerCalibrated(h: AnswerRecord): boolean {
  if (h.isDontKnow) return true;
  const isHit = h.rawScore === 1;
  return (
    (isHit && h.confidence === 'sure') ||
    (!isHit && h.confidence !== 'sure') ||
    (h.rawScore > 0 && h.rawScore < 1 && h.confidence === 'unsure')
  );
}

export function getTotalAnsweredCount(profile: UserProfile): number {
  return Math.max(profile.history.length, profile.cookieStats?.totalAnswered ?? 0);
}

export function getCalibrationAlignedCount(
  history: AnswerRecord[],
  cookieStats?: UserProfile['cookieStats']
): number {
  if (history.length > 0) {
    let aligned = 0;
    for (const h of history) {
      if (isAnswerCalibrated(h)) aligned += 1;
    }
    return aligned;
  }
  return cookieStats?.alignedCount ?? 0;
}

export function computeCalibrationAccuracy(
  history: AnswerRecord[],
  cookieStats?: UserProfile['cookieStats']
): number {
  if (history.length === 0) {
    if (cookieStats && cookieStats.totalAnswered > 0) {
      return clamp(cookieStats.alignedCount / cookieStats.totalAnswered, 0, 1);
    }
    return 1.0;
  }
  let aligned = 0;
  for (const h of history) {
    if (isAnswerCalibrated(h)) aligned += 1;
  }
  return aligned / history.length;
}

export function getOverallQuadrantCounts(
  nodeStates: Record<string, NodeState>
): Record<NodeQuadrant, number> {
  const counts: Record<NodeQuadrant, number> = {
    mastered: 0,
    shaky: 0,
    blind_spot: 0,
    unexplored: 0,
  };
  for (const st of Object.values(nodeStates)) {
    counts[classifyNodeQuadrant(st)] += 1;
  }
  return counts;
}

export function buildMilestoneSnapshot(
  label: string,
  profile: UserProfile,
  bundle: QuestionBankBundle
): MilestoneSnapshot {
  const summaries = computeDomainSummaries(
    bundle.ontology.domains,
    bundle.ontology.nodes,
    profile.nodeStates
  );
  const domainMastery = {} as Record<DomainId, number>;
  for (const s of summaries) {
    domainMastery[s.domainId] = Number(s.mastery.toFixed(4));
  }
  return {
    id: `ms_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    label: label.trim() || `快照 ${new Date().toISOString().slice(0, 10)}`,
    createdAt: new Date().toISOString(),
    totalAnswered: profile.history.length,
    quadrants: getOverallQuadrantCounts(profile.nodeStates),
    domainMastery,
  };
}

export interface AdaptiveSelectionInput {
  bundle: QuestionBankBundle;
  dag?: DagIndex;
  nodeStates: Record<string, NodeState>;
  answeredQuestionIds: string[];
  mode: 'adaptive_panorama' | 'targeted_deep_dive';
  domainFocus?: DomainFocus;
  targetCount: number;
  selectedDomains?: DomainId[];
  selectedQuadrants?: NodeQuadrant[];
  focusNodeIds?: string[];
  lastAnswer?: AnswerRecord | null;
}

export function selectNextAdaptiveQuestion(
  input: AdaptiveSelectionInput
): { question: QuestionItem; reasonTag: string } | null {
  const {
    bundle,
    nodeStates,
    answeredQuestionIds,
    mode,
    domainFocus = 'embodied_centric',
    targetCount,
    selectedDomains,
    selectedQuadrants,
    focusNodeIds,
    lastAnswer,
  } = input;
  const dag = input.dag ?? buildDagIndex(bundle.ontology.nodes);
  const answeredSet = new Set(answeredQuestionIds);

  let candidates = bundle.questions.filter((q) => !answeredSet.has(q.id));

  if (mode === 'targeted_deep_dive') {
    const scoped = candidates.filter((q) => {
      if (focusNodeIds && focusNodeIds.length > 0) {
        return focusNodeIds.includes(q.primary_node_id);
      }
      const domainOk =
        !selectedDomains ||
        selectedDomains.length === 0 ||
        selectedDomains.includes(q.domain_id);
      const st = nodeStates[q.primary_node_id];
      const quad = st ? classifyNodeQuadrant(st) : 'unexplored';
      const quadOk =
        !selectedQuadrants ||
        selectedQuadrants.length === 0 ||
        selectedQuadrants.includes(quad);
      return domainOk && quadOk;
    });
    if (scoped.length > 0) {
      candidates = scoped;
    } else if (!focusNodeIds || focusNodeIds.length === 0) {
      const domainFallback = candidates.filter(
        (q) =>
          !selectedDomains ||
          selectedDomains.length === 0 ||
          selectedDomains.includes(q.domain_id)
      );
      if (domainFallback.length > 0) candidates = domainFallback;
    } else {
      return null;
    }
  }

  if (candidates.length === 0) return null;

  // Compute lowest unanswered difficulty per node to enforce bottom-up ladder entry
  const minAvailDiffByNode = new Map<string, number>();
  for (const q of candidates) {
    const prev = minAvailDiffByNode.get(q.primary_node_id);
    if (prev === undefined || q.difficulty < prev) {
      minAvailDiffByNode.set(q.primary_node_id, q.difficulty);
    }
  }

  const domainCounts: Record<string, number> = {};
  for (const d of bundle.ontology.domains) domainCounts[d.id] = 0;
  for (const qId of answeredQuestionIds) {
    const q = bundle.questionMap[qId];
    if (q) domainCounts[q.domain_id] = (domainCounts[q.domain_id] ?? 0) + 1;
  }
  const totalSoFar = Math.max(1, answeredQuestionIds.length);
  const equalShare = 1 / bundle.ontology.domains.length;

  const failedPrereqSet = new Set<string>();
  if (lastAnswer && lastAnswer.rawScore === 0) {
    for (const p of getDirectPrerequisites(dag, lastAnswer.primaryNodeId)) {
      const pState = nodeStates[p];
      if (!pState || pState.directCount === 0 || pState.uncertainty > 0.56) {
        failedPrereqSet.add(p);
      }
    }
  }

  let bestQ: QuestionItem | null = null;
  let bestScore = -Infinity;
  let bestReason = '入门阶梯探测';

  for (const q of candidates) {
    const st = nodeStates[q.primary_node_id];
    const theta = st ? st.theta : 0;
    const uncertainty = st ? st.uncertainty : 1.0;
    const beta = itemDifficultyBeta(q.difficulty);
    const p = sigmoid(theta - beta);
    const fisher = p * (1 - p) * 4.0;
    const minAvailDiff = minAvailDiffByNode.get(q.primary_node_id) ?? q.difficulty;

    let score = 0.55 * fisher + 0.72 * uncertainty;
    let reason = '自适应信息探测';

    // Strict bottom-up rung ladder for untested nodes
    if (!st || st.directCount === 0 || st.maxVerifiedDifficulty === 0) {
      if (q.difficulty === minAvailDiff) {
        score += 0.5;
        reason = '入门阶梯首测';
      } else {
        score -= 0.65;
      }
    }

    // Never torture user with higher rungs when a lower rung already failed
    if (
      st &&
      st.minFailedDifficulty !== null &&
      st.maxVerifiedDifficulty < st.minFailedDifficulty &&
      q.difficulty > st.minFailedDifficulty
    ) {
      score -= 0.85;
    }

    if (mode === 'adaptive_panorama') {
      const targetShare =
        domainFocus === 'balanced'
          ? equalShare
          : EMBODIED_CENTRIC_WEIGHTS[q.domain_id] ?? equalShare;
      const currentShare = (domainCounts[q.domain_id] ?? 0) / totalSoFar;
      const balanceBonus = 1.4 * Math.max(0, targetShare - currentShare) * 3.0;
      score += balanceBonus;

      if (q.domain_id === 'embodied_ai' && answeredQuestionIds.length === 0 && domainFocus !== 'balanced') {
        score += 0.45;
      }
      if (st && st.directCount > 0 && !st.luckyHitFlag && targetCount < 45) {
        score -= 0.55 * st.directCount;
      }
    } else {
      // Targeted deep-dive / node retest steps cleanly up the ladder once Rung 1 passes
      if (
        st &&
        st.maxVerifiedDifficulty >= 1 &&
        st.minFailedDifficulty === null &&
        q.difficulty === minAvailDiff
      ) {
        score += 0.6;
        reason = '阶梯进阶深挖';
      } else if (st && st.directCount === 0 && q.difficulty === minAvailDiff) {
        score += 0.4;
        reason = '专项入门首测';
      }
    }

    // Cross-domain prerequisite root-cause probing on failure
    if (failedPrereqSet.has(q.primary_node_id) && q.difficulty === minAvailDiff) {
      score += 0.9;
      reason = '关联前置追根';
    }

    if (st && st.luckyHitFlag && q.difficulty <= (st.maxVerifiedDifficulty || 2) + 1) {
      score += 0.55;
      reason = '模糊区二次核验';
    }

    if (lastAnswer && lastAnswer.primaryNodeId === q.primary_node_id) {
      if (
        lastAnswer.verdict === 'solid_hit' &&
        q.difficulty === minAvailDiff &&
        q.difficulty > lastAnswer.difficulty &&
        mode === 'targeted_deep_dive'
      ) {
        score += 0.65;
        reason = '阶梯进阶深挖';
      } else if (
        lastAnswer.verdict === 'solid_hit' &&
        mode === 'adaptive_panorama' &&
        targetCount < 50
      ) {
        score -= 0.45;
      }
    }

    if (lastAnswer && q.type !== lastAnswer.type) {
      score += 0.06;
    }

    if (
      score > bestScore + 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 && bestQ && q.id < bestQ.id)
    ) {
      bestScore = score;
      bestQ = q;
      bestReason = reason;
    }
  }

  return bestQ ? { question: bestQ, reasonTag: bestReason } : null;
}

export function fnv1aHash(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicShuffle<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Deterministic stratified sampling honoring embodied_centric or balanced weights,
 * prioritizing L1-L3 beginner-to-intermediate progression for fair peer comparison.
 */
export function selectFixedSeedExam(
  bundle: QuestionBankBundle,
  seedString: string,
  count: number,
  domainFocus: DomainFocus = 'embodied_centric'
): string[] {
  const normalizedSeed = `${seedString.trim() || 'LAB-2026'}::${count}::${domainFocus}`;
  const rng = mulberry32(fnv1aHash(normalizedSeed));
  const target = Math.min(count, bundle.questions.length);

  const weights = bundle.ontology.domains.map((d) => ({
    domainId: d.id,
    weight:
      domainFocus === 'balanced'
        ? 1 / bundle.ontology.domains.length
        : EMBODIED_CENTRIC_WEIGHTS[d.id] ?? 1 / bundle.ontology.domains.length,
    picked: 0,
    pool: deterministicShuffle(
      bundle.questions
        .filter((q) => q.domain_id === d.id)
        .sort((a, b) => a.id.localeCompare(b.id)),
      rng
    ).sort((a, b) => {
      // Favor L1/L2 gently in early picks
      const ar = a.difficulty <= 2 ? 0 : 1;
      const br = b.difficulty <= 2 ? 0 : 1;
      return ar - br;
    }),
  }));

  const pickedIds: string[] = [];
  const pickedSet = new Set<string>();
  const pickedNodes = new Set<string>();

  while (pickedIds.length < target) {
    // Pick domain furthest below its target quota
    const available = weights
      .filter((w) => w.pool.some((q) => !pickedSet.has(q.id)))
      .sort((a, b) => {
        const aGap = a.weight * target - a.picked;
        const bGap = b.weight * target - b.picked;
        return bGap - aGap;
      });
    if (available.length === 0) break;

    const bucket = available[0];
    const freshNodeQ = bucket.pool.find(
      (q) => !pickedSet.has(q.id) && !pickedNodes.has(q.primary_node_id)
    );
    const chosen = freshNodeQ ?? bucket.pool.find((q) => !pickedSet.has(q.id));
    if (!chosen) break;

    pickedIds.push(chosen.id);
    pickedSet.add(chosen.id);
    pickedNodes.add(chosen.primary_node_id);
    bucket.picked += 1;
  }

  return deterministicShuffle(pickedIds, rng);
}

export function rebuildNodeStatesFromHistory(
  bundle: QuestionBankBundle,
  history: UserProfile['history']
): Record<string, NodeState> {
  const dag = buildDagIndex(bundle.ontology.nodes);
  let states = createInitialNodeStates(bundle.ontology.nodes);
  for (const record of history) {
    const q = bundle.questionMap[record.questionId];
    if (!q) continue;
    const pseudoScore: ScoreResult = {
      rawScore: record.rawScore,
      isExactCorrect: record.rawScore === 1,
      verdict: record.verdict,
      selectedOptionIds: record.selectedOptionIds,
      correctOptionIds: q.options.filter((o) => o.is_correct).map((o) => o.id),
      triggeredMisconceptions: q.options
        .filter((o) => !o.is_correct && record.selectedOptionIds.includes(o.id))
        .map((o) => ({
          optionId: o.id,
          text: o.text,
          reason: o.misconception ?? '',
        })),
      missedCorrectOptions: [],
    };
    states = applyAnswerToNodeStates(
      states,
      dag,
      q,
      pseudoScore,
      record.confidence,
      record.timestamp
    );
  }
  return states;
}
