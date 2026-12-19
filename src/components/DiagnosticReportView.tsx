import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Copy,
  Download,
  FileJson,
  GraduationCap,
  History,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {
  computeCalibrationAccuracy,
  computeDomainSummaries,
  getOverallQuadrantCounts,
  getTotalAnsweredCount,
  hasFullMastery,
} from '../engine/catEngine';
import {
  buildAIOptimizationPrompt,
  buildFullProfileArchive,
  buildOptimizationBundle,
  buildProfileExportPayload,
  triggerJsonDownload,
} from '../engine/exportBundle';
import type { DagIndex } from '../engine/dag';
import { buildPhDStudyRoadmapPrompt } from '../engine/studyPrompt';
import {
  CRITIQUE_LABELS,
  QUADRANT_META,
  type MilestoneSnapshot,
  type PeerProfileSnapshot,
  type QuestionBankBundle,
  type UserProfile,
} from '../types/benchmark';
import { KnowledgeGraphView } from './KnowledgeGraphView';
import { RadarChart } from './RadarChart';

interface DiagnosticReportViewProps {
  bundle: QuestionBankBundle;
  dag: DagIndex;
  profile: UserProfile;
  peers: PeerProfileSnapshot[];
  onDrillNode: (nodeId: string) => void;
  onRetestNode: (nodeId: string) => void;
  onDrillQuadrant: (quadrant: 'shaky' | 'blind_spot' | 'unexplored') => void;
  onSaveMilestone: (label: string) => MilestoneSnapshot;
  onDeleteMilestone: (id: string) => void;
  onImportPeer: (rawJson: string) => { ok: boolean; message: string };
  onRemovePeer: (profileId: string) => void;
  onImportOwnProfile: (rawJson: string) => { ok: boolean; message: string };
}

