import { describeNodeProgress } from '../engine/catEngine';
import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Flag,
  HelpCircle,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
} from 'lucide-react';
import { runSocraticProbeTurn } from '../engine/llmProbe';
import type { DisplayedOption } from '../engine/optionShuffle';
import { buildQuestionStudyPrompt } from '../engine/studyPrompt';
import {
  CRITIQUE_LABELS,
  type AnswerRecord,
  type ConceptNode,
  type NodeState,
  type CritiqueTag,
  type LLMConfig,
  type LLMProbeMessage,
  type LLMProbeRecord,
  type QuestionCritique,
  type QuestionItem,
  type ResponseVerdict,
} from '../types/benchmark';
import { MathMarkdown } from './MathMarkdown';

interface ExplanationAndCritiqueProps {
  question: QuestionItem;
  displayedOptions: DisplayedOption[];
  node?: ConceptNode;
  record: AnswerRecord;
  nodeState: NodeState;
  existingCritique?: QuestionCritique;
  llmConfig: LLMConfig;
  isLastQuestion: boolean;
  onSaveCritique: (questionId: string, tags: CritiqueTag[], note: string) => void;
  onAttachLLMProbe: (answerId: string, probe: LLMProbeRecord) => void;
  onOpenLLMSettings: () => void;
  onNext: () => void;
}

const VERDICT_META: Record<
  ResponseVerdict,
  { label: string; boxClass: string; icon: React.ReactNode }
> = {
  solid_hit: {
    label: '答对了',
    boxClass: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    icon: <CheckCircle2 className="h-5 w-5 text-emerald-600" />,
  },
  lucky_or_shaky_hit: {
    label: '答对了，但没把握',
    boxClass: 'border-amber-200 bg-amber-50 text-amber-900',
    icon: <Sparkles className="h-5 w-5 text-amber-600" />,
  },
  partial_hit: {
    label: '漏选，得部分分',
    boxClass: 'border-amber-200 bg-amber-50 text-amber-900',
    icon: <HelpCircle className="h-5 w-5 text-amber-600" />,
  },
  confident_misconception: {
    label: '有把握，但答错了',
    boxClass: 'border-rose-300 bg-rose-50 text-rose-900',
    icon: <AlertTriangle className="h-5 w-5 text-rose-600" />,
  },
  clean_blind_spot: {
    label: '答错了',
    boxClass: 'border-rose-200 bg-rose-50/70 text-rose-900',
    icon: <HelpCircle className="h-5 w-5 text-rose-500" />,
  },
  clean_dont_know: {
    label: '已跳过',
    boxClass: 'border-slate-300 bg-slate-100 text-slate-800',
    icon: <HelpCircle className="h-5 w-5 text-slate-600" />,
  },
};

