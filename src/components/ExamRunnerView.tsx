import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  LogOut,
  PauseCircle,
} from 'lucide-react';
import { getDisplayedOptions, getSessionShuffleKey } from '../engine/optionShuffle';
import type {
  ActiveSession,
  AnswerRecord,
  ConfidenceLevel,
  CritiqueTag,
  FeedbackTiming,
  LLMConfig,
  LLMProbeRecord,
  NodeState,
  QuestionBankBundle,
  QuestionCritique,
} from '../types/benchmark';
import { ExplanationAndCritique } from './ExplanationAndCritique';
import { QuestionCard } from './QuestionCard';

interface ExamRunnerViewProps {
  bundle: QuestionBankBundle;
  session: ActiveSession;
  nodeStates: Record<string, NodeState>;
  critiques: Record<string, QuestionCritique>;
  llmConfig: LLMConfig;
  onSubmitAnswer: (
    selectedOptionIds: string[],
    isDontKnow: boolean,
    confidence: ConfidenceLevel
  ) => { record: AnswerRecord; autoAdvanced: boolean; completed: boolean } | null;
  onAdvanceNext: () => { completed: boolean };
  onToggleTiming: (timing: FeedbackTiming) => void;
  onSaveCritique: (questionId: string, tags: CritiqueTag[], note: string) => void;
  onAttachLLMProbe: (answerId: string, probe: LLMProbeRecord) => void;
  onOpenLLMSettings: () => void;
  onPauseToDashboard: () => void;
  onFinishEarly: () => void;
  onSessionComplete: () => void;
}

