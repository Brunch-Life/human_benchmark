import {
  DIFFICULTY_LABELS,
  RUNG_LABEL,
  type AnswerRecord,
  type ConceptNode,
  type NodeState,
  type QuestionBankBundle,
  type QuestionItem,
  type UserProfile,
} from '../types/benchmark';
import { classifyNodeQuadrant, describeNodeProgress } from './catEngine';
import { getDirectPrerequisites, type DagIndex } from './dag';
import type { DisplayedOption } from './optionShuffle';

export function buildQuestionStudyPrompt(
  question: QuestionItem,
  node: ConceptNode | undefined,
  record: AnswerRecord,
  displayedOptions: DisplayedOption[]
): string {
  const correctLabels = displayedOptions
    .filter((d) => d.option.is_correct)
    .map((d) => `${d.displayLabel}. ${d.option.text.trim()}`);
  const wrongPicked = displayedOptions
    .filter((d) => !d.option.is_correct && record.selectedOptionIds.includes(d.canonicalId))
    .map(
      (d) =>
        `${d.displayLabel}. ${d.option.text.trim()}\n  （暴露的误区：${d.option.misconception ?? '概念混淆'}）`
    );

  return [
    '我正在系统学习具身智能（博士入门 → 科研进阶），刚才做了一道自测题暴露了盲区，请你用通俗、循序渐进的方式帮我彻底搞懂：',
    '',
    `- **考点**：${node?.title ?? question.primary_node_id}（${DIFFICULTY_LABELS[question.difficulty] ?? `L${question.difficulty}`}）`,
    `- **我的状态**：${record.isDontKnow ? '诚实跳过 / 完全不会' : record.rawScore === 1 ? (record.confidence === 'sure' ? '高把握答对' : '低把握答对') : record.confidence === 'sure' ? '高把握答错（高危误区）' : '低把握答错'}`,
    '',
    '### 题目内容',
    question.stem.trim(),
    ...(question.code_snippet
      ? ['', '```python', question.code_snippet.trim(), '```']
      : []),
    ...(wrongPicked.length > 0 ? ['', '### 我误选的选项与误区', ...wrongPicked] : []),
    '',
    '### 正确答案',
    ...correctLabels,
    '',
    '### 请按以下 4 步教我',
    '1. 先用不带公式的大白话 + 机器人操作具体例子讲清楚直觉；',
    '2. 再补上核心公式或一段简洁可运行的 PyTorch / 伪代码例程（如果涉及代码）；',
    '3. 明确对比「我误选的直觉」和「正确机理」究竟差在哪一步；',
    '4. 最后出 2 道由浅入深的小追问检验我是不是真的懂了（先别给答案，等我回答）。',
  ].join('\n');
}

export function buildNodeStudyPrompt(
  node: ConceptNode,
  state: NodeState,
  bundle: QuestionBankBundle,
  dag: DagIndex,
  allNodeStates?: Record<string, NodeState>
): string {
  const domain = bundle.domainMap[node.domain_id];
  const nodeQs = bundle.questions
    .filter((q) => q.primary_node_id === node.id)
    .sort((a, b) => a.difficulty - b.difficulty);
  const rungLines = nodeQs.filter((q, i) =>
    i === 0 || q.difficulty !== nodeQs[i-1].difficulty
  ).map((q) => {
    const res = state.rungResults?.[q.difficulty];
    const badge = res ? RUNG_LABEL[res] : '未测';
    return `  - ${DIFFICULTY_LABELS[q.difficulty] ?? `L${q.difficulty}`}：${badge}`;
  });

  const prereqIds = getDirectPrerequisites(dag, node.id);
  const prereqLines = prereqIds
    .map((pid) => {
      const pNode = bundle.nodeMap[pid];
      if (!pNode) return null;
      const pState = allNodeStates?.[pid];
      if (!pState) return `  - ${pNode.title} (\`${pid}\`)`;
      const pQuad = classifyNodeQuadrant(pState);
      const qLabel =
        pQuad === 'mastered' ? '已通过' : pQuad === 'shaky' ? '待复核' : pQuad === 'blind_spot' ? '待补习' : '未测';
      return `  - ${pNode.title} (\`${pid}\`) — 当前：${qLabel} (${Math.round(pState.mastery * 100)}%)`;
    })
    .filter((x): x is string => Boolean(x));

  const misconceptions = state.misconceptions.map(
    (m) => `  - [${m.questionId}${m.isConfident ? '·高危误区' : ''}] ${m.misconceptions.join('；')}`
  );

  return [
    '我正在用自建的 `human_benchmark` 知识图谱伴随整个博士生涯做具身智能查漏补缺，请你当我的 1 对 1 导师，帮我彻底补透下面这个考点：',
    '',
    `- **所属领域**：${domain?.name ?? node.domain_id} · ${node.cluster}`,
    `- **考点名称**：${node.title} (\`${node.id}\`)`,
    `- **考点范围**：${node.description}`,
    `- **关键词**：${node.key_keywords.join(', ')}`,
    `- **当前诊断**：${describeNodeProgress(state).label} | 能力估计 ${Math.round(state.mastery * 100)}% | 直测 ${state.directCount} 次`,
    '',
    '### 难度阶梯实测状态',
    ...(rungLines.length > 0 ? rungLines : ['  - 暂无阶梯题目记录']),
    ...(prereqLines.length > 0
      ? [
          '',
          '### 上游先修知识点（请先快速帮我确认前置是否扎实）',
          ...prereqLines,
        ]
      : []),
    ...(misconceptions.length > 0
      ? ['', '### 我曾暴露的具体认知误区', ...misconceptions]
      : []),
    '',
    '### 请按以下节奏辅导我',
    '1. 先用 1 个具身智能/机械臂真实场景解释「为什么需要学这个点，不学会在科研/写代码时踩什么坑」；',
    '2. 从我卡住的难度阶梯开始讲起，把核心原理拆成 2–3 步；',
    '3. 结合 PyTorch/仿真/真机落地给出最容易犯的 2 个新手陷阱；',
    '4. 每次只问我 1 个小问题，通过苏格拉底式对话确认我理解后，再进入下一步。',
  ].join('\n');
}

