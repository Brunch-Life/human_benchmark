import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  GitBranch,
  HelpCircle,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { classifyNodeQuadrant, getMasteryBadgeKind } from '../engine/catEngine';
import {
  getDirectDependents,
  getDirectPrerequisites,
  type DagIndex,
} from '../engine/dag';
import { buildNodeStudyPrompt } from '../engine/studyPrompt';
import {
  DIFFICULTY_LABELS,
  QUADRANT_META,
  type ConceptNode,
  type DomainId,
  type NodeQuadrant,
  type NodeState,
  type QuestionBankBundle,
} from '../types/benchmark';

interface KnowledgeGraphViewProps {
  bundle: QuestionBankBundle;
  dag: DagIndex;
  nodeStates: Record<string, NodeState>;
  onDrillNode: (nodeId: string) => void;
  onRetestNode: (nodeId: string) => void;
}

export const KnowledgeGraphView: React.FC<KnowledgeGraphViewProps> = ({
  bundle,
  dag,
  nodeStates,
  onDrillNode,
  onRetestNode,
}) => {
  const [selectedDomain, setSelectedDomain] = useState<DomainId | 'all'>('all');
  const [selectedQuadrant, setSelectedQuadrant] = useState<NodeQuadrant | 'all'>('all');
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'matrix' | 'domain_grid'>('matrix');
  const [copiedNodeId, setCopiedNodeId] = useState<string | null>(null);

  const rungsByNode = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const n of bundle.ontology.nodes) map.set(n.id, []);
    for (const q of bundle.questions) {
      const list = map.get(q.primary_node_id);
      if (list && !list.includes(q.difficulty)) {
        list.push(q.difficulty);
      }
    }
    for (const list of map.values()) list.sort((a, b) => a - b);
    return map;
  }, [bundle]);

  const filteredNodes = useMemo(() => {
    return bundle.ontology.nodes.filter((n) => {
      if (selectedDomain !== 'all' && n.domain_id !== selectedDomain) return false;
      const quad = classifyNodeQuadrant(nodeStates[n.id]);
      if (selectedQuadrant !== 'all' && quad !== selectedQuadrant) return false;
      return true;
    });
  }, [bundle, nodeStates, selectedDomain, selectedQuadrant]);

  const byQuadrant = useMemo(() => {
    const groups: Record<NodeQuadrant, ConceptNode[]> = {
      mastered: [],
      shaky: [],
      blind_spot: [],
      unexplored: [],
    };
    for (const n of filteredNodes) {
      groups[classifyNodeQuadrant(nodeStates[n.id])].push(n);
    }
    return groups;
  }, [filteredNodes, nodeStates]);

  const activeNode = activeNodeId ? bundle.nodeMap[activeNodeId] : null;
  const activeState = activeNodeId ? nodeStates[activeNodeId] : null;

  const renderRungPills = (nodeId: string, st: NodeState) => {
    const rungs = rungsByNode.get(nodeId) ?? [];
    return (
      <div className="flex items-center gap-1">
        {rungs.map((d) => {
          const outcome = st.rungResults?.[d];
          const cls =
            outcome === 'pass'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
              : outcome === 'shaky'
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : outcome === 'fail'
                  ? 'border-rose-300 bg-rose-50 text-rose-800'
                  : 'border-slate-200 bg-slate-50 text-slate-400';
          const mark =
            outcome === 'pass' ? '✓' : outcome === 'shaky' ? '~' : outcome === 'fail' ? '✗' : '·';
          return (
            <span
              key={d}
              title={`${DIFFICULTY_LABELS[d] ?? `L${d}`}：${
                outcome === 'pass'
                  ? '已通过'
                  : outcome === 'shaky'
                    ? '模糊/疑似蒙对'
                    : outcome === 'fail'
                      ? '失分/跳过'
                      : '未测'
              }`}
              className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${cls}`}
            >
              L{d} {mark}
            </span>
          );
        })}
      </div>
    );
  };

  const renderNodePill = (node: ConceptNode) => {
    const st = nodeStates[node.id];
    const quad = classifyNodeQuadrant(st);
    const badgeKind = getMasteryBadgeKind(st);
    const domain = bundle.domainMap[node.domain_id];
    const isSelected = activeNodeId === node.id;

    return (
      <button
        key={node.id}
        type="button"
        onClick={() => setActiveNodeId(node.id)}
        className={`w-full text-left rounded-xl border p-3 transition-all hover:shadow-sm ${
          isSelected
            ? 'border-indigo-500 bg-indigo-50/40 ring-2 ring-indigo-200'
            : 'border-slate-200 bg-white hover:border-slate-300'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 mb-1">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: domain?.color ?? '#64748b' }}
              />
              <span className="text-[11px] font-medium text-slate-500 truncate">
                {domain?.short_name} · {node.cluster}
              </span>
            </div>
            <div className="text-sm font-semibold text-slate-900 leading-snug">
              {node.title}
            </div>
          </div>
          <span className="shrink-0 font-mono text-xs font-semibold text-slate-700">
            {Math.round(st.mastery * 100)}%
          </span>
        </div>

        <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${Math.round(st.mastery * 100)}%`,
              backgroundColor: QUADRANT_META[quad].color,
            }}
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
          {renderRungPills(node.id, st)}
          <div className="flex items-center gap-1 text-[10px]">
            {badgeKind === 'inferred_mastered' && (
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700 border border-emerald-200">
                印证掌握
              </span>
            )}
            {st.luckyHitFlag && (
              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-700 border border-amber-200">
                疑似蒙对
              </span>
            )}
            {st.misconceptions.some((m) => m.isConfident) && (
              <span className="rounded bg-rose-50 px-1.5 py-0.5 text-rose-700 border border-rose-200">
                高危误区
              </span>
            )}
          </div>
        </div>
      </button>
    );
  };

  const quadrantIcon = (q: NodeQuadrant) => {
    switch (q) {
      case 'mastered':
        return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
      case 'shaky':
        return <Sparkles className="h-4 w-4 text-amber-600" />;
      case 'blind_spot':
        return <ShieldAlert className="h-4 w-4 text-rose-600" />;
      case 'unexplored':
        return <HelpCircle className="h-4 w-4 text-slate-500" />;
    }
  };

  const handleCopyNodePrompt = (node: ConceptNode, st: NodeState) => {
    const text = buildNodeStudyPrompt(node, st, bundle, dag, nodeStates);
    navigator.clipboard?.writeText(text);
    setCopiedNodeId(node.id);
    window.setTimeout(() => setCopiedNodeId(null), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedDomain('all')}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              selectedDomain === 'all'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            全部领域 ({bundle.ontology.nodes.length})
          </button>
          {bundle.ontology.domains.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setSelectedDomain(d.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                selectedDomain === d.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: d.color }}
              />
              {d.short_name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={selectedQuadrant}
            onChange={(e) =>
              setSelectedQuadrant(e.target.value as NodeQuadrant | 'all')
            }
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700"
          >
            <option value="all">全部象限</option>
            <option value="mastered">扎实掌握区</option>
            <option value="shaky">疑似蒙对/模糊区</option>
            <option value="blind_spot">明确盲区</option>
            <option value="unexplored">尚未探测区</option>
          </select>

          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                viewMode === 'matrix'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              四象限视图
            </button>
            <button
              type="button"
              onClick={() => setViewMode('domain_grid')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                viewMode === 'domain_grid'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              按领域分层
            </button>
          </div>
        </div>
      </div>

      {/* Main Content + Detail Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className={activeNode ? 'lg:col-span-8' : 'lg:col-span-12'}>
          {viewMode === 'matrix' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(['blind_spot', 'shaky', 'mastered', 'unexplored'] as NodeQuadrant[]).map(
                (q) => {
                  const list = byQuadrant[q];
                  const meta = QUADRANT_META[q];
                  return (
                    <div
                      key={q}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5"
                    >
                      <div className="mb-3 flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                            {quadrantIcon(q)}
                            {meta.label}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {meta.description}
                          </p>
                        </div>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-xs font-mono font-semibold ${meta.badgeClass}`}
                        >
                          {list.length}
                        </span>
                      </div>

                      {list.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 bg-white/60 py-6 text-center text-xs text-slate-400">
                          当前筛选下无节点
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                          {list.map(renderNodePill)}
                        </div>
                      )}
                    </div>
                  );
                }
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {bundle.ontology.domains
                .filter((d) => selectedDomain === 'all' || d.id === selectedDomain)
                .map((d) => {
                  const nodes = filteredNodes.filter((n) => n.domain_id === d.id);
                  if (nodes.length === 0) return null;
                  return (
                    <div
                      key={d.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4"
                    >
                      <div className="mb-3 flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: d.color }}
                        />
                        <h4 className="text-sm font-bold text-slate-900">{d.name}</h4>
                        <span className="text-xs text-slate-400">
                          {nodes.length} 个叶子考点
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
                        {nodes.map(renderNodePill)}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>

        {/* Interactive Node Prerequisite DAG Inspector Drawer */}
        {activeNode && activeState && (
          <aside className="lg:col-span-4 rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm sticky top-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-indigo-600">
                  <GitBranch className="h-3.5 w-3.5" />
                  <span>{bundle.domainMap[activeNode.domain_id]?.name}</span>
                </div>
                <h3 className="mt-1 text-base font-bold text-slate-900">
                  {activeNode.title}
                </h3>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                  {activeNode.id}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveNodeId(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
              {activeNode.description}
            </p>

            {/* 3-Rung Mastery Ladder */}
            <div className="mt-3 rounded-xl bg-slate-50 p-3 border border-slate-100 space-y-2">
              <div className="text-[11px] font-semibold text-slate-700">
                3 阶掌握梯子（L1 入门 → L4 博士深水区）
              </div>
              {renderRungPills(activeNode.id, activeState)}
              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div>
                  <div className="text-[10px] text-slate-500">估计掌握度</div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {Math.round(activeState.mastery * 100)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">不确定度</div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {activeState.uncertainty.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">直测 / 传递</div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {activeState.directCount} / {activeState.propagatedCount}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {activeNode.key_keywords.map((kw) => (
                <span
                  key={kw}
                  className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"
                >
                  {kw}
                </span>
              ))}
            </div>

            {/* Prerequisites (Upstream) */}
            <div className="mt-4">
              <div className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-slate-700">
                <Compass className="h-3.5 w-3.5 text-slate-400" />
                上游先修依赖 ({getDirectPrerequisites(dag, activeNode.id).length})
              </div>
              {getDirectPrerequisites(dag, activeNode.id).length === 0 ? (
                <div className="text-xs text-slate-400">根节点（无前置依赖）</div>
              ) : (
                <div className="space-y-1.5">
                  {getDirectPrerequisites(dag, activeNode.id).map((pid) => {
                    const pNode = bundle.nodeMap[pid];
                    const pState = nodeStates[pid];
                    if (!pNode || !pState) return null;
                    const pQuad = classifyNodeQuadrant(pState);
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => setActiveNodeId(pid)}
                        className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 text-left text-xs hover:bg-slate-50"
                      >
                        <span className="truncate pr-2 text-slate-700">
                          {pNode.title}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${QUADRANT_META[pQuad].badgeClass}`}
                        >
                          {Math.round(pState.mastery * 100)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Dependents (Downstream) */}
            <div className="mt-4">
              <div className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-slate-700">
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                下游进阶节点 ({getDirectDependents(dag, activeNode.id).length})
              </div>
              {getDirectDependents(dag, activeNode.id).length === 0 ? (
                <div className="text-xs text-slate-400">前沿终端节点</div>
              ) : (
                <div className="space-y-1.5">
                  {getDirectDependents(dag, activeNode.id).map((cid) => {
                    const cNode = bundle.nodeMap[cid];
                    const cState = nodeStates[cid];
                    if (!cNode || !cState) return null;
                    const cQuad = classifyNodeQuadrant(cState);
                    return (
                      <button
                        key={cid}
                        type="button"
                        onClick={() => setActiveNodeId(cid)}
                        className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 text-left text-xs hover:bg-slate-50"
                      >
                        <span className="truncate pr-2 text-slate-700">
                          {cNode.title}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${QUADRANT_META[cQuad].badgeClass}`}
                        >
                          {Math.round(cState.mastery * 100)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Recorded misconceptions */}
            {activeState.misconceptions.length > 0 && (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                <div className="text-xs font-bold text-rose-800 mb-1.5">
                  已触发认知误区 ({activeState.misconceptions.length})
                </div>
                <ul className="space-y-1.5 text-[11px] text-rose-700">
                  {activeState.misconceptions.map((m, idx) => (
                    <li key={idx}>
                      <span className="font-mono font-semibold">
                        [{m.questionId}{m.isConfident ? '·高危' : ''}]
                      </span>{' '}
                      {m.misconceptions.join('；')}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Two prominent PhD remediation actions */}
            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => handleCopyNodePrompt(activeNode, activeState)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-100"
              >
                {copiedNodeId === activeNode.id ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-600" />
                    已复制！粘贴到任意 AI 聊天窗口补课
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    复制该考点 AI 补课 Prompt
                  </>
                )}
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onDrillNode(activeNode.id)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700"
                >
                  <Play className="h-3.5 w-3.5" />
                  继续未测阶梯
                </button>
                <button
                  type="button"
                  onClick={() => onRetestNode(activeNode.id)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  3 题阶梯重测
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
