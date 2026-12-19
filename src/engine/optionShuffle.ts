import type { ActiveSession, QuestionItem, QuestionOption } from '../types/benchmark';

export interface DisplayedOption {
  displayLabel: string; // Sequential 'A', 'B', 'C', 'D', 'E' as shown on screen
  canonicalId: string; // Original YAML opt.id stored in AnswerRecord.selectedOptionIds
  option: QuestionOption;
}

function fnv1aHash(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Compute a stable shuffle key for the current question view so options are shuffled
 * cleanly per session (or shared deterministically across classmates in fixed_seed mode).
 */
export function getSessionShuffleKey(
  session: Pick<ActiveSession, 'id' | 'mode' | 'seed' | 'answeredQuestionIds' | 'currentSubmittedAnswer'>
): string {
  if (session.mode === 'fixed_seed') {
    return `seed::${session.seed?.trim() || 'LAB-2026'}`;
  }
  const slot = session.currentSubmittedAnswer
    ? Math.max(0, session.answeredQuestionIds.length - 1)
    : session.answeredQuestionIds.length;
  return `sess::${session.id}::${slot}`;
}

export function getDisplayedOptions(
  question: QuestionItem,
  shuffleKey: string
): DisplayedOption[] {
  const rng = mulberry32(fnv1aHash(`${shuffleKey}::${question.id}`));
  const copy = [...question.options];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.map((opt, idx) => ({
    displayLabel: String.fromCharCode(65 + idx),
    canonicalId: opt.id,
    option: opt,
  }));
}
