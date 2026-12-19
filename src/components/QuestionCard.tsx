import React from 'react';
import {
  CheckSquare,
  Code2,
  FlaskConical,
  HelpCircle,
  ListChecks,
  Square,
  Circle,
  CheckCircle2,
  SkipForward,
  Send,
} from 'lucide-react';
import type { DisplayedOption } from '../engine/optionShuffle';
import {
  CONFIDENCE_LABELS,
  DIFFICULTY_LABELS,
  QUESTION_TYPE_LABELS,
  type ConfidenceLevel,
  type DomainInfo,
  type ConceptNode,
  type QuestionItem,
} from '../types/benchmark';
import { CodeBlock, MathMarkdown } from './MathMarkdown';

interface QuestionCardProps {
  question: QuestionItem;
  displayedOptions: DisplayedOption[];
  domain?: DomainInfo;
  node?: ConceptNode;
  reasonTag?: string;
  selectedOptionIds: string[]; // Canonical option IDs
  confidence: ConfidenceLevel;
  locked: boolean;
  correctOptionIds?: string[]; // Canonical option IDs
  onToggleOption: (canonicalId: string) => void;
  onConfidenceChange: (level: ConfidenceLevel) => void;
  onSubmit: () => void;
  onDontKnow: () => void;
}

export const QuestionCard: React.FC<QuestionCardProps> = ({
  question,
  displayedOptions,
  domain,
  node,
  reasonTag,
  selectedOptionIds,
  confidence,
  locked,
  correctOptionIds = [],
  onToggleOption,
  onConfidenceChange,
  onSubmit,
  onDontKnow,
}) => {
  const isMulti = question.type === 'multi_choice';
  const correctSet = new Set(correctOptionIds);

  const typeIcon = () => {
    switch (question.type) {
      case 'code_debug':
        return <Code2 className="h-3.5 w-3.5" />;
      case 'scenario_diagnosis':
        return <FlaskConical className="h-3.5 w-3.5" />;
      case 'multi_choice':
        return <ListChecks className="h-3.5 w-3.5" />;
      default:
        return <HelpCircle className="h-3.5 w-3.5" />;
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      {/* Header metadata bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold text-white"
            style={{ backgroundColor: domain?.color ?? '#4f46e5' }}
          >
            {domain?.short_name ?? question.domain_id}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-medium text-slate-700">
            {typeIcon()}
            {QUESTION_TYPE_LABELS[question.type]}
          </span>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800">
            {DIFFICULTY_LABELS[question.difficulty] ?? `L${question.difficulty}`}
          </span>
          <span className="text-slate-500 font-medium">
            {node?.title ?? question.primary_node_id}
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          {reasonTag && (
            <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 border border-indigo-200/80">
              {reasonTag}
            </span>
          )}
          <span className="font-mono text-slate-400">{question.id}</span>
        </div>
      </div>

      {/* Stem & optional code snippet */}
      <div className="p-5 sm:p-6">
        <div className="text-[15px] sm:text-base text-slate-900 font-medium leading-7">
          <MathMarkdown content={question.stem} />
        </div>

        {isMulti && !locked && (
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-purple-50 px-2.5 py-1 text-xs font-medium text-purple-700 border border-purple-200/70">
            <ListChecks className="h-3.5 w-3.5" />
            本题为多选题，请选择所有正确选项（零错选部分命中记部分分）
          </div>
        )}

        {question.code_snippet && (
          <div className="mt-4">
            <CodeBlock
              code={question.code_snippet}
              language={question.code_language ?? 'python'}
              title={`snippet.${question.code_language === 'python' ? 'py' : question.code_language ?? 'py'}`}
            />
          </div>
        )}

        {/* Shuffled Options */}
        <div className="mt-5 space-y-2.5">
          {displayedOptions.map(({ displayLabel, canonicalId, option: opt }) => {
            const isSelected = selectedOptionIds.includes(canonicalId);
            const isCorrect = correctSet.has(canonicalId);

            let styleClass =
              'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/30';
            if (locked) {
              if (isCorrect && isSelected) {
                styleClass = 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-200';
              } else if (isCorrect && !isSelected) {
                styleClass = 'border-emerald-400 bg-emerald-50/40 border-dashed';
              } else if (!isCorrect && isSelected) {
                styleClass = 'border-rose-400 bg-rose-50/70 ring-1 ring-rose-200';
              } else {
                styleClass = 'border-slate-100 bg-slate-50/60 opacity-75';
              }
            } else if (isSelected) {
              styleClass =
                'border-indigo-500 bg-indigo-50/60 ring-2 ring-indigo-200';
            }

            return (
              <button
                key={canonicalId}
                type="button"
                disabled={locked}
                onClick={() => onToggleOption(canonicalId)}
                className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-all ${styleClass} ${
                  locked ? 'cursor-default' : 'cursor-pointer'
                }`}
              >
                <div className="mt-0.5 flex items-center gap-2 shrink-0">
                  {isMulti ? (
                    isSelected ? (
                      <CheckSquare className="h-4 w-4 text-indigo-600" />
                    ) : (
                      <Square className="h-4 w-4 text-slate-400" />
                    )
                  ) : isSelected ? (
                    <CheckCircle2 className="h-4 w-4 text-indigo-600" />
                  ) : (
                    <Circle className="h-4 w-4 text-slate-400" />
                  )}
                  <span
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-md font-mono text-xs font-bold ${
                      isSelected
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {displayLabel}
                  </span>
                </div>

                <div className="min-w-0 flex-1 text-sm leading-relaxed text-slate-800">
                  <MathMarkdown content={opt.text} />
                </div>

                {locked && isCorrect && (
                  <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    正确答案
                  </span>
                )}
                {locked && !isCorrect && isSelected && (
                  <span className="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                    你的误选
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Confidence Calibration + Submit Actions */}
        {!locked && (
          <div className="mt-6 flex flex-col gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-2">
                置信度自评（识别「疑似蒙对」与「高危误区」；快捷键 1/2/3）
              </div>
              <div className="flex flex-wrap gap-2">
                {(['sure', 'unsure', 'guess'] as ConfidenceLevel[]).map((lvl) => {
                  const active = confidence === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => onConfidenceChange(lvl)}
                      title={CONFIDENCE_LABELS[lvl].hint}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                        active
                          ? lvl === 'sure'
                            ? 'border-emerald-500 bg-emerald-600 text-white'
                            : lvl === 'unsure'
                              ? 'border-amber-500 bg-amber-500 text-white'
                              : 'border-slate-600 bg-slate-700 text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {CONFIDENCE_LABELS[lvl].label}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1.5 text-[11px] text-slate-500">
                {CONFIDENCE_LABELS[confidence].hint}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onDontKnow}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                <SkipForward className="h-3.5 w-3.5" />
                完全不会 / 诚实跳过
              </button>
              <button
                type="button"
                disabled={selectedOptionIds.length === 0}
                onClick={onSubmit}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                提交判定
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
