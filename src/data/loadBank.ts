import YAML from 'yaml';
import type {
  ConceptNode,
  DomainInfo,
  OntologyData,
  QuestionBankBundle,
  QuestionItem,
} from '../types/benchmark';

import ontologyRaw from '../../data/ontology.yaml?raw';
import mathCodeRaw from '../../data/questions/math_code.yaml?raw';
import mlDlRaw from '../../data/questions/ml_dl.yaml?raw';
import llmVlmRaw from '../../data/questions/llm_vlm.yaml?raw';
import rlRaw from '../../data/questions/rl.yaml?raw';
import genWorldRaw from '../../data/questions/gen_world.yaml?raw';
import embodiedAiRaw from '../../data/questions/embodied_ai.yaml?raw';
import aiInfraRaw from '../../data/questions/ai_infra.yaml?raw';

const QUESTION_FILES: Array<{ domainId: string; raw: string }> = [
  { domainId: 'math_code', raw: mathCodeRaw },
  { domainId: 'ml_dl', raw: mlDlRaw },
  { domainId: 'llm_vlm', raw: llmVlmRaw },
  { domainId: 'rl', raw: rlRaw },
  { domainId: 'gen_world', raw: genWorldRaw },
  { domainId: 'embodied_ai', raw: embodiedAiRaw },
  { domainId: 'ai_infra', raw: aiInfraRaw },
];

let cachedBundle: QuestionBankBundle | null = null;

export function loadQuestionBank(): QuestionBankBundle {
  if (cachedBundle) return cachedBundle;

  const ontology = YAML.parse(ontologyRaw) as OntologyData;
  const domainMap: Record<string, DomainInfo> = {};
  for (const d of ontology.domains) {
    domainMap[d.id] = d;
  }

  const nodeMap: Record<string, ConceptNode> = {};
  for (const n of ontology.nodes) {
    nodeMap[n.id] = n;
  }

  const questions: QuestionItem[] = [];
  const questionMap: Record<string, QuestionItem> = {};
  for (const file of QUESTION_FILES) {
    const parsed = YAML.parse(file.raw) as QuestionItem[];
    if (Array.isArray(parsed)) {
      for (const q of parsed) {
        questions.push(q);
        questionMap[q.id] = q;
      }
    }
  }

  cachedBundle = {
    ontology,
    questions,
    domainMap,
    nodeMap,
    questionMap,
  };
  return cachedBundle;
}