export const DiagnosticReportView: React.FC<DiagnosticReportViewProps> = ({
  bundle,
  dag,
  profile,
  peers,
  onDrillNode,
  onRetestNode,
  onDrillQuadrant,
  onSaveMilestone,
  onDeleteMilestone,
  onImportPeer,
  onRemovePeer,
  onImportOwnProfile,
}) => {
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedRoadmap, setCopiedRoadmap] = useState(false);
  const [milestoneLabel, setMilestoneLabel] = useState('');
  const [overlayMilestoneIds, setOverlayMilestoneIds] = useState<string[]>([]);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const peerFileRef = useRef<HTMLInputElement>(null);
  const ownFileRef = useRef<HTMLInputElement>(null);

  const domainSummaries = computeDomainSummaries(
    bundle.ontology.domains,
    bundle.ontology.nodes,
    profile.nodeStates
  );
  const quadrants = getOverallQuadrantCounts(profile.nodeStates);
  const totalAnswered = getTotalAnsweredCount(profile);
  const fullCount = Object.values(profile.nodeStates).filter(hasFullMastery).length;
  const calibration = computeCalibrationAccuracy(profile.history, profile.cookieStats);
  const milestones = profile.milestones ?? [];

  const allMisconceptions = Object.values(profile.nodeStates)
    .flatMap((n) => n.misconceptions)
    .sort((a, b) => Number(b.isConfident) - Number(a.isConfident));

  const critiquesList = Object.values(profile.critiques);

  const showToast = (ok: boolean, text: string) => {
    setToast({ ok, text });
    window.setTimeout(() => setToast(null), 2600);
  };

  // Convert selected past milestones into dashed overlay series for RadarChart
  const combinedOverlays = useMemo<PeerProfileSnapshot[]>(() => {
    const msOverlays: PeerProfileSnapshot[] = milestones
      .filter((m) => overlayMilestoneIds.includes(m.id))
      .map((m, idx) => ({
        schemaVersion: '2.0.0',
        profileId: m.id,
        displayName: `[快照] ${m.label}`,
        color: idx % 2 === 0 ? '#f59e0b' : '#ec4899',
        exportedAt: m.createdAt,
        ontologyVersion: bundle.ontology.version,
        nodeStates: {},
        domainSummaries: bundle.ontology.domains.map((d) => ({
          domainId: d.id,
          name: d.name,
          shortName: d.short_name,
          color: d.color,
          mastery: m.domainMastery[d.id] ?? 0.5,
          uncertainty: 0,
          answeredCount: 0,
          masteredCount: 0,
          shakyCount: 0,
          blindSpotCount: 0,
          unexploredCount: 0,
          totalNodes: 0,
        })),
        totalAnswered: m.totalAnswered,
        calibrationAccuracy: 1,
      }));
    return [...msOverlays, ...peers];
  }, [milestones, overlayMilestoneIds, peers, bundle]);

  const handleExportOptimizationBundle = () => {
    const payload = buildOptimizationBundle(profile, bundle);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerJsonDownload(
      payload,
      `human_benchmark_optimization_feedback_${stamp}.json`
    );
    showToast(true, '已导出 AI 考卷优化反馈包（不含任何 API Key）');
  };

  const handleCopyPrompt = () => {
    const prompt = buildAIOptimizationPrompt(profile, bundle);
    navigator.clipboard?.writeText(prompt);
    setCopiedPrompt(true);
    showToast(true, '已复制题库迭代指令，可连同 JSON 喂给 Agent 优化考卷');
    window.setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const handleCopyRoadmap = () => {
    const prompt = buildPhDStudyRoadmapPrompt(profile, bundle, dag);
    navigator.clipboard?.writeText(prompt);
    setCopiedRoadmap(true);
    showToast(true, '已复制博士阶段 AI 补课路线图 Prompt，可直接粘贴到任意 AI 对话！');
    window.setTimeout(() => setCopiedRoadmap(false), 2200);
  };

  const handleSaveMilestone = () => {
    const label =
      milestoneLabel.trim() || `${new Date().toISOString().slice(0, 10)} 阶段快照`;
    const snap = onSaveMilestone(label);
    setMilestoneLabel('');
    setOverlayMilestoneIds((prev) => [snap.id, ...prev.slice(0, 1)]);
    showToast(true, `已保存成长快照「${snap.label}」`);
  };

  const toggleMilestoneOverlay = (id: string) => {
    setOverlayMilestoneIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleExportProfile = () => {
    const payload = buildFullProfileArchive(profile, bundle);
    const safeName = (profile.displayName || 'profile').replace(/[^\w\u4e00-\u9fa5-]/g, '_');
    triggerJsonDownload(payload, `human_benchmark_full_archive_${safeName}.json`);
    showToast(true, '已导出完整博士档案 JSON（含全部历史流水、吐槽与快照，不含密钥）');
  };

  const handleExportPeerCard = () => {
    const payload = buildProfileExportPayload(profile, bundle);
    const safeName = (profile.displayName || 'peer').replace(/[^\w\u4e00-\u9fa5-]/g, '_');
    triggerJsonDownload(payload, `human_benchmark_peer_card_${safeName}.json`);
    showToast(true, '已导出脱敏同学对比卡（不含个人答题流水与备注）');
  };

  const handleFileRead = (
    file: File | undefined,
    cb: (text: string) => { ok: boolean; message: string }
  ) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = cb(String(reader.result || ''));
      showToast(res.ok, res.message);
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-lg ${
            toast.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Top Action Banner: Study Remediation + Bank Evolution */}
      <div className="rounded-3xl border border-indigo-200 bg-gradient-to-br from-indigo-50/80 via-white to-slate-50 p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-800">
              <GraduationCap className="h-3.5 w-3.5" />
              博士成长档案 · 补课与迭代双闭环
            </div>
            <h1 className="mt-2 text-2xl font-extrabold text-slate-900">
              能力边界诊断报告与知识图谱
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              累计作答 <strong>{totalAnswered}</strong> 题 · 置信度校准准确率{' '}
              <strong>{Math.round(calibration * 100)}%</strong> · 触发高危误区{' '}
              <strong>{allMisconceptions.filter((m) => m.isConfident).length}</strong> 次 · 单题反馈{' '}
              <strong>{critiquesList.length}</strong> 条。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyRoadmap}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-rose-700"
            >
              {copiedRoadmap ? <Check className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
              {copiedRoadmap ? '已复制补课路线图' : '一键复制 AI 补课路线图 Prompt'}
            </button>
            <button
              type="button"
              onClick={handleExportOptimizationBundle}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-700"
            >
              <Download className="h-4 w-4" />
              导出题库优化反馈包
            </button>
            <button
              type="button"
              onClick={handleCopyPrompt}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3 py-2.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50"
            >
              {copiedPrompt ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copiedPrompt ? '已复制' : '复制改题指令'}
            </button>
          </div>
        </div>
      </div>

      {/* Radar + Milestones + Domain Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-bold text-slate-900">七大领域能力雷达对比</h2>
              <span className="text-[11px] text-slate-500">支持叠加历史快照 / 同学</span>
            </div>
            <RadarChart
              selfSummaries={domainSummaries}
              selfLabel={profile.displayName}
              peers={combinedOverlays}
              size={320}
            />
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100 space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportProfile}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <FileJson className="h-3.5 w-3.5" />
                导出完整博士档案
              </button>
              <button
                type="button"
                onClick={handleExportPeerCard}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                <Users className="h-3.5 w-3.5" />
                导出脱敏对比卡
              </button>
              <button
                type="button"
                onClick={() => ownFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Upload className="h-3.5 w-3.5" />
                恢复我的档案
              </button>
              <button
                type="button"
                onClick={() => peerFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
              >
                <Users className="h-3.5 w-3.5" />
                叠加同学档案
              </button>
              <input
                ref={ownFileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  handleFileRead(e.target.files?.[0], onImportOwnProfile);
                  e.target.value = '';
                }}
              />
              <input
                ref={peerFileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  handleFileRead(e.target.files?.[0], onImportPeer);
                  e.target.value = '';
                }}
              />
            </div>

            {peers.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {peers.map((peer) => (
                  <div
                    key={peer.profileId}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: peer.color }}
                      />
                      <span className="font-semibold text-slate-800">
                        {peer.displayName}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {peer.totalAnswered} 题
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemovePeer(peer.profileId)}
                      className="text-slate-400 hover:text-rose-600"
                      title="移除对比"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {(['mastered', 'shaky', 'blind_spot', 'unexplored'] as const).map((q) => (
              <div
                key={q}
                className="rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-col justify-between"
              >
                <div>
                  <span
                    className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${QUADRANT_META[q].badgeClass}`}
                  >
                    {QUADRANT_META[q].shortLabel}
                  </span>
                  <div className="mt-2 font-mono text-2xl font-extrabold text-slate-900">
                    {quadrants[q]}
                  </div>
                </div>
                {q === 'mastered' && (
                  <span className="mt-2 text-[11px] text-emerald-700">其中全阶掌握 {fullCount}</span>
                )}
                {q !== 'mastered' && quadrants[q] > 0 && (
                  <button
                    type="button"
                    onClick={() => onDrillQuadrant(q)}
                    className="mt-2 text-left text-[11px] font-semibold text-indigo-600 hover:underline"
                  >
                    练习这组考点 →
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">各领域分项指标</h3>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left font-semibold">领域</th>
                  <th className="py-2 text-right font-semibold">能力估计</th>
                  <th className="py-2 text-right font-semibold">不确定度</th>
                  <th className="py-2 text-right font-semibold">直测题数</th>
                  <th className="py-2 text-right font-semibold">通过/复核/补习/未测</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {domainSummaries.map((d) => (
                  <tr key={d.domainId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 font-medium text-slate-800">
                      <span
                        className="mr-2 inline-block h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: d.color }}
                      />
                      {d.name}
                    </td>
                    <td className="py-2.5 text-right font-mono font-bold text-slate-900">
                      {Math.round(d.mastery * 100)}%
                    </td>
                    <td className="py-2.5 text-right font-mono text-slate-600">
                      ±{Math.round(d.uncertainty * 100)}%
                    </td>
                    <td className="py-2.5 text-right font-mono text-slate-700">
                      {d.answeredCount}
                    </td>
                    <td className="py-2.5 text-right font-mono text-[11px] text-slate-600">
                      <span className="text-emerald-700">{d.masteredCount}</span> /{' '}
                      <span className="text-amber-700">{d.shakyCount}</span> /{' '}
                      <span className="text-rose-700">{d.blindSpotCount}</span> /{' '}
                      <span className="text-slate-400">{d.unexploredCount}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* PhD Career Longitudinal Milestone Snapshots */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <History className="h-4 w-4 text-amber-600" />
                博士生涯成长快照 (PhD Milestones)
              </div>
              <span className="text-[11px] text-slate-500">
                勾选快照即可叠加到左侧雷达图对比「现在的我 vs 过去的我」
              </span>
            </div>

            <div className="flex gap-2">
              <input
                value={milestoneLabel}
                onChange={(e) => setMilestoneLabel(e.target.value)}
                placeholder="例如：2026-12 入门初测 / 读完 π0 后复测"
                className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-amber-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveMilestone}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 shrink-0"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                保存当前快照
              </button>
            </div>

            {milestones.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-4 text-center text-xs text-slate-400">
                暂无历史快照。完成初测后保存一份，几周补课重测后就能清晰看见雷达外扩！
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[160px] overflow-y-auto pr-1">
                {milestones.map((ms) => {
                  const checked = overlayMilestoneIds.includes(ms.id);
                  return (
                    <div
                      key={ms.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        checked
                          ? 'border-amber-300 bg-amber-50/70'
                          : 'border-slate-200 bg-slate-50/50'
                      }`}
                    >
                      <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMilestoneOverlay(ms.id)}
                          className="rounded border-slate-300 text-amber-500"
                        />
                        <span className="font-semibold text-slate-800 truncate">
                          {ms.label}
                        </span>
                        <span className="text-[11px] text-slate-500 shrink-0">
                          {ms.totalAnswered} 题 · 过{ms.quadrants.mastered}/复{ms.quadrants.shaky}/补{ms.quadrants.blind_spot}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => onDeleteMilestone(ms.id)}
                        className="text-slate-400 hover:text-rose-600"
                        title="删除快照"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Interactive 4-Quadrant & Prerequisite DAG Explorer */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            四象限知识边界与先修依赖图谱（点击任意节点查看 分档结果、复制补课 Prompt 或重测）
          </h2>
          <span className="text-xs text-slate-500">
            共 {dag.totalEdges} 条先修边（跨领域 {dag.crossDomainEdges.length} 条）
          </span>
        </div>
        <KnowledgeGraphView
          bundle={bundle}
          dag={dag}
          nodeStates={profile.nodeStates}
          answeredIds={new Set([
            ...profile.history.map(h => h.questionId),
            ...(profile.cookieStats?.answeredQuestionIds ?? []),
          ])}
          onDrillNode={onDrillNode}
          onRetestNode={onRetestNode}
        />
      </section>

      {/* High-risk Misconceptions & Critique Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 mb-3">
            <AlertTriangle className="h-4 w-4 text-rose-500" />
            历史错选 ({allMisconceptions.length})
          </div>
          {allMisconceptions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
              尚未触发认知误区，继续按阶梯往 L3–L4 探索吧！
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[320px] overflow-y-auto pr-1">
              {allMisconceptions.map((m, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl border p-3 text-xs ${
                    m.isConfident
                      ? 'border-rose-300 bg-rose-50/70'
                      : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-slate-900">
                      {bundle.nodeMap[m.nodeId]?.title ?? m.nodeId}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        m.isConfident
                          ? 'bg-rose-200 text-rose-900'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {m.isConfident ? '高危误区' : '普通错选'} · {m.questionId}
                    </span>
                  </div>
                  <p className="text-slate-700 leading-relaxed">
                    {m.misconceptions.join('；')}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="text-sm font-bold text-slate-900 mb-3">
            我标注的单题反馈汇总 ({critiquesList.length})
          </div>
          {critiquesList.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
              答题后可点击「太简单 / 有歧义 / 没考到核心痛点」标记，此处将自动汇总
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[320px] overflow-y-auto pr-1">
              {critiquesList.map((c) => (
                <div
                  key={c.questionId}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5 mb-1">
                    <span className="font-mono font-bold text-slate-800">
                      {c.questionId}
                    </span>
                    {c.tags.map((t) => (
                      <span
                        key={t}
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${CRITIQUE_LABELS[t].tone}`}
                      >
                        {CRITIQUE_LABELS[t].label}
                      </span>
                    ))}
                  </div>
                  {c.note && (
                    <p className="text-slate-600 leading-relaxed mt-1">{c.note}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
