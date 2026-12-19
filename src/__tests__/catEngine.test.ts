import { describe, expect, it } from 'vitest';
import { loadQuestionBank } from '../data/loadBank';
import {
  applyAnswerToNodeStates,
  buildMilestoneSnapshot,
  classifyNodeQuadrant,
  computeCalibrationAccuracy,
  createInitialNodeStates,
  describeNodeProgress,
  hasFullMastery,
  restoreRungDetails,
  selectFixedSeedExam,
  selectNodeRetest,
  selectTopicQuestions,
  selectNextAdaptiveQuestion,
} from '../engine/catEngine';
import {
  deserializeProfileFromCookieValue,
  serializeProfileToCookieValue,
} from '../engine/cookieStorage';
import { buildDagIndex } from '../engine/dag';
import {
  buildFullProfileArchive,
  buildOptimizationBundle,
  buildProfileExportPayload,
  migrateArchiveToProfile,
} from '../engine/exportBundle';
import { getDisplayedOptions } from '../engine/optionShuffle';
import { scoreResponse } from '../engine/scoring';
import { buildNodeStudyPrompt, buildPhDStudyRoadmapPrompt } from '../engine/studyPrompt';
import type { AnswerRecord, ConfidenceLevel, QuestionItem, UserProfile } from '../types/benchmark';