export const ExplanationAndCritique: React.FC<ExplanationAndCritiqueProps> = ({
  question,
  displayedOptions,
  node,
  record,
  nodeState,
  existingCritique,
  llmConfig,
  isLastQuestion,
  onSaveCritique,
  onAttachLLMProbe,
  onOpenLLMSettings,
  onNext,
}) => {
  const [selectedTags, setSelectedTags] = useState<CritiqueTag[]>(
    existingCritique?.tags ?? []
  );
  const [note, setNote] = useState(existingCritique?.note ?? '');
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedStudyPrompt, setCopiedStudyPrompt] = useState(false);

  const [probeOpen, setProbeOpen] = useState(false);
  const [probeMessages, setProbeMessages] = useState<LLMProbeMessage[]>(
    record.llmProbeResult?.messages ?? []
  );
  const [probeInput, setProbeInput] = useState('');
  const [probeLoading, setProbeLoading] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [rubric, setRubric] = useState<{ score?: number; summary?: string }>({
    score: record.llmProbeResult?.rubricScore,
    summary: record.llmProbeResult?.rubricSummary,
  });

  useEffect(() => {
    setSelectedTags(existingCritique?.tags ?? []);
    setNote(existingCritique?.note ?? '');
    setProbeMessages(record.llmProbeResult?.messages ?? []);
    setRubric({
      score: record.llmProbeResult?.rubricScore,
      summary: record.llmProbeResult?.rubricSummary,
    });
  }, [question.id, record.id, existingCritique, record.llmProbeResult]);

  const vMeta = VERDICT_META[record.verdict];
  const verdict = record.verdict === 'lucky_or_shaky_hit' && record.confidence === 'guess'
    ? '猜对了' : vMeta.label;
  const progress = describeNodeProgress(nodeState);

  const handleCopyStudyPrompt = () => {
    const prompt = buildQuestionStudyPrompt(question, node, record, displayedOptions);
    navigator.clipboard?.writeText(prompt);
    setCopiedStudyPrompt(true);
    window.setTimeout(() => setCopiedStudyPrompt(false), 2000);
  };

  const toggleTag = (tag: CritiqueTag) => {
    const next = selectedTags.includes(tag)
      ? selectedTags.filter((t) => t !== tag)
      : [...selectedTags, tag];
    setSelectedTags(next);
    onSaveCritique(question.id, next, note);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1200);
  };

  const handleSaveNote = () => {
    onSaveCritique(question.id, selectedTags, note);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1200);
  };

  const triggerProbeTurn = async (userText?: string) => {
    if (!llmConfig.enabled || !llmConfig.apiKey.trim()) {
      onOpenLLMSettings();
      return;
    }
    setProbeOpen(true);
    setProbeError(null);
    setProbeLoading(true);
    const updatedHistory: LLMProbeMessage[] = userText
      ? [...probeMessages, { role: 'user', content: userText }]
      : [...probeMessages];
    if (userText) {
      setProbeMessages(updatedHistory);
      setProbeInput('');
    }

    try {
      const res = await runSocraticProbeTurn(
        llmConfig,
        question,
        node?.title ?? question.primary_node_id,
        verdict,
        updatedHistory
      );
      const nextMsgs: LLMProbeMessage[] = [
        ...updatedHistory,
        { role: 'assistant', content: res.reply },
      ];
      setProbeMessages(nextMsgs);
      const nextRubric = {
        score: res.rubricScore ?? rubric.score,
        summary: res.rubricSummary ?? rubric.summary,
      };
      setRubric(nextRubric);
      onAttachLLMProbe(record.id, {
        messages: nextMsgs,
        rubricScore: nextRubric.score,
        rubricSummary: nextRubric.summary,
        completedAt: new Date().toISOString(),
      });
    } catch (err) {
      setProbeError((err as Error).message);
    } finally {
      setProbeLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Verdict banner */}
      <div className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center gap-3 ${vMeta.boxClass}`}>
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <div className="mt-0.5 shrink-0">{vMeta.icon}</div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold">{verdict}</div>
            <p className="mt-0.5 text-xs opacity-90">考点：{progress.label} · {progress.detail}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyStudyPrompt}
            className="inline-flex items-center gap-1.5 rounded-xl border border-current/25 bg-white/80 px-3 py-2 text-xs font-semibold transition hover:bg-white"
            title="复制本题与暴露误区，粘贴到任意 AI 聊天窗口帮你讲透"
          >
            {copiedStudyPrompt ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                已复制补课 Prompt
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                复制本题给 AI
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
          >
            {isLastQuestion ? '查看诊断报告' : '下一题'}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        {displayedOptions.filter(({ option, canonicalId }) =>
          option.is_correct || record.selectedOptionIds.includes(canonicalId)
        ).map(({ option, displayLabel }) => (
          <div key={displayLabel} className="text-sm leading-relaxed text-slate-700">
            <strong className={option.is_correct ? 'text-emerald-700' : 'text-rose-700'}>
              {displayLabel} {option.is_correct ? '正确' : '误选'}：
            </strong>
            <MathMarkdown inline content={(option.is_correct ? option.rationale : option.misconception) ?? option.text} />
          </div>
        ))}
        <details key={record.id} className="space-y-3">
          <summary className="cursor-pointer text-sm font-semibold text-indigo-700">
            <BookOpen className="inline h-4 w-4" /> 详细解析与其余选项
          </summary>
          <div className="text-sm text-slate-700 leading-relaxed">
            <MathMarkdown content={question.explanation} />
          </div>

          {displayedOptions.filter(({ option, canonicalId }) =>
            !option.is_correct && !record.selectedOptionIds.includes(canonicalId)
          ).map(({ displayLabel, option }) => (
            <div key={displayLabel} className="text-xs text-slate-600 leading-relaxed">
              <b>{displayLabel}：</b><MathMarkdown inline content={option.misconception ?? option.text} />
            </div>
          ))}
        {question.references && question.references.length > 0 && (
          <div className="border-t border-slate-100 pt-3 text-[11px] text-slate-500">
            <span className="font-semibold text-slate-600">参考论文/资料：</span>
            {question.references.join(' · ')}
          </div>
        )}
        </details>
      </div>

      {/* Real-time Critique */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <Flag className="h-3.5 w-3.5 text-amber-500" />
            题目反馈
          </div>
          {savedNotice && (
            <span className="text-[11px] font-medium text-emerald-600">
              已保存反馈 ✓
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(CRITIQUE_LABELS) as CritiqueTag[]).map((tag) => {
            const active = selectedTags.includes(tag);
            const meta = CRITIQUE_LABELS[tag];
            return (
              <button
                key={tag}
                type="button"
                onClick={() => toggleTag(tag)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                  active
                    ? `${meta.tone} ring-1 ring-current`
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {meta.label}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 flex gap-2">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={handleSaveNote}
            placeholder="补充吐槽或想继续考的细节（如：某步推导希望更细致 / 想加真机场景题）"
            className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleSaveNote}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            保存备注
          </button>
        </div>
      </div>

      {/* Optional BYOK Socratic AI Follow-up Probe */}
      <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-indigo-900">
            <Bot className="h-4 w-4 text-indigo-600" />
            可选 · 内置 AI 导师苏格拉底追问（BYOK，独立于客观基准分）
          </div>
          {!probeOpen && probeMessages.length === 0 ? (
            <button
              type="button"
              onClick={() => triggerProbeTurn()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {llmConfig.enabled && llmConfig.apiKey
                ? '发起追问核验'
                : '配置 API Key 解锁追问'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setProbeOpen((v) => !v)}
              className="text-xs font-medium text-indigo-700 hover:underline"
            >
              {probeOpen ? '收起对话' : '展开对话'}
            </button>
          )}
        </div>

        {probeOpen && (
          <div className="mt-3 space-y-2.5">
            {probeMessages.map((msg, idx) => (
              <div
                key={idx}
                className={`rounded-xl p-3 text-xs leading-relaxed ${
                  msg.role === 'assistant'
                    ? 'bg-white border border-indigo-100 text-slate-800'
                    : 'bg-indigo-600 text-white ml-8'
                }`}
              >
                <div className="mb-1 text-[10px] font-semibold opacity-70">
                  {msg.role === 'assistant' ? 'AI 导师' : '我的回答'}
                </div>
                <MathMarkdown content={msg.content} />
              </div>
            ))}

            {probeLoading && (
              <div className="flex items-center gap-2 text-xs text-indigo-600">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                导师正在思考追问…
              </div>
            )}

            {probeError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
                {probeError}
              </div>
            )}

            {rubric.score !== undefined && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                <span className="font-bold">定性理解评分：{rubric.score}/10</span>
                {rubric.summary ? ` — ${rubric.summary}` : ''}
                <span className="ml-2 text-[10px] text-emerald-700">
                  (仅作参考，不计入客观 CAT 基准分)
                </span>
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={probeInput}
                onChange={(e) => setProbeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && probeInput.trim() && !probeLoading) {
                    triggerProbeTurn(probeInput.trim());
                  }
                }}
                placeholder="输入你的推导或思路（回车发送）"
                className="flex-1 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={!probeInput.trim() || probeLoading}
                onClick={() => triggerProbeTurn(probeInput.trim())}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                回复
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
