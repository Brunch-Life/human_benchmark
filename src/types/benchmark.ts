export type DomainId =
  | 'math_code'
  | 'ml_dl'
  | 'llm_vlm'
  | 'rl'
  | 'gen_world'
  | 'embodied_ai'
  | 'ai_infra';

export type DomainFocus = 'embodied_centric' | 'balanced';

export type QuestionType =
  | 'single_choice'
  | 'multi_choice'
  | 'code_debug'
  | 'scenario_diagnosis';

export type ConfidenceLevel = 'sure' | 'unsure' | 'guess';

export type ResponseVerdict =
  | 'solid_hit'
  | 'lucky_or_shaky_hit'
  | 'partial_hit'
  | 'confident_misconception'
  | 'clean_blind_spot'
  | 'clean_dont_know';

export type NodeQuadrant =
  | 'mastered'
  | 'shaky'
  | 'blind_spot'
  | 'unexplored';

export type RungOutcome = 'pass' | 'unsure' | 'guess' | 'partial' | 'mistake' | 'fail' | 'skipped' | 'shaky';

// 'shaky' is the legacy aggregate; never infer a guess from an old summary.
export const RUNG_LABEL: Record<RungOutcome, string> = {
  pass: '通过', unsure: '答对但不确定', guess: '猜对', partial: '漏选',
  mistake: '有把握但答错', fail: '未通过', skipped: '跳过', shaky: '待复核',
};

export type CritiqueTag =
  | 'too_easy'
  | 'too_niche'
  | 'ambiguous'
  | 'missed_core'
  | 'great_question'
  | 'want_deeper';

export interface DomainInfo {
  id: DomainId;
  name: string;
  short_name: string;
  color: string;
  description: string;
}

export interface ConceptNode {
  id: string;
  domain_id: DomainId;
  cluster: string;
  title: string;
  description: string;
  key_keywords: string[];
  prerequisites: string[];
}

export interface OntologyData {
  version: string;
  title: string;
  description: string;
  domains: DomainInfo[];
  nodes: ConceptNode[];
}

export interface QuestionOption {
  id: string;
  text: string;
  is_correct: boolean;
  misconception?: string;
  rationale?: string;
}

export interface QuestionItem {
  id: string;
  domain_id: DomainId;
  primary_node_id: string;
  secondary_node_ids?: string[];
  difficulty: 1 | 2 | 3 | 4 | 5;
  type: QuestionType;
  stem: string;
  code_snippet?: string | null;
  code_language?: string;
  options: QuestionOption[];
  explanation: string;
  references?: string[];
  tags?: string[];
}

export interface HighRiskMisconception {
  questionId: string;
  nodeId: string;
  domainId: DomainId;
  optionIds: string[];
  misconceptions: string[];
  timestamp: string;
  isConfident: boolean;
}

export interface NodeState {
  nodeId: string;
  domainId: DomainId;
  theta: number; // [-3.2, 3.2], 0 -> 0.50 mastery
  mastery: number; // sigmoid(theta) in (0,1)
  uncertainty: number; // [0.15, 1.0]
  directCount: number;
  propagatedCount: number;
  correctCount: number;
  wrongCount: number;
  dontKnowCount: number;
  maxVerifiedDifficulty: number;
  minFailedDifficulty: number | null;
  luckyHitFlag: boolean;
  lastVerdict: ResponseVerdict | null;
  rungResults?: Record<number, RungOutcome>;
  misconceptions: HighRiskMisconception[];
}

export interface ScoreResult {
  rawScore: number; // 0..1
  isExactCorrect: boolean;
  verdict: ResponseVerdict;
  selectedOptionIds: string[];
  correctOptionIds: string[];
  triggeredMisconceptions: Array<{
    optionId: string;
    text: string;
    reason: string;
  }>;
  missedCorrectOptions: Array<{
    optionId: string;
    text: string;
    reason: string;
  }>;
}

export interface AnswerRecord {
  id: string;
  sessionId: string;
  questionId: string;
  domainId: DomainId;
  primaryNodeId: string;
  difficulty: number;
  type: QuestionType;
  selectedOptionIds: string[];
  isDontKnow: boolean;
  confidence: ConfidenceLevel;
  rawScore: number;
  verdict: ResponseVerdict;
  reasonTag?: string;
  timeSpentMs: number;
  timestamp: string;
  llmProbeResult?: LLMProbeRecord;
}

export interface QuestionCritique {
  questionId: string;
  tags: CritiqueTag[];
  note: string;
  updatedAt: string;
}

export interface LLMProbeMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LLMProbeRecord {
  messages: LLMProbeMessage[];
  rubricScore?: number; // 0..10 optional qualitative score (kept separate from objective benchmark)
  rubricSummary?: string;
  completedAt: string;
}

export interface LLMConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export const PAPER_TOPICS = ['RUA', 'Skydive', '经典架构'] as const;
export type PaperTopic = typeof PAPER_TOPICS[number];

export type ExamMode = 'adaptive_panorama' | 'targeted_deep_dive' | 'fixed_seed';

export type FeedbackTiming = 'instant' | 'deferred';

export interface ActiveSession {
  id: string;
  mode: ExamMode;
  domainFocus?: DomainFocus;
  feedbackTiming: FeedbackTiming;
  targetCount: number;
  seed?: string;
  selectedDomains?: DomainId[];
  selectedQuadrants?: NodeQuadrant[];
  focusNodeIds?: string[];
  allowRepeat?: boolean;
  topic?: PaperTopic;
  orderedQuestionIds?: string[]; // Seeded tests, topic sets and four-level retests
  answeredQuestionIds: string[];
  currentQuestionId: string | null;
  currentReasonTag: string;
  currentSubmittedAnswer: AnswerRecord | null;
  questionStartedAt: number;
  startedAt: string;
}