describe('v2 Scoring, Option Shuffling, Beginner CAT+DAG & Study Prompts', () => {
  const bundle = loadQuestionBank();
  const dag = buildDagIndex(bundle.ontology.nodes);

  const sampleSingle: QuestionItem = {
    id: 'test_s1',
    domain_id: 'embodied_ai',
    primary_node_id: 'emb_vla_token_arch',
    difficulty: 3,
    type: 'single_choice',
    stem: 'test stem',
    options: [
      { id: 'A', text: 'wrong', is_correct: false, misconception: 'wrong reason A' },
      { id: 'B', text: 'right', is_correct: true, rationale: 'correct reason B' },
      { id: 'C', text: 'wrong2', is_correct: false, misconception: 'wrong reason C' },
      { id: 'D', text: 'wrong3', is_correct: false, misconception: 'wrong reason D' },
    ],
    explanation: 'explanation',
  };

  it('shuffles options deterministically with sequential A-D display labels', () => {
    const q = bundle.questions[0];
    const run1 = getDisplayedOptions(q, 'sess::s1::0');
    const run1Again = getDisplayedOptions(q, 'sess::s1::0');
    expect(run1.map((x) => x.canonicalId)).toEqual(run1Again.map((x) => x.canonicalId));
    expect(run1.map((x) => x.displayLabel)).toEqual(['A', 'B', 'C', 'D']);

    // Across 20 distinct shuffle keys, correct option canonical position should appear in multiple visual slots
    const seenLabels = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const disp = getDisplayedOptions(q, `sess::trial_${i}::0`);
      const correctEntry = disp.find((x) => x.option.is_correct)!;
      seenLabels.add(correctEntry.displayLabel);
    }
    expect(seenLabels.size).toBeGreaterThanOrEqual(3);
  });

  it('always starts untested nodes from their lowest-difficulty rung (L1/L2) in embodied-centric mode', () => {
    const init = createInitialNodeStates(bundle.ontology.nodes);
    const first = selectNextAdaptiveQuestion({
      bundle,
      dag,
      nodeStates: init,
      answeredQuestionIds: [],
      mode: 'adaptive_panorama',
      domainFocus: 'embodied_centric',
      targetCount: 35,
    });
    expect(first).not.toBeNull();
    expect(first!.question.domain_id).toBe('embodied_ai');
    expect(first!.question.difficulty).toBe(1);
  });

  it('tracks per-rung outcomes and propagates upward belief on solid L2+ hit', () => {
    const init = createInitialNodeStates(bundle.ontology.nodes);
    const score = scoreResponse(sampleSingle, ['B'], false, 'sure');
    const next = applyAnswerToNodeStates(init, dag, sampleSingle, score, 'sure', new Date().toISOString());

    expect(next['emb_vla_token_arch'].rungResults?.[3]).toBe('pass');
    expect(next['emb_vla_token_arch'].mastery).toBeGreaterThan(0.65);
    expect(classifyNodeQuadrant(next['emb_vla_token_arch'])).toBe('mastered');
    expect(next['gw_flow_matching'].propagatedCount).toBeGreaterThan(0);
    expect(next['gw_flow_matching'].mastery).toBeGreaterThan(0.5);
  });

  it('generates rich AI tutoring prompts and milestone snapshots', () => {
    const init = createInitialNodeStates(bundle.ontology.nodes);
    const score = scoreResponse(sampleSingle, ['A'], false, 'sure');
    const next = applyAnswerToNodeStates(init, dag, sampleSingle, score, 'sure', new Date().toISOString());

    const nodePrompt = buildNodeStudyPrompt(
      bundle.nodeMap['emb_vla_token_arch'],
      next['emb_vla_token_arch'],
      bundle,
      dag,
      next
    );
    expect(nodePrompt).toContain('emb_vla_token_arch');
    expect(nodePrompt).toContain('wrong reason A');

    const profile: UserProfile = {
      schemaVersion: '2.0.0',
      profileId: 'p1',
      displayName: 'PhD',
      ontologyVersion: bundle.ontology.version,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      nodeStates: next,
      history: [],
      critiques: {},
    };
    const roadmap = buildPhDStudyRoadmapPrompt(profile, bundle, dag);
    expect(roadmap).toContain('盲区');
    const snap = buildMilestoneSnapshot('初测', profile, bundle);
    expect(snap.label).toBe('初测');
    expect(snap.domainMastery.embodied_ai).toBeGreaterThan(0);
  });

  it('produces identical embodied-centric exams for the same fixed seed', () => {
    const a = selectFixedSeedExam(bundle, 'LAB-2026', 30, 'embodied_centric');
    const b = selectFixedSeedExam(bundle, 'LAB-2026', 30, 'embodied_centric');
    expect(a.length).toBe(30);
    expect(a).toEqual(b);

    const embCount = a.filter((id) => bundle.questionMap[id].domain_id === 'embodied_ai').length;
    expect(embCount).toBeGreaterThanOrEqual(9);
  });

  it('never leaks API keys in exported optimization bundles', () => {
    const profile: UserProfile = {
      schemaVersion: '2.0.0',
      profileId: 'p1',
      displayName: 'tester',
      ontologyVersion: bundle.ontology.version,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      nodeStates: createInitialNodeStates(bundle.ontology.nodes),
      history: [],
      critiques: {},
    };
    const serialized = JSON.stringify(buildOptimizationBundle(profile, bundle));
    expect(serialized.includes('apiKey')).toBe(false);
    expect(serialized.includes('sk-')).toBe(false);
  });

  it('round-trips full 64-node / full-bank Chinese profile inside a single <3500-char browser Cookie', () => {
    const states = createInitialNodeStates(bundle.ontology.nodes);
    bundle.ontology.nodes.forEach((n, idx) => {
      const st = states[n.id];
      st.theta = -1.5 + (idx % 10) * 0.35;
      st.mastery = 1 / (1 + Math.exp(-st.theta));
      st.uncertainty = 0.25 + (idx % 5) * 0.08;
      st.directCount = 3;
      st.propagatedCount = 2;
      st.correctCount = 2;
      st.wrongCount = 1;
      st.dontKnowCount = 0;
      st.maxVerifiedDifficulty = 3;
      st.minFailedDifficulty = 4;
      st.luckyHitFlag = idx % 3 === 0;
      st.rungResults = { 1: 'pass', 2: 'pass', 3: idx % 2 === 0 ? 'shaky' : 'fail' };
    });

    const allQIds = bundle.questions.map((q) => q.id);
    const fullProfile: UserProfile = {
      schemaVersion: '2.0.0',
      profileId: 'prof_full_test',
      displayName: '具身师兄测试',
      ontologyVersion: bundle.ontology.version,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      nodeStates: states,
      history: [],
      critiques: {},
      cookieStats: {
        totalAnswered: allQIds.length,
        alignedCount: 150,
        answeredQuestionIds: allQIds,
      },
    };

    const encoded = serializeProfileToCookieValue(fullProfile, bundle);
    expect(encoded.length).toBeLessThan(3500);
    // Must contain only URL-safe base64 characters (no ';', '=', ',', or whitespace)
    expect(/^[A-Za-z0-9_-]+$/.test(encoded)).toBe(true);

    const decoded = deserializeProfileFromCookieValue(encoded, bundle);
    expect(decoded).not.toBeNull();
    expect(decoded!.displayName).toBe('具身师兄测试');
    expect(decoded!.profileId).toBe('prof_full_test');
    expect(decoded!.cookieStats.totalAnswered).toBe(allQIds.length);
    expect(decoded!.cookieStats.alignedCount).toBe(150);
    expect(decoded!.cookieStats.answeredQuestionIds.length).toBe(allQIds.length);
    expect(
      computeCalibrationAccuracy([], decoded!.cookieStats)
    ).toBeCloseTo(150 / allQIds.length, 4);

    for (const n of bundle.ontology.nodes) {
      const orig = states[n.id];
      const rest = decoded!.nodeStates[n.id];
      expect(Math.abs(rest.mastery - orig.mastery)).toBeLessThanOrEqual(0.005);
      expect(rest.directCount).toBe(3);
      expect(rest.luckyHitFlag).toBe(orig.luckyHitFlag);
      expect(rest.rungResults).toEqual(orig.rungResults);
    }
  });

  it('exports lossless FullProfileArchive with forward-compatible migration and desensitized peer card', () => {
    const states = createInitialNodeStates(bundle.ontology.nodes);
    states['emb_frames_se3'].theta = 1.2;
    states['emb_frames_se3'].mastery = 1 / (1 + Math.exp(-1.2));
    states['emb_frames_se3'].directCount = 2;
    states['emb_frames_se3'].rungResults = { 1: 'pass', 2: 'pass' };

    const profile: UserProfile = {
      schemaVersion: '2.0.0',
      profileId: 'prof_phd',
      displayName: '具身博士',
      ontologyVersion: bundle.ontology.version,
      createdAt: '2026-12-19T00:00:00.000Z',
      updatedAt: '2026-12-19T12:00:00.000Z',
      nodeStates: states,
      history: [
        {
          id: 'ans_1',
          sessionId: 's1',
          questionId: 'emb_q01',
          domainId: 'embodied_ai',
          primaryNodeId: 'emb_frames_se3',
          difficulty: 1,
          type: 'single_choice',
          selectedOptionIds: ['C'],
          isDontKnow: false,
          confidence: 'sure',
          rawScore: 1,
          verdict: 'solid_hit',
          timeSpentMs: 4200,
          timestamp: '2026-12-19T12:00:00.000Z',
        },
      ],
      critiques: {
        emb_q01: {
          questionId: 'emb_q01',
          tags: ['great_question'],
          note: '很直观',
          updatedAt: '2026-12-19T12:00:00.000Z',
        },
      },
      milestones: [buildMilestoneSnapshot('初测快照', {
        schemaVersion: '2.0.0',
        profileId: 'prof_phd',
        displayName: '具身博士',
        ontologyVersion: bundle.ontology.version,
        createdAt: '2026-12-19T00:00:00.000Z',
        updatedAt: '2026-12-19T12:00:00.000Z',
        nodeStates: states,
        history: [],
        critiques: {},
      }, bundle)],
    };

    const full = buildFullProfileArchive(profile, bundle, 'brunch-life');
    const serializedFull = JSON.stringify(full);
    expect(serializedFull.includes('githubToken')).toBe(false);
    expect(serializedFull.includes('apiKey')).toBe(false);

    // Simulate ontology evolution: drop one node from saved archive before migrating
    const cloned = JSON.parse(serializedFull);
    delete cloned.nodeStates['emb_teleop_data_flywheel'];
    const migrated = migrateArchiveToProfile(cloned, bundle);
    expect(migrated).not.toBeNull();
    expect(migrated!.history.length).toBe(1);
    expect(migrated!.critiques['emb_q01'].note).toBe('很直观');
    expect(migrated!.milestones?.length).toBe(1);
    expect(migrated!.nodeStates['emb_frames_se3'].rungResults).toEqual({ 1: 'pass', 2: 'pass' });
    // Dropped/new node cleanly re-initialized
    expect(migrated!.nodeStates['emb_teleop_data_flywheel'].directCount).toBe(0);

    // Peer share card must omit private history/critiques/milestones
    const peerCard = buildProfileExportPayload(profile, bundle) as unknown as Record<string, unknown>;
    expect(peerCard.history).toBeUndefined();
    expect(peerCard.critiques).toBeUndefined();
    expect(peerCard.milestones).toBeUndefined();
    expect(peerCard.domainSummaries).toBeDefined();
  });
});