export function buildPhDStudyRoadmapPrompt(
  profile: UserProfile,
  bundle: QuestionBankBundle,
  dag: DagIndex
): string {
  const topoRank = new Map<string, number>();
  dag.topoOrder.forEach((id, idx) => topoRank.set(id, idx));

  const weakNodes = bundle.ontology.nodes
    .map((n) => ({
      node: n,
      state: profile.nodeStates[n.id],
      quad: classifyNodeQuadrant(profile.nodeStates[n.id]),
    }))
    .filter((x) => x.quad === 'blind_spot' || x.quad === 'shaky')
    .sort((a, b) => {
      // Blind spots first, then topological prerequisite order so foundations precede advanced topics
      if (a.quad !== b.quad) return a.quad === 'blind_spot' ? -1 : 1;
      return (topoRank.get(a.node.id) ?? 999) - (topoRank.get(b.node.id) ?? 999);
    })
    .slice(0, 15);

  const untestedEmbodied = bundle.ontology.nodes
    .filter(
      (n) =>
        n.domain_id === 'embodied_ai' &&
        classifyNodeQuadrant(profile.nodeStates[n.id]) === 'unexplored'
    )
    .slice(0, 6);

  return [
    '我是具身智能方向的博士生，下面是我通过自测图谱诊断出的当前能力盲区与待复核区（已按先修依赖 DAG 排序，基础前置排在前面）。请你帮我制定一份可执行的分阶段补课路线图：',
    '',
    `- **累计作答**：${profile.history.length} 题`,
    '',
    '### 当前优先攻克的盲区与待复核考点（先修 → 进阶）',
    ...(weakNodes.length > 0
      ? weakNodes.map(
          (x, i) =>
            `${i + 1}. [${x.quad === 'blind_spot' ? '盲区' : '待复核'}] **${x.node.title}** (${bundle.domainMap[x.node.domain_id]?.short_name}, mastery=${Math.round(x.state.mastery * 100)}%)${
              x.state.misconceptions.length > 0
                ? `\n   - 历史错选：${x.state.misconceptions[x.state.misconceptions.length - 1].misconceptions[0]}`
                : ''
            }`
        )
      : ['- 目前暂无已实测盲区/待复核节点，可以先完成一轮「具身主线自适应探查」。']),
    ...(untestedEmbodied.length > 0
      ? [
          '',
          '### 尚未实测的具身主线核心考点',
          ...untestedEmbodied.map((n) => `- ${n.title} (\`${n.id}\`)`),
        ]
      : []),
    '',
    '### 希望你帮我产出',
    '1. 按「先修打底 → 具身核心 → 科研实战」拆成 2–4 周的学习顺序（明确哪些考点可以顺手一起学）；',
    '2. 每个阶段推荐 1–2 个最经典的动手小练习（PyTorch / MuJoCo / LeRobot 风格，别只给长论文列表）；',
    '3. 说明学完后怎么自检达到「可以去回测平台重测过关」的标准。',
  ].join('\n');
}
