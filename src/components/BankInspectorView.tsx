import React, { useMemo, useState } from 'react';
import { Database, Eye, EyeOff, Search } from 'lucide-react';
import {
  CRITIQUE_LABELS,
  PAPER_TOPICS,
  DIFFICULTY_LABELS,
  QUESTION_TYPE_LABELS,
  type DomainId,
  type QuestionBankBundle,
  type QuestionCritique,
  type QuestionType,
} from '../types/benchmark';
import { CodeBlock, MathMarkdown, QuestionReferences } from './MathMarkdown';

interface BankInspectorViewProps {
  bundle: QuestionBankBundle;
  critiques: Record<string, QuestionCritique>;
}

export const BankInspectorView: React.FC<BankInspectorViewProps> = ({
  bundle,
  critiques,
}) => {
  const [domainFilter, setDomainFilter] = useState<DomainId | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<QuestionType | 'all'>('all');
  const [diffFilter, setDiffFilter] = useState<number | 'all'>('all');
  const [topic, setTopic] = useState('');
  const [query, setQuery] = useState('');
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  const stats = useMemo(() => {
    const byType: Record<string, number> = {
      single_choice: 0,
      multi_choice: 0,
      code_debug: 0,
      scenario_diagnosis: 0,
    };
    const byDiff: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    const byDomain: Record<string, number> = {};
    for (const q of bundle.questions) {
      byType[q.type] = (byType[q.type] ?? 0) + 1;
      byDiff[q.difficulty] = (byDiff[q.difficulty] ?? 0) + 1;
      byDomain[q.domain_id] = (byDomain[q.domain_id] ?? 0) + 1;
    }
    return { byType, byDiff, byDomain };
  }, [bundle]);

  const filtered = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    return bundle.questions.filter((item) => {
      if (domainFilter !== 'all' && item.domain_id !== domainFilter) return false;
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (diffFilter !== 'all' && item.difficulty !== diffFilter) return false;
      if (topic && item.tags?.[0] !== topic) return false;
      if (qLower) {
        const hay = `${item.id} ${item.primary_node_id} ${item.stem} ${(item.tags ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [bundle, domainFilter, typeFilter, diffFilter, query, topic]);

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-indigo-600" />
            <h1 className="text-xl font-extrabold text-slate-900">题库与考纲浏览器</h1>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-mono text-slate-600">
            总计 {bundle.questions.length} 题 · {bundle.ontology.nodes.length} 节点 · 默认隐藏答案防剧透
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Difficulty Histogram */}
          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="text-xs font-bold text-slate-700 mb-2">难度阶梯分布 (L1–L4)</div>
            <div className="space-y-1.5">
              {[1, 2, 3, 4].map((lvl) => {
                const cnt = stats.byDiff[lvl] ?? 0;
                const pct = Math.round((cnt / Math.max(1, bundle.questions.length)) * 100);
                return (
                  <div key={lvl} className="flex items-center gap-2 text-xs">
                    <span className="w-24 font-medium text-slate-700">
                      {DIFFICULTY_LABELS[lvl]}
                    </span>
                    <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-indigo-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-16 text-right font-mono text-slate-600">
                      {cnt} ({pct}%)
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Question Type Histogram */}
          <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-100">
            <div className="text-xs font-bold text-slate-700 mb-2">题型分布</div>
            <div className="space-y-1.5">
              {(['single_choice', 'multi_choice', 'code_debug', 'scenario_diagnosis'] as QuestionType[]).map(
                (t) => {
                  const cnt = stats.byType[t] ?? 0;
                  const pct = Math.round((cnt / Math.max(1, bundle.questions.length)) * 100);
                  return (
                    <div key={t} className="flex items-center gap-2 text-xs">
                      <span className="w-24 text-slate-700 font-medium">
                        {QUESTION_TYPE_LABELS[t]}
                      </span>
                      <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-teal-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-16 text-right font-mono text-slate-600">
                        {cnt} ({pct}%)
                      </span>
                    </div>
                  );
                }
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <select aria-label="按专题筛选" value={topic} onChange={e => setTopic(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs">
          <option value="">全部专题</option>
          {PAPER_TOPICS.map(t => <option key={t}>{t}</option>)}
        </select>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索题号、知识点 ID、关键词…"
            className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-1.5 text-xs focus:border-indigo-400 focus:outline-none"
          />
        </div>
        <select
          value={domainFilter}
          onChange={(e) => setDomainFilter(e.target.value as DomainId | 'all')}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="all">全部领域</option>
          {bundle.ontology.domains.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} ({stats.byDomain[d.id] ?? 0})
            </option>
          ))}
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as QuestionType | 'all')}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="all">全部题型</option>
          {(['single_choice', 'multi_choice', 'code_debug', 'scenario_diagnosis'] as QuestionType[]).map(
            (t) => (
              <option key={t} value={t}>
                {QUESTION_TYPE_LABELS[t]}
              </option>
            )
          )}
        </select>
        <select
          value={diffFilter}
          onChange={(e) =>
            setDiffFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
          }
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="all">全部难度</option>
          {[1, 2, 3, 4].map((lvl) => (
            <option key={lvl} value={lvl}>
              {DIFFICULTY_LABELS[lvl]}
            </option>
          ))}
        </select>
      </div>

      {/* Question Cards with code snippets & options (spoiler-protected) */}
      <div className="space-y-3">
        {filtered.map((q) => {
          const domain = bundle.domainMap[q.domain_id];
          const node = bundle.nodeMap[q.primary_node_id];
          const revealed = Boolean(revealedIds[q.id]);
          const critique = critiques[q.id];
          return (
            <div
              key={q.id}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono font-bold text-slate-900">{q.id}</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                    style={{ backgroundColor: domain?.color ?? '#64748b' }}
                  >
                    {domain?.short_name}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                    {QUESTION_TYPE_LABELS[q.type]}
                  </span>
                  <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    {DIFFICULTY_LABELS[q.difficulty] ?? `L${q.difficulty}`}
                  </span>
                  <span className="text-slate-500">{node?.title ?? q.primary_node_id}</span>
                </div>

                <button
                  type="button"
                  onClick={() => toggleReveal(q.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                >
                  {revealed ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      隐藏答案
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      揭晓答案与解析
                    </>
                  )}
                </button>
              </div>

              <div className="text-sm text-slate-800">
                <MathMarkdown content={q.stem} />
              </div>

              {q.code_snippet && (
                <CodeBlock
                  code={q.code_snippet}
                  language={q.code_language ?? 'python'}
                  title={`${q.id}.py`}
                />
              )}

              <div className="grid grid-cols-1 gap-1.5">
                {q.options.map((opt) => (
                  <div
                    key={opt.id}
                    className={`rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                      revealed
                        ? opt.is_correct
                          ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950'
                          : 'border-slate-200 bg-slate-50/60 text-slate-600'
                        : 'border-slate-200 bg-slate-50/40 text-slate-700'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <span className="font-mono font-bold shrink-0">{opt.id}.</span>
                      <div className="flex-1 min-w-0">
                        <MathMarkdown inline content={opt.text} />
                        {revealed && (
                          <div className="mt-1 text-[11px] opacity-85">
                            <span className="font-semibold">
                              {opt.is_correct ? '正选理由：' : '误区诊断：'}
                            </span>
                            <MathMarkdown
                              inline
                              content={
                                opt.is_correct
                                  ? opt.rationale ?? '核心正确结论。'
                                  : opt.misconception ?? '与正确机理不符。'
                              }
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {critique && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {critique.tags.map((t) => (
                    <span
                      key={t}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${CRITIQUE_LABELS[t].tone}`}
                    >
                      {CRITIQUE_LABELS[t].label}
                    </span>
                  ))}
                  {critique.note && (
                    <span className="text-[11px] text-slate-500">备注：{critique.note}</span>
                  )}
                </div>
              )}

              {revealed && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs text-slate-800 space-y-1.5">
                  <div className="font-bold text-emerald-800">
                    参考答案（YAML 基准顺序）：
                    {q.options
                      .filter((o) => o.is_correct)
                      .map((o) => o.id)
                      .join(', ')}
                  </div>
                  <MathMarkdown content={q.explanation} />
                  <QuestionReferences references={q.references} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