describe('Direct progress and four-level retests', () => {
  const bundle = loadQuestionBank();
  const dag = buildDagIndex(bundle.ontology.nodes);
  const initial = () => createInitialNodeStates(bundle.ontology.nodes);
  const node = 'emb_frames_se3';
  const first = bundle.questionMap.emb_q01;
  const stamp = '2026-12-19T00:00:00.000Z';

  function answer(states: ReturnType<typeof initial>, q: QuestionItem, confidence: ConfidenceLevel = 'sure',
                  kind: 'correct' | 'skip' | 'wrong' | 'partial' = 'correct') {
    const ids = q.options.filter(o => o.is_correct).map(o => o.id);
    const selected = kind === 'wrong' ? [q.options.find(o => !o.is_correct)!.id]
      : kind === 'partial' ? ids.slice(0, 1) : ids;
    return applyAnswerToNodeStates(states, dag, q,
      scoreResponse(q, selected, kind === 'skip', confidence), confidence, stamp);
  }

  it('credits one level without inferring whole-node mastery, even after repeat attempts', () => {
    for (const q of bundle.questions.filter(q => q.difficulty === 1)) {
      const s = answer(answer(initial(), q), q)[q.primary_node_id];
      expect(describeNodeProgress(s)).toMatchObject({ quadrant: 'mastered', label: 'L1 通过' });
      expect(hasFullMastery(s)).toBe(false);
    }
  });

  it('reports uncertainty, guessing, misses, partial selection and skipping separately', () => {
    expect(answer(initial(), first, 'guess')[node].rungResults?.[1]).toBe('guess');
    expect(answer(initial(), first, 'unsure')[node].rungResults?.[1]).toBe('unsure');
    expect(answer(initial(), first, 'sure', 'skip')[node].rungResults?.[1]).toBe('skipped');
    expect(answer(initial(), first, 'unsure', 'wrong')[node].rungResults?.[1]).toBe('fail');
    const multi = bundle.questions.find(q => q.type === 'multi_choice')!;
    const partial = answer(initial(), multi, 'sure', 'partial')[multi.primary_node_id];
    expect(partial.rungResults?.[multi.difficulty]).toBe('partial');
    expect(partial.luckyHitFlag).toBe(false);
    expect(classifyNodeQuadrant(partial)).toBe('shaky');
  });

  it('does not turn related-node propagation into a direct result', () => {
    let states = initial();
    for (const q of bundle.questions.filter(q => q.domain_id === 'embodied_ai')) states = answer(states, q);
    const indirect = Object.values(states).filter(n => n.propagatedCount && !n.directCount);
    expect(indirect.length).toBeGreaterThan(0);
    for (const state of indirect) expect(classifyNodeQuadrant(state)).toBe('unexplored');
  });

  it('retests L1 to L4, repairs stale flags without deleting history, and can regress again', () => {
    let states = answer(initial(), first, 'sure', 'wrong');
    expect(states[node].rungResults?.[1]).toBe('mistake');
    const answeredQuestionIds: string[] = [];
    for (const difficulty of [1, 2, 3, 4]) {
      const ids = selectNodeRetest(bundle, node, { history: [] });
      const q = bundle.questionMap[ids[answeredQuestionIds.length]];
      expect(q.difficulty).toBe(difficulty);
      answeredQuestionIds.push(q.id);
      states = answer(states, q);
      expect(states[node].minFailedDifficulty).toBeNull();
      expect(hasFullMastery(states[node])).toBe(difficulty === 4);
    }
    expect(describeNodeProgress(states[node]).label).toBe('全阶掌握');
    expect(states[node].misconceptions).toHaveLength(1);
    states = answer(states, first, 'guess');
    expect(describeNodeProgress(states[node]).label).toBe('L1 猜对');
    expect(hasFullMastery(states[node])).toBe(false);
    states = answer(states, first);
    expect(states[node].luckyHitFlag).toBe(false);
    expect(hasFullMastery(states[node])).toBe(true);
    states = answer(states, bundle.questionMap.emb_q02, 'unsure', 'wrong');
    expect(describeNodeProgress(states[node])).toMatchObject({ quadrant: 'shaky', label: 'L2 未通过' });
  });

  it('retains the v2 answered bit positions and round-trips the new details', () => {
    const oldIds = bundle.questions.filter(q => !/^v\d+_/.test(q.id))
      .map(q => q.id).sort((a,b) => a.localeCompare(b));
    expect(oldIds.length).toBe(192);
    const oldMask = new Uint8Array(24);
    const indexes = [0, 21, 78, 124, 191];
    for (const i of indexes) oldMask[i >> 3] |= 1 << (i & 7);
    const oldCookie = btoa(JSON.stringify({ v: 2, id: 'old', n: 'test', a: indexes.length, c: 0,
      q: btoa(String.fromCharCode(...oldMask)), s: {} }));
    const restored = deserializeProfileFromCookieValue(oldCookie, bundle)!;
    expect(restored.cookieStats.answeredQuestionIds).toEqual(indexes.map(i => oldIds[i]));
    const states = initial();
    states[node].directCount = 4;
    states[node].rungResults = { 1: 'guess', 2: 'unsure', 3: 'partial', 4: 'skipped' };
    const profile: UserProfile = { schemaVersion: '2.0.0', profileId: 'old', displayName: 'test',
      ontologyVersion: bundle.ontology.version, createdAt: stamp, updatedAt: stamp,
      nodeStates: states, history: [], critiques: {}, cookieStats: restored.cookieStats };
    const encoded = serializeProfileToCookieValue(profile, bundle);
    expect(deserializeProfileFromCookieValue(encoded, bundle)!.nodeStates[node].rungResults)
      .toEqual(states[node].rungResults);
  });

  it('enriches a legacy ambiguous result only when the direct history is complete', () => {
    const states = initial();
    states[node].directCount = 1;
    states[node].rungResults = { 1: 'shaky' };
    restoreRungDetails(states, []);
    expect(states[node].rungResults[1]).toBe('shaky');
    const h: AnswerRecord = { id: 'a', sessionId: 's', questionId: first.id,
      primaryNodeId: node, domainId: first.domain_id, type: first.type, difficulty: 1,
      confidence: 'unsure', verdict: 'lucky_or_shaky_hit', selectedOptionIds: ['C'],
      rawScore: 1, isDontKnow: false, timeSpentMs: 10, timestamp: stamp };
    restoreRungDetails(states, [h]);
    expect(states[node].rungResults[1]).toBe('unsure');
  });

  it('keeps paper sets disjoint, in increasing difficulty, with primary sources', () => {
    const ids = new Set<string>();
    for (const [topic, count] of [['RUA', 6], ['Skydive', 4], ['经典架构', 16]] as const) {
      const set = selectTopicQuestions(bundle, topic);
      expect(set).toHaveLength(count);
      let level = 0;
      for (const id of set) {
        ids.add(id);
        const item = bundle.questionMap[id];
        expect(item.difficulty).toBeGreaterThanOrEqual(level);
        level = item.difficulty;
        expect(item.references?.[0]).toMatch(/https:\/\/(arxiv\.org|openai\.com)\//);
      }
    }
    expect(ids.size).toBe(26);
  });

  it('rotates previously answered variants without inflating the level count', () => {
    for (const n of bundle.ontology.nodes) {
      const original = selectNodeRetest(bundle, n.id, { history: [] });
      const second = selectNodeRetest(bundle, n.id, { history: [], cookieStats: {
        totalAnswered: 4, alignedCount: 4, answeredQuestionIds: original,
      }});
      expect(second.map(id => bundle.questionMap[id].difficulty)).toEqual([1, 2, 3, 4]);
      const changed = second.findIndex((id, i) => id !== original[i]);
      expect(changed).toBeGreaterThanOrEqual(0);
      const states = answer(answer(initial(), bundle.questionMap[original[changed]]),
        bundle.questionMap[second[changed]]);
      expect(describeNodeProgress(states[n.id]).label).toBe('L' + (changed+1) + ' 通过');
      expect(hasFullMastery(states[n.id])).toBe(false);
    }
  });
});
