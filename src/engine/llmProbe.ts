import type {
  LLMConfig,
  LLMProbeMessage,
  QuestionItem,
} from '../types/benchmark';

function normalizeEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  if (trimmed.endsWith('/v1')) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

export async function testLLMConnection(
  config: LLMConfig
): Promise<{ ok: boolean; message: string }> {
  if (!config.baseUrl.trim() || !config.apiKey.trim() || !config.model.trim()) {
    return { ok: false, message: '请先填写 Base URL、API Key 与 Model 名称。' };
  }
  try {
    const res = await fetch(normalizeEndpoint(config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: config.model.trim(),
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        max_tokens: 16,
        temperature: 0,
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      return { ok: false, message: `HTTP ${res.status}: ${text.slice(0, 180)}` };
    }
    const json = await res.json();
    const content = json?.choices?.[0]?.message?.content ?? '';
    return { ok: true, message: `连接成功！模型响应: ${String(content).trim()}` };
  } catch (err) {
    return {
      ok: false,
      message: `请求失败（可能是网络或 CORS 限制）: ${(err as Error).message}`,
    };
  }
}

export async function runSocraticProbeTurn(
  config: LLMConfig,
  question: QuestionItem,
  nodeTitle: string,
  userVerdict: string,
  history: LLMProbeMessage[]
): Promise<{ reply: string; rubricScore?: number; rubricSummary?: string }> {
  const correctOpts = question.options
    .filter((o) => o.is_correct)
    .map((o) => `- ${o.text.trim()}`)
    .join('\n');

  const systemPrompt = [
    '你是一位耐心的 AI 科研与具身智能导师（精通具身智能、强化学习、数学与 PyTorch、ML/DL、生成与世界模型、LLM/VLM、AI Infra）。',
    `当前考查知识点：${nodeTitle}`,
    `原题题干：${question.stem}`,
    question.code_snippet ? `相关代码：\n\`\`\`python\n${question.code_snippet}\n\`\`\`` : '',
    `正确结论：\n${correctOpts}`,
    `原题解析：${question.explanation}`,
    `候选人刚才的客观判定结果：${userVerdict}`,
    '',
    '任务要求：',
    '1. 进行最多 2 轮简短、清晰的苏格拉底式追问，重点检验候选人是“真正理解底层直觉/工程机理”还是“记住了结论”。',
    '2. 当对话 history 中已经有候选人的回答（第 2 轮追问或总结）时，给出 0–10 的定性理解评分与简短点评，并在末尾严格附上 JSON 行：{"rubricScore": 数字, "rubricSummary": "一句话点评"}。',
    '3. 全程使用中文，保留专业英文术语和简洁 LaTeX 公式；不要引用旧的选项字母。',
  ]
    .filter(Boolean)
    .join('\n');

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.map((m) => ({ role: m.role, content: m.content })),
  ];
  if (history.length === 0) {
    messages.push({
      role: 'user',
      content: '请基于我刚才的答题情况，直接抛出 1 个直击本质且友好的深挖追问（不超过 120 字）。',
    });
  }

  const res = await fetch(normalizeEndpoint(config.baseUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: config.model.trim(),
      messages,
      temperature: 0.4,
      max_tokens: 700,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const rawReply = String(data?.choices?.[0]?.message?.content ?? '').trim();

  let rubricScore: number | undefined;
  let rubricSummary: string | undefined;
  const jsonMatch = rawReply.match(/\{[^{}]*"rubricScore"\s*:\s*(\d+(?:\.\d+)?)[^{}]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (typeof parsed.rubricScore === 'number') {
        rubricScore = Math.max(0, Math.min(10, parsed.rubricScore));
      }
      if (typeof parsed.rubricSummary === 'string') {
        rubricSummary = parsed.rubricSummary;
      }
    } catch {
      // Ignore malformed trailing JSON
    }
  }

  const cleanReply = jsonMatch
    ? rawReply.replace(jsonMatch[0], '').trim()
    : rawReply;

  return { reply: cleanReply, rubricScore, rubricSummary };
}