export interface MilestoneSnapshot {
  id: string;
  label: string;
  createdAt: string;
  totalAnswered: number;
  quadrants: Record<NodeQuadrant, number>;
  domainMastery: Record<DomainId, number>;
}

export interface CookieStats {
  totalAnswered: number;
  alignedCount: number;
  answeredQuestionIds: string[];
}

export interface UserProfile {
  schemaVersion: '2.0.0' | '1.0.0';
  profileId: string;
  displayName: string;
  affiliation?: string;
  ontologyVersion: string;
  createdAt: string;
  updatedAt: string;
  nodeStates: Record<string, NodeState>;
  history: AnswerRecord[];
  critiques: Record<string, QuestionCritique>;
  milestones?: MilestoneSnapshot[];
  cookieStats?: CookieStats;
}

export type AccountMode = 'guest' | 'user';

export type SyncProvider = 'local' | 'github_gist';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface AccountSession {
  mode: AccountMode;
  userId: string; // 'guest' when mode === 'guest'
  displayName: string;
  avatarUrl?: string;
  githubId?: number;
  syncedProfileAt?: string;
  syncProvider: SyncProvider;
  gistId?: string;
  githubToken?: string; // Stored only locally in browser; NEVER exported
  lastSyncedAt?: string;
}

export interface KnownAccountSummary {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  syncProvider: SyncProvider;
  gistId?: string;
  lastActiveAt: string;
}

export interface FullProfileArchive extends PeerProfileSnapshot {
  archiveType: 'human_benchmark_full_archive';
  userId?: string;
  createdAt: string;
  updatedAt: string;
  history: AnswerRecord[];
  critiques: Record<string, QuestionCritique>;
  milestones: MilestoneSnapshot[];
  cookieStats?: CookieStats;
}

export interface PeerProfileSnapshot {
  schemaVersion: '2.0.0' | '1.0.0';
  profileId: string;
  displayName: string;
  affiliation?: string;
  color: string;
  exportedAt: string;
  ontologyVersion: string;
  nodeStates: Record<string, NodeState>;
  domainSummaries: DomainSummary[];
  totalAnswered: number;
  calibrationAccuracy: number;
}

export interface DomainSummary {
  domainId: DomainId;
  name: string;
  shortName: string;
  color: string;
  mastery: number; // 0..1
  uncertainty: number; // 0..1
  answeredCount: number;
  masteredCount: number;
  shakyCount: number;
  blindSpotCount: number;
  unexploredCount: number;
  totalNodes: number;
}

export interface QuestionBankBundle {
  ontology: OntologyData;
  questions: QuestionItem[];
  domainMap: Record<string, DomainInfo>;
  nodeMap: Record<string, ConceptNode>;
  questionMap: Record<string, QuestionItem>;
}

export const DIFFICULTY_LABELS: Record<number, string> = {
  1: 'L1 入门直觉',
  2: 'L2 基础实战',
  3: 'L3 进阶机理',
  4: 'L4 综合应用',
  5: 'L5 前沿探顶',
};

export const CRITIQUE_LABELS: Record<CritiqueTag, { label: string; tone: string }> = {
  too_easy: { label: '太简单 / 区分度低', tone: 'bg-sky-50 text-sky-700 border-sky-200' },
  too_niche: { label: '过偏 / 琐碎细节', tone: 'bg-amber-50 text-amber-700 border-amber-200' },
  ambiguous: { label: '表述有歧义', tone: 'bg-rose-50 text-rose-700 border-rose-200' },
  missed_core: { label: '没考到核心痛点', tone: 'bg-purple-50 text-purple-700 border-purple-200' },
  great_question: { label: '好题 / 很有启发', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  want_deeper: { label: '想继续深挖该考点', tone: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
};

export const QUADRANT_META: Record<
  NodeQuadrant,
  { label: string; shortLabel: string; description: string; badgeClass: string; color: string }
> = {
  mastered: {
    label: '已通过',
    shortLabel: '已通过',
    description: '已测各档均有把握地答对，四档通过才算全阶掌握',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    color: '#059669',
  },
  shaky: {
    label: '待复核',
    shortLabel: '待复核',
    description: '答对但没把握、漏选，或不同难度表现不一致',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    color: '#d97706',
  },
  blind_spot: {
    label: '待补习',
    shortLabel: '待补习',
    description: '已有答错或跳过的题，还没有通过的难度',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    color: '#e11d48',
  },
  unexplored: {
    label: '未测',
    shortLabel: '未测',
    description: '还没直接作答，关联考点只影响能力估计',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    color: '#64748b',
  },
};

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  single_choice: '单选辨析',
  multi_choice: '多选全检',
  code_debug: '代码找 Bug',
  scenario_diagnosis: '场景分析',
};

export const CONFIDENCE_LABELS: Record<ConfidenceLevel, { label: string; hint: string }> = {
  sure: { label: '很有把握', hint: '确信推理成立（答错将标为高危误区）' },
  unsure: { label: '不太确定', hint: '有直觉但不完全笃定' },
  guess: { label: '纯靠蒙的', hint: '猜对会单独记录，不算通过' },
};