export const ExamRunnerView: React.FC<ExamRunnerViewProps> = ({
  bundle,
  session,
  nodeStates,
  critiques,
  llmConfig,
  onSubmitAnswer,
  onAdvanceNext,
  onToggleTiming,
  onSaveCritique,
  onAttachLLMProbe,
  onOpenLLMSettings,
  onPauseToDashboard,
  onFinishEarly,
  onSessionComplete,
}) => {
  const question = session.currentQuestionId
    ? bundle.questionMap[session.currentQuestionId]
    : undefined;
  const submitted = session.currentSubmittedAnswer;

  const shuffleKey = getSessionShuffleKey(session);
  const displayedOptions = useMemo(
    () => (question ? getDisplayedOptions(question, shuffleKey) : []),
    [question, shuffleKey]
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confidence, setConfidence] = useState<ConfidenceLevel>('sure');

  useEffect(() => {
    setSelectedIds([]);
    setConfidence('sure');
  }, [session.currentQuestionId, session.answeredQuestionIds.length]);

  // Keyboard shortcuts: 1/2/3 confidence, A-E mapped to DISPLAYED shuffled order, Enter submit/next
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (!question) return;

      if (submitted) {
        if (e.key === 'Enter') {
          e.preventDefault();
          const res = onAdvanceNext();
          if (res.completed) onSessionComplete();
        }
        return;
      }

      if (e.key === '1') setConfidence('sure');
      else if (e.key === '2') setConfidence('unsure');
      else if (e.key === '3') setConfidence('guess');
      else if (/^[a-eA-E]$/.test(e.key)) {
        const idx = e.key.toUpperCase().charCodeAt(0) - 65;
        const mapped = displayedOptions[idx];
        if (mapped) {
          const cid = mapped.canonicalId;
          setSelectedIds((prev) =>
            question.type === 'multi_choice'
              ? prev.includes(cid)
                ? prev.filter((x) => x !== cid)
                : [...prev, cid]
              : [cid]
          );
        }
      } else if (e.key === 'Enter' && selectedIds.length > 0) {
        e.preventDefault();
        const res = onSubmitAnswer(selectedIds, false, confidence);
        if (res?.completed) onSessionComplete();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    question,
    displayedOptions,
    submitted,
    selectedIds,
    confidence,
    onSubmitAnswer,
    onAdvanceNext,
    onSessionComplete,
  ]);

  if (!question) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
        <h2 className="mt-3 text-lg font-bold text-slate-900">本轮评测已完成</h2>
        <button
          type="button"
          onClick={onSessionComplete}
          className="mt-4 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          查看诊断报告
        </button>
      </div>
    );
  }

  const domain = bundle.domainMap[question.domain_id];
  const node = bundle.nodeMap[question.primary_node_id];
  const currentNumber = submitted
    ? session.answeredQuestionIds.length
    : Math.min(session.answeredQuestionIds.length + 1, session.targetCount);
  const progressPct = Math.round(
    (session.answeredQuestionIds.length / Math.max(1, session.targetCount)) * 100
  );
  const isLast = session.answeredQuestionIds.length >= session.targetCount;

  const modeLabel =
    session.mode === 'adaptive_panorama'
      ? session.domainFocus === 'balanced'
        ? '七科均衡自适应摸底'
        : '具身主线自适应探查'
      : session.mode === 'targeted_deep_dive'
        ? session.topic ? '专题 · ' + session.topic : '专项练习 / 复测'
        : `同卷对标 · ${session.seed}`;

  const handleToggleOption = (canonicalId: string) => {
    if (submitted) return;
    if (question.type === 'multi_choice') {
      setSelectedIds((prev) =>
        prev.includes(canonicalId)
          ? prev.filter((x) => x !== canonicalId)
          : [...prev, canonicalId]
      );
    } else {
      setSelectedIds([canonicalId]);
    }
  };

  const handleSubmit = () => {
    if (selectedIds.length === 0) return;
    const res = onSubmitAnswer(selectedIds, false, confidence);
    if (res?.completed) onSessionComplete();
  };

  const handleDontKnow = () => {
    const res = onSubmitAnswer([], true, 'guess');
    if (res?.completed) onSessionComplete();
  };

  const handleNext = () => {
    const res = onAdvanceNext();
    if (res.completed) onSessionComplete();
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {/* Top session control bar */}
      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-xs">
            <span className="font-bold text-slate-900">{modeLabel}</span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono font-semibold text-slate-700">
              {currentNumber} / {session.targetCount}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onToggleTiming(
                  session.feedbackTiming === 'instant' ? 'deferred' : 'instant'
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
            >
              {session.feedbackTiming === 'instant' ? (
                <>
                  <Eye className="h-3.5 w-3.5 text-indigo-600" />
                  即时解析
                </>
              ) : (
                <>
                  <EyeOff className="h-3.5 w-3.5 text-slate-500" />
                  考后出分
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onPauseToDashboard}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
            >
              <PauseCircle className="h-3.5 w-3.5" />
              暂存返回
            </button>
            <button
              type="button"
              onClick={onFinishEarly}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              提前交卷看报告
            </button>
          </div>
        </div>

        <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-indigo-600 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="mt-1.5 flex justify-between text-[10px] text-slate-400">
          <span>选项已随机打乱 · 快捷键：A–E 选选项 · 1/2/3 切换把握度 · Enter 提交/下一题</span>
          <span>已完成 {progressPct}%</span>
        </div>
      </div>

      {/* Main Question Card */}
      <QuestionCard
        question={question}
        displayedOptions={displayedOptions}
        domain={domain}
        node={node}
        reasonTag={session.currentReasonTag}
        selectedOptionIds={submitted ? submitted.selectedOptionIds : selectedIds}
        confidence={submitted ? submitted.confidence : confidence}
        locked={Boolean(submitted)}
        correctOptionIds={
          submitted
            ? question.options.filter((o) => o.is_correct).map((o) => o.id)
            : []
        }
        onToggleOption={handleToggleOption}
        onConfidenceChange={setConfidence}
        onSubmit={handleSubmit}
        onDontKnow={handleDontKnow}
      />

      {/* Instant explanation & critique drawer */}
      {submitted && (
        <ExplanationAndCritique
          question={question}
          displayedOptions={displayedOptions}
          node={node}
          record={submitted}
          nodeState={nodeStates[question.primary_node_id]}
          existingCritique={critiques[question.id]}
          llmConfig={llmConfig}
          isLastQuestion={isLast}
          onSaveCritique={onSaveCritique}
          onAttachLLMProbe={onAttachLLMProbe}
          onOpenLLMSettings={onOpenLLMSettings}
          onNext={handleNext}
        />
      )}
    </div>
  );
};
