import { describe, expect, it } from 'vitest';
import { loadQuestionBank } from '../data/loadBank';
import { buildDagIndex } from '../engine/dag';
import katex from 'katex';

const HARDCODED_OPTION_REF = /选项\s*[A-Ea-e]|[A-Ea-e]\s*选项|Option\s*[A-Ea-e]/;
const CODE_SPOILER_REGEX =
  /\bbug\b|fixme|todo|wrong|mistake|error here|intended|supposed to|trap|hack|错误|问题|漏了|忘了|未按|只在.*一次|注意这里|隐患|缺陷/i;
const STEM_SPOILER_REGEX =
  /blocks default stream|Host CUDA launch|没有根据.*早停|无\s*QK-Norm/i;

function stripCodeBlocksAndSpans(md: string): string {
  return md.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]+`/g, ' ');
}

function assertValidKatex(raw: string, label: string) {
  if (!raw.includes('$')) return;
  const text = stripCodeBlocksAndSpans(raw);
  const displayRegex = /\$\$([\s\S]+?)\$\$/g;
  let m: RegExpExecArray | null;
  while ((m = displayRegex.exec(text)) !== null) {
    expect(() =>
      katex.renderToString(m![1].trim(), {
        displayMode: true,
        throwOnError: true,
        strict: false,
      })
    ).not.toThrow(`${label} invalid display math: ${m[1]}`);
  }
  const rest = text.replace(/\$\$[\s\S]+?\$\$/g, ' ');
  const inlineRegex = /(?<!\\)\$([^$\n]+?)(?<!\\)\$/g;
  while ((m = inlineRegex.exec(rest)) !== null) {
    expect(() =>
      katex.renderToString(m![1].trim(), {
        displayMode: false,
        throwOnError: true,
        strict: false,
      })
    ).not.toThrow(`${label} invalid inline math: ${m[1]}`);
  }
}

describe('v2 Question Bank & Ontology Integrity', () => {
  const bundle = loadQuestionBank();
  const dag = buildDagIndex(bundle.ontology.nodes);

  it('loads 7 domains and 64 fine-grained leaf nodes (16 embodied_ai + 8x6 supporting)', () => {
    expect(bundle.ontology.domains.length).toBe(7);
    expect(bundle.ontology.nodes.length).toBe(64);
    expect(
      bundle.ontology.nodes.filter((n) => n.domain_id === 'embodied_ai').length
    ).toBe(16);
  });

  it('has a valid acyclic prerequisite DAG with >= 110 edges and >= 50 cross-domain edges', () => {
    expect(dag.isAcyclic).toBe(true);
    expect(dag.totalEdges).toBeGreaterThanOrEqual(110);
    expect(dag.crossDomainEdges.length).toBeGreaterThanOrEqual(50);
  });

  it('contains >= 346 questions with 4-rung ladders (L1..L4, 0 L5) on every single node', () => {
    expect(bundle.questions.length).toBeGreaterThanOrEqual(346);
    expect(
      bundle.questions.filter((q) => q.domain_id === 'embodied_ai').length
    ).toBeGreaterThanOrEqual(64);

    const diffCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const seenIds = new Set<string>();
    const stems = new Set<string>();
    const byNode = new Map<string, number[]>();
    for (const n of bundle.ontology.nodes) byNode.set(n.id, []);

    for (const q of bundle.questions) {
      expect(seenIds.has(q.id), `duplicate id ${q.id}`).toBe(false);
      seenIds.add(q.id);
      const stem = q.stem.replace(/\s+/g, '');
      expect(stems.has(stem), q.id).toBe(false);
      stems.add(stem);
      expect(q.stem.length, q.id).toBeLessThanOrEqual(160);
      expect(new Set(q.options.map(o => o.text.trim())).size, q.id).toBe(q.options.length);
      expect(q.difficulty).toBeGreaterThanOrEqual(1);
      expect(q.difficulty).toBeLessThanOrEqual(4);
      diffCounts[q.difficulty]++;
      byNode.get(q.primary_node_id)!.push(q.difficulty);
    }

    expect(diffCounts[1]).toBeGreaterThanOrEqual(48);
    expect(diffCounts[2]).toBeGreaterThanOrEqual(52);
    expect(diffCounts[3]).toBeGreaterThanOrEqual(48);
    expect(diffCounts[4]).toBeGreaterThanOrEqual(20);
    expect(diffCounts[5]).toBe(0);

    for (const n of bundle.ontology.nodes) {
      const diffs = byNode.get(n.id) ?? [];
      expect(bundle.questions.filter(q =>
        q.primary_node_id === n.id && q.id.startsWith('v4_')
      )).toHaveLength(1);
      expect([...new Set(diffs)].sort(), n.id).toEqual([1, 2, 3, 4]);
      const minD = Math.min(...diffs);
      expect(minD, `node ${n.id} min diff`).toBeLessThanOrEqual(2);
      if (n.domain_id === 'embodied_ai') {
        expect(minD, `embodied node ${n.id} must have L1`).toBe(1);
      }
    }
  });

  it('enforces uppercase sequential IDs, balanced A/B/C/D positions, anti-length-bias, and zero spoilers', () => {
    let singleCount = 0;
    let correctLongest = 0;

    for (const d of bundle.ontology.domains) {
      const dQs = bundle.questions.filter((q) => q.domain_id === d.id);
      const posCounts: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
      let dSingle = 0;
      const multiCombos = new Set<string>();

      for (const q of dQs) {
        const expected =
          q.options.length === 4 ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];
        expect(q.options.map((o) => o.id)).toEqual(expected);

        expect(STEM_SPOILER_REGEX.test(q.stem), `stem spoiler in ${q.id}`).toBe(false);
        expect(HARDCODED_OPTION_REF.test(q.explanation), `letter ref in ${q.id}`).toBe(
          false
        );

        if (q.type === 'code_debug') {
          const code = (q.code_snippet ?? '').trim();
          const lines = code.split('\n').length;
          expect(lines, `${q.id} code lines`).toBeGreaterThanOrEqual(10);
          expect(lines, `${q.id} code lines`).toBeLessThanOrEqual(26);
          expect(CODE_SPOILER_REGEX.test(code), `code spoiler in ${q.id}`).toBe(false);
        }

        const correctOpts = q.options.filter((o) => o.is_correct);
        const wrongOpts = q.options.filter((o) => !o.is_correct);
        if (q.type === 'multi_choice') {
          expect(correctOpts.length).toBeGreaterThanOrEqual(2);
          multiCombos.add(correctOpts.map((o) => o.id).sort().join(','));
        } else {
          expect(correctOpts.length).toBe(1);
          posCounts[correctOpts[0].id] = (posCounts[correctOpts[0].id] ?? 0) + 1;
          dSingle++;
          singleCount++;
          const cLen = correctOpts[0].text.trim().length;
          const maxW = Math.max(...wrongOpts.map((w) => w.text.trim().length));
          expect(cLen, `length bias in ${q.id}`).toBeLessThanOrEqual(
            Math.max(45, Math.ceil(maxW * 1.4))
          );
          if (cLen > maxW) correctLongest++;
        }

        for (const opt of q.options) {
          expect(HARDCODED_OPTION_REF.test(opt.text)).toBe(false);
          if (!opt.is_correct) {
            expect((opt.misconception ?? '').trim().length).toBeGreaterThanOrEqual(10);
            expect(HARDCODED_OPTION_REF.test(opt.misconception ?? '')).toBe(false);
          }
        }
        assertValidKatex(q.stem, `${q.id}.stem`);
        assertValidKatex(q.explanation, `${q.id}.explanation`);
      }

      for (const l of ['A', 'B', 'C', 'D']) {
        expect(posCounts[l], `${d.id} pos ${l}`).toBeGreaterThanOrEqual(3);
      }
      expect(posCounts.A / dSingle).toBeLessThanOrEqual(0.35);
      expect(multiCombos.size).toBeGreaterThanOrEqual(3);
    }

    expect(correctLongest / singleCount).toBeLessThanOrEqual(0.45);
  });
});
