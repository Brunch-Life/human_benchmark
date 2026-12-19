import { describe, expect, it } from 'vitest';
import { loadQuestionBank } from '../data/loadBank';
import {
  applyAnswerToNodeStates,
  buildMilestoneSnapshot,
  classifyNodeQuadrant,
  computeCalibrationAccuracy,
  createInitialNodeStates,
  selectFixedSeedExam,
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
import type { QuestionItem, UserProfile } from '../types/benchmark';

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

  it('round-trips full 64-node / 192-question Chinese profile inside a single <3500-char browser Cookie', () => {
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
    expect(decoded!.cookieStats.totalAnswered).toBe(192);
    expect(decoded!.cookieStats.alignedCount).toBe(150);
    expect(decoded!.cookieStats.answeredQuestionIds.length).toBe(192);
    expect(
      computeCalibrationAccuracy([], decoded!.cookieStats)
    ).toBeCloseTo(150 / 192, 4);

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
