import type {
  ConfidenceLevel,
  QuestionItem,
  ResponseVerdict,
  ScoreResult,
} from '../types/benchmark';

export function scoreResponse(
  question: QuestionItem,
  selectedOptionIds: string[],
  isDontKnow: boolean,
  confidence: ConfidenceLevel
): ScoreResult {
  const uniqueSelected = [...new Set(selectedOptionIds)].sort();
  const correctOptions = question.options.filter((o) => o.is_correct);
  const correctOptionIds = correctOptions.map((o) => o.id).sort();
  const correctSet = new Set(correctOptionIds);

  if (isDontKnow) {
    return {
      rawScore: 0,
      isExactCorrect: false,
      verdict: 'clean_dont_know',
      selectedOptionIds: [],
      correctOptionIds,
      triggeredMisconceptions: [],
      missedCorrectOptions: correctOptions.map((o) => ({
        optionId: o.id,
        text: o.text,
        reason: o.rationale ?? '本题核心正确结论。',
      })),
    };
  }

  const wrongPicked = question.options.filter(
    (o) => !o.is_correct && uniqueSelected.includes(o.id)
  );
  const correctPicked = question.options.filter(
    (o) => o.is_correct && uniqueSelected.includes(o.id)
  );
  const missedCorrect = question.options.filter(
    (o) => o.is_correct && !uniqueSelected.includes(o.id)
  );

  let rawScore = 0;
  let isExactCorrect = false;

  if (question.type === 'multi_choice') {
    if (
      wrongPicked.length === 0 &&
      correctPicked.length === correctOptionIds.length &&
      correctOptionIds.length > 0
    ) {
      rawScore = 1.0;
      isExactCorrect = true;
    } else if (
      wrongPicked.length === 0 &&
      correctPicked.length >= 1 &&
      correctPicked.length < correctOptionIds.length
    ) {
      rawScore = 0.45 * (correctPicked.length / correctOptionIds.length);
      isExactCorrect = false;
    } else {
      rawScore = 0;
      isExactCorrect = false;
    }
  } else {
    isExactCorrect =
      uniqueSelected.length === 1 && correctSet.has(uniqueSelected[0]);
    rawScore = isExactCorrect ? 1.0 : 0.0;
  }

  let verdict: ResponseVerdict;
  if (rawScore === 1) {
    verdict = confidence === 'sure' ? 'solid_hit' : 'lucky_or_shaky_hit';
  } else if (rawScore > 0 && rawScore < 1) {
    verdict = 'partial_hit';
  } else if (confidence === 'sure') {
    verdict = 'confident_misconception';
  } else {
    verdict = 'clean_blind_spot';
  }

  return {
    rawScore,
    isExactCorrect,
    verdict,
    selectedOptionIds: uniqueSelected,
    correctOptionIds,
    triggeredMisconceptions: wrongPicked.map((o) => ({
      optionId: o.id,
      text: o.text,
      reason: o.misconception ?? '与该知识点的严谨定义或工程机理不符。',
    })),
    missedCorrectOptions: missedCorrect.map((o) => ({
      optionId: o.id,
      text: o.text,
      reason: o.rationale ?? '漏选了正确机制说明。',
    })),
  };
}
