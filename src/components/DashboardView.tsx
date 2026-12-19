import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Compass,
  Copy,
  GraduationCap,
  HelpCircle,
  History,
  Layers,
  Play,
  RotateCcw,
  Share2,
  ShieldAlert,
  Sparkles,
  Target,
  Users,
} from 'lucide-react';
import {
  computeCalibrationAccuracy,
  computeDomainSummaries,
  getOverallQuadrantCounts,
  getTotalAnsweredCount,
  selectTopicQuestions,
} from '../engine/catEngine';
import {
  PAPER_TOPICS,
  QUADRANT_META,
  type ActiveSession,
  type DomainFocus,
  type DomainId,
  type NodeQuadrant,
  type PeerProfileSnapshot,
  type QuestionBankBundle,
  type UserProfile,
} from '../types/benchmark';
import type { StartSessionOptions } from '../store/useBenchmarkStore';
import { RadarChart } from './RadarChart';

interface DashboardViewProps {
  bundle: QuestionBankBundle;
  profile: UserProfile;
  activeSession: ActiveSession | null;
  peers: PeerProfileSnapshot[];
  initialSeed?: string;
  onStartExam: (opts: StartSessionOptions) => void;
  onResumeExam: () => void;
  onOpenReport: () => void;
  onOpenSurvey: () => void;
  onUpdateProfileMeta: (name: string, affiliation?: string) => void;
  onResetProfile: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  bundle,
  profile,
  activeSession,
  peers,
  initialSeed,
  onStartExam,
  onResumeExam,
  onOpenReport,
  onOpenSurvey,
  onUpdateProfileMeta,
  onResetProfile,
}) => {
  const [panoramaCount, setPanoramaCount] = useState<number>(35);
  const [domainFocus, setDomainFocus] = useState<DomainFocus>('embodied_centric');
  const [selectedDomains, setSelectedDomains] = useState<DomainId[]>(['embodied_ai']);
  const [selectedQuadrants, setSelectedQuadrants] = useState<NodeQuadrant[]>([
    'shaky',
    'blind_spot',
    'unexplored',
  ]);
  const [deepCount, setDeepCount] = useState<number | 'all_unanswered'>(15);
  const [seedInput, setSeedInput] = useState<string>(initialSeed || 'LAB-2026');
  const [seedCount, setSeedCount] = useState<number>(30);
  const [copiedSeedUrl, setCopiedSeedUrl] = useState(false);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(profile.displayName);

  const domainSummaries = computeDomainSummaries(
    bundle.ontology.domains,
    bundle.ontology.nodes,
    profile.nodeStates
  );
  const quadrants = getOverallQuadrantCounts(profile.nodeStates);
  const totalAnswered = getTotalAnsweredCount(profile);
  const calibration = computeCalibrationAccuracy(profile.history, profile.cookieStats);

  const toggleDomain = (dId: DomainId) => {
    setSelectedDomains((prev) =>
      prev.includes(dId) ? prev.filter((x) => x !== dId) : [...prev, dId]
    );
  };

  const toggleQuadrant = (q: NodeQuadrant) => {
    setSelectedQuadrants((prev) =>
      prev.includes(q) ? prev.filter((x) => x !== q) : [...prev, q]
    );
  };

  const copySeedLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', seedInput.trim() || 'LAB-2026');
    url.searchParams.set('count', String(seedCount));
    navigator.clipboard?.writeText(url.toString());
    setCopiedSeedUrl(true);
    window.setTimeout(() => setCopiedSeedUrl(false), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Hero / PhD Companion Overview Banner */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 border border-rose-200/80">
                <GraduationCap className="h-3.5 w-3.5" />
                博士生涯 · 具身智能个人诊断工作台
              </span>
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 border border-emerald-200/80">
                默认保存在本机
              </span>
            </div>

            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
                具身智能自测
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {bundle.ontology.nodes.length} 个考点，{bundle.questions.length} 道题。先测基础，再按需要练习。
                每档以最近一次作答为准，答错后可以重测。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {editingName ? (
                <div className="flex items-center gap-1.5">
                  <input
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="rounded-lg border border-indigo-300 px-2.5 py-1 text-xs focus:outline-none"
                    placeholder="你的昵称"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateProfileMeta(nameDraft, profile.affiliation);
                      setEditingName(false);
                    }}
                    className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    保存
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(profile.displayName);
                    setEditingName(true);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  当前档案：{profile.displayName} (修改)
                </button>
              )}

              <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-slate-700">
                累计作答 {totalAnswered} 题
              </span>
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-slate-700">
                置信校准 {Math.round(calibration * 100)}%
              </span>
              <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 font-mono text-amber-800">
                <History className="h-3 w-3" />
                快照 {(profile.milestones ?? []).length} 个
              </span>
              <button
                type="button"
                onClick={onOpenSurvey}
                className="inline-flex items-center gap-1 text-indigo-600 font-semibold hover:underline ml-1"
              >
                <Layers className="h-3.5 w-3.5" />
                调研 & 评分原理
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
              {(
                [
                  { key: 'mastered', icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" /> },
                  { key: 'shaky', icon: <Sparkles className="h-4 w-4 text-amber-600" /> },
                  { key: 'blind_spot', icon: <ShieldAlert className="h-4 w-4 text-rose-600" /> },
                  { key: 'unexplored', icon: <HelpCircle className="h-4 w-4 text-slate-500" /> },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={onOpenReport}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-300 hover:bg-white"
                >
                  <div className="flex items-center justify-between">
                    {item.icon}
                    <span className="font-mono text-lg font-extrabold text-slate-900">
                      {quadrants[item.key]}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-semibold text-slate-600">
                    {QUADRANT_META[item.key].shortLabel}
                  </div>
                </button>
              ))}
            </div>

            {activeSession && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3">
                <div className="flex items-center gap-2 text-xs text-indigo-900">
                  <Activity className="h-4 w-4 text-indigo-600" />
                  <span>
                    有未完成的测评（已答{' '}
                    <strong>{activeSession.answeredQuestionIds.length}</strong> /{' '}
                    {activeSession.targetCount} 题）
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onResumeExam}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  <Play className="h-3.5 w-3.5" />
                  继续答题
                </button>
              </div>
            )}
          </div>

          <div className="lg:col-span-5 flex flex-col items-center justify-center rounded-2xl bg-slate-50/70 border border-slate-100 p-4">
            <RadarChart
              selfSummaries={domainSummaries}
              selfLabel={profile.displayName}
              peers={peers}
              size={300}
            />
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenReport}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                查看完整图谱 / 补课 Prompt / 快照
              </button>
              {profile.history.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('确认清空当前本地作答档案并从零开始？（建议先导出 JSON 备份）')) {
                      onResetProfile();
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                  title="重置本地档案"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">前沿与经典</h2>
          <p className="mt-1 text-xs text-slate-500">按专题练习，答题后可查看原文。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {PAPER_TOPICS.map(topic => (
            <button key={topic} type="button"
              onClick={() => onStartExam({
                mode: 'targeted_deep_dive', topic, targetCount: 'all_unanswered',
                feedbackTiming: 'instant', allowRepeat: true,
              })}
              className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100">
              {topic} · {selectTopicQuestions(bundle, topic).length} 题
            </button>
          ))}
        </div>
      </section>

      {/* 3 Launch Modes Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Mode 1: Embodied-Centric Adaptive Panorama */}
        <div className="flex flex-col rounded-2xl border-2 border-rose-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
              推荐首测 · 温和入门
            </span>
            <Compass className="h-5 w-5 text-rose-600" />
          </div>
          <h2 className="mt-3 text-lg font-bold text-slate-900">具身主线自适应探查</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 flex-1">
            新考点从 L1 开始。默认约 38% 为具身题，也可以选七科均衡。
          </p>

          <div className="mt-3 space-y-2.5">
            <div>
              <div className="text-[11px] font-semibold text-slate-600 mb-1">
                探查重心
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setDomainFocus('embodied_centric')}
                  className={`rounded-lg border py-1.5 text-[11px] font-semibold transition ${
                    domainFocus === 'embodied_centric'
                      ? 'border-rose-500 bg-rose-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  具身主线优先 (38%)
                </button>
                <button
                  type="button"
                  onClick={() => setDomainFocus('balanced')}
                  className={`rounded-lg border py-1.5 text-[11px] font-semibold transition ${
                    domainFocus === 'balanced'
                      ? 'border-slate-800 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  七科均衡 (各 14%)
                </button>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-slate-600 mb-1">
                本轮题量
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[20, 35, 60].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setPanoramaCount(cnt)}
                    className={`rounded-lg border py-1.5 text-xs font-mono font-semibold transition ${
                      panoramaCount === cnt
                        ? 'border-rose-600 bg-rose-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {cnt} 题
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              onStartExam({
                mode: 'adaptive_panorama',
                domainFocus,
                targetCount: panoramaCount,
                feedbackTiming: 'instant',
              })
            }
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-700"
          >
            <Play className="h-4 w-4" />
            开始具身主线探查
          </button>
        </div>

        {/* Mode 2: Module Thorough Scan & Blind-spot Sweep */}
        <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-700">
              地毯式细测 · 增量存档
            </span>
            <Target className="h-5 w-5 text-amber-600" />
          </div>
          <h2 className="mt-3 text-lg font-bold text-slate-900">分模块细测 / 盲区清扫</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            选择领域和进度，按难度练习或做完剩余题目。
          </p>

          <div className="mt-3 space-y-2.5 flex-1">
            <div>
              <div className="text-[11px] font-semibold text-slate-600 mb-1">
                选择领域（留空=全部）
              </div>
              <div className="flex flex-wrap gap-1">
                {bundle.ontology.domains.map((d) => {
                  const active = selectedDomains.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => toggleDomain(d.id)}
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {d.short_name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-slate-600 mb-1">
                目标象限
              </div>
              <div className="flex flex-wrap gap-1">
                {(['shaky', 'blind_spot', 'unexplored', 'mastered'] as NodeQuadrant[]).map(
                  (q) => {
                    const active = selectedQuadrants.includes(q);
                    return (
                      <button
                        key={q}
                        type="button"
                        onClick={() => toggleQuadrant(q)}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                          active
                            ? QUADRANT_META[q].badgeClass + ' ring-1 ring-current'
                            : 'border-slate-200 bg-white text-slate-500'
                        }`}
                      >
                        {QUADRANT_META[q].shortLabel}
                      </button>
                    );
                  }
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-600">题量:</span>
              {([15, 30, 'all_unanswered'] as const).map((cnt) => (
                <button
                  key={String(cnt)}
                  type="button"
                  onClick={() => setDeepCount(cnt)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                    deepCount === cnt
                      ? 'border-amber-600 bg-amber-500 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {cnt === 'all_unanswered' ? '扫完所选未测' : `${cnt} 题`}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              onStartExam({
                mode: 'targeted_deep_dive',
                targetCount: deepCount,
                selectedDomains: selectedDomains.length > 0 ? selectedDomains : undefined,
                selectedQuadrants:
                  selectedQuadrants.length > 0 ? selectedQuadrants : undefined,
                feedbackTiming: 'instant',
              })
            }
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
          >
            <Target className="h-4 w-4" />
            开始专项细测
          </button>
        </div>

        {/* Mode 3: Fixed-Seed Peer Sharing & Snapshot Reminder */}
        <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-700">
              顺便分享给同学
            </span>
            <Users className="h-5 w-5 text-teal-600" />
          </div>
          <h2 className="mt-3 text-lg font-bold text-slate-900">同卷对标模式</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 flex-1">
            通过确定性种子生成完全相同的题目与打乱顺序，分享给同门作答后可导出 JSON 叠加雷达对比。
          </p>

          <div className="mt-3 space-y-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                考卷种子 (Seed)
              </label>
              <div className="flex gap-1.5">
                <input
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs focus:border-teal-500 focus:outline-none"
                  placeholder="LAB-2026"
                />
                <button
                  type="button"
                  onClick={copySeedLink}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {copiedSeedUrl ? <Copy className="h-3.5 w-3.5 text-emerald-600" /> : <Share2 className="h-3.5 w-3.5" />}
                  {copiedSeedUrl ? '已复制' : '分享'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-slate-600">题量:</span>
              {[20, 30, 45].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setSeedCount(cnt)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-mono ${
                    seedCount === cnt
                      ? 'border-teal-600 bg-teal-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {cnt}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              onStartExam({
                mode: 'fixed_seed',
                domainFocus,
                targetCount: seedCount,
                seed: seedInput.trim() || 'LAB-2026',
                feedbackTiming: 'deferred',
                allowRepeat: true,
              })
            }
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700"
          >
            <Users className="h-4 w-4" />
            开始同卷对标（考后出分）
          </button>
        </div>
      </div>

      {/* Quick domain overview cards */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">各领域的进度和能力估计</h3>
          <span className="text-xs text-slate-500">点击任意领域可直接发起该领域地毯式细测</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          {domainSummaries.map((d) => (
            <button
              key={d.domainId}
              type="button"
              onClick={() =>
                onStartExam({
                  mode: 'targeted_deep_dive',
                  targetCount: d.domainId === 'embodied_ai' ? 24 : 12,
                  selectedDomains: [d.domainId],
                  feedbackTiming: 'instant',
                })
              }
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-300 hover:bg-white"
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: d.color }}
                />
                <span className="font-mono text-xs font-bold text-slate-800">
                  {Math.round(d.mastery * 100)}%
                </span>
              </div>
              <div className="mt-1.5 text-xs font-bold text-slate-900 truncate">
                {d.shortName} ({d.totalNodes})
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.round(d.mastery * 100)}%`,
                    backgroundColor: d.color,
                  }}
                />
              </div>
              <div className="mt-1.5 text-[10px] text-slate-500">
                已测 {d.answeredCount} 题 · 待补习 {d.blindSpotCount} / 待复核 {d.shakyCount}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
