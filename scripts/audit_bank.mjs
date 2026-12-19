import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import katex from 'katex';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const ONTOLOGY_PATH = path.join(ROOT, 'data', 'ontology.yaml');
const QUESTIONS_DIR = path.join(ROOT, 'data', 'questions');

const REQUIRED_TYPES = new Set([
  'single_choice',
  'multi_choice',
  'code_debug',
  'scenario_diagnosis',
]);

const HARDCODED_OPTION_REF = /选项\s*[A-Ea-e]|[A-Ea-e]\s*选项|Option\s*[A-Ea-e]/;
const CODE_SPOILER_REGEX =
  /\bbug\b|fixme|todo|wrong|mistake|error here|intended|supposed to|trap|hack|错误|问题|漏了|忘了|未按|只在.*一次|注意这里|隐患|缺陷/i;
const STEM_SPOILER_REGEX =
  /blocks default stream|Host CUDA launch|没有根据.*早停|无\s*QK-Norm/i;

function checkControlChars(text, label, errors) {
  if (typeof text !== 'string') return;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31)
    ) {
      errors.push(
        `${label}: found stray ASCII control char 0x${code.toString(16).padStart(2, '0')} near "${text.slice(Math.max(0, i - 10), i + 10).replace(/\n/g, '\\n')}" (use YAML |- block scalars)`
      );
      break;
    }
  }
}

function stripCodeBlocksAndSpans(md) {
  return md.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]+`/g, ' ');
}

function validateKatexInText(rawText, label, errors) {
  if (typeof rawText !== 'string' || !rawText.includes('$')) return;
  const text = stripCodeBlocksAndSpans(rawText);

  const displayRegex = /\$\$([\s\S]+?)\$\$/g;
  let m;
  while ((m = displayRegex.exec(text)) !== null) {
    const expr = m[1].trim();
    if (!expr) continue;
    try {
      katex.renderToString(expr, { displayMode: true, throwOnError: true, strict: false });
    } catch (err) {
      errors.push(`${label}: invalid display KaTeX $$${expr.slice(0, 60)}$$: ${err.message}`);
    }
  }
  const remaining = text.replace(/\$\$[\s\S]+?\$\$/g, ' ');
  const inlineRegex = /(?<!\\)\$([^$\n]+?)(?<!\\)\$/g;
  while ((m = inlineRegex.exec(remaining)) !== null) {
    const expr = m[1].trim();
    if (!expr) continue;
    try {
      katex.renderToString(expr, { displayMode: false, throwOnError: true, strict: false });
    } catch (err) {
      errors.push(`${label}: invalid inline KaTeX $${expr.slice(0, 60)}$: ${err.message}`);
    }
  }
}

function checkNoHardcodedOptionRef(text, label, errors) {
  if (typeof text !== 'string') return;
  const m = text.match(HARDCODED_OPTION_REF);
  if (m) {
    errors.push(`${label}: hardcoded option letter reference "${m[0]}" breaks runtime option shuffling`);
  }
}

function main() {
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(ONTOLOGY_PATH)) {
    console.error(`Missing ontology file: ${ONTOLOGY_PATH}`);
    process.exit(1);
  }

  const ontology = YAML.parse(fs.readFileSync(ONTOLOGY_PATH, 'utf8'));
  const domains = ontology?.domains ?? [];
  const nodes = ontology?.nodes ?? [];

  if (domains.length !== 7) {
    errors.push(`Expected 7 domains in ontology.yaml, got ${domains.length}`);
  }
  if (nodes.length !== 64) {
    errors.push(`Expected 64 leaf nodes in ontology.yaml, got ${nodes.length}`);
  }

  const domainMap = new Map(domains.map((d) => [d.id, d]));
  const nodeMap = new Map();
  const domainNodeCounts = new Map();

  for (const node of nodes) {
    if (nodeMap.has(node.id)) {
      errors.push(`Duplicate node id: ${node.id}`);
    }
    if (!domainMap.has(node.domain_id)) {
      errors.push(`Node ${node.id} references unknown domain_id: ${node.domain_id}`);
    }
    nodeMap.set(node.id, node);
    domainNodeCounts.set(node.domain_id, (domainNodeCounts.get(node.domain_id) ?? 0) + 1);
  }

  if (domainNodeCounts.get('embodied_ai') !== 16) {
    errors.push(`Expected 16 embodied_ai nodes, got ${domainNodeCounts.get('embodied_ai') ?? 0}`);
  }
  for (const d of domains) {
    if (d.id !== 'embodied_ai' && domainNodeCounts.get(d.id) !== 8) {
      errors.push(`Expected 8 nodes for ${d.id}, got ${domainNodeCounts.get(d.id) ?? 0}`);
    }
  }

  // Validate DAG edges & acyclicity
  let totalEdges = 0;
  let crossDomainEdges = 0;
  const inDegree = new Map(nodes.map((n) => [n.id, 0]));
  const adj = new Map(nodes.map((n) => [n.id, []]));

  for (const n of nodes) {
    for (const prereq of n.prerequisites ?? []) {
      if (!nodeMap.has(prereq)) {
        errors.push(`Node ${n.id} references unknown prerequisite: ${prereq}`);
        continue;
      }
      if (prereq === n.id) {
        errors.push(`Self-loop prerequisite on node ${n.id}`);
        continue;
      }
      totalEdges++;
      if (nodeMap.get(prereq).domain_id !== n.domain_id) crossDomainEdges++;
      adj.get(prereq).push(n.id);
      inDegree.set(n.id, (inDegree.get(n.id) ?? 0) + 1);
    }
  }

  const queue = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length > 0) {
    const u = queue.shift();
    visited++;
    for (const v of adj.get(u) ?? []) {
      const next = (inDegree.get(v) ?? 0) - 1;
      inDegree.set(v, next);
      if (next === 0) queue.push(v);
    }
  }
  if (visited !== nodes.length) {
    errors.push(`Prerequisite graph contains a cycle! Visited ${visited}/${nodes.length} nodes.`);
  }
  if (totalEdges < 110) {
    errors.push(`Expected >= 110 DAG edges, got ${totalEdges}`);
  }
  if (crossDomainEdges < 50) {
    errors.push(`Expected >= 50 cross-domain DAG edges, got ${crossDomainEdges}`);
  }

  // Validate question files
  if (!fs.existsSync(QUESTIONS_DIR)) {
    errors.push(`Missing questions directory: ${QUESTIONS_DIR}`);
  } else {
    const seenQIds = new Set();
    const nodeQuestions = new Map(nodes.map((n) => [n.id, []]));
    const domainStats = new Map();
    let totalQuestions = 0;
    let globalSingleCount = 0;
    let globalCorrectLongest = 0;
    const globalTypes = { single_choice: 0, multi_choice: 0, code_debug: 0, scenario_diagnosis: 0 };
    const globalDiffs = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

    for (const domain of domains) {
      const qFile = path.join(QUESTIONS_DIR, `${domain.id}.yaml`);
      if (!fs.existsSync(qFile)) {
        errors.push(`Missing question file for domain ${domain.id}: ${qFile}`);
        continue;
      }
      const rawFile = fs.readFileSync(qFile, 'utf8');
      checkControlChars(rawFile, `data/questions/${domain.id}.yaml`, errors);

      let items;
      try {
        items = YAML.parse(rawFile);
      } catch (err) {
        errors.push(`YAML parse error in ${domain.id}.yaml: ${err.message}`);
        continue;
      }
      if (!Array.isArray(items)) {
        errors.push(`${domain.id}.yaml must be a top-level YAML array of questions`);
        continue;
      }

      const minCount = domain.id === 'embodied_ai' ? 80 : 40;
      if (items.length < minCount) {
        errors.push(`Domain ${domain.id} has ${items.length} questions, expected >= ${minCount}`);
      }

      const dTypes = new Set();
      const singlePosCounts = { A: 0, B: 0, C: 0, D: 0 };
      let dSingleCount = 0;
      let dCorrectLongest = 0;
      const multiCombos = new Set();
      let dMultiCount = 0;

      for (const q of items) {
        totalQuestions++;
        const label = `[${domain.id}.yaml -> ${q?.id ?? 'unknown'}]`;

        if (!q || typeof q !== 'object') {
          errors.push(`${label}: invalid question entry`);
          continue;
        }
        if (!q.id || typeof q.id !== 'string') {
          errors.push(`${label}: missing string id`);
          continue;
        }
        if (seenQIds.has(q.id)) {
          errors.push(`${label}: duplicate question id ${q.id}`);
        }
        seenQIds.add(q.id);

        if (q.domain_id !== domain.id) {
          errors.push(`${label}: domain_id "${q.domain_id}" does not match file "${domain.id}"`);
        }
        const primaryNode = nodeMap.get(q.primary_node_id);
        if (!primaryNode) {
          errors.push(`${label}: unknown primary_node_id "${q.primary_node_id}"`);
        } else {
          if (primaryNode.domain_id !== domain.id) {
            errors.push(`${label}: primary_node_id "${q.primary_node_id}" belongs to "${primaryNode.domain_id}"`);
          }
          nodeQuestions.get(q.primary_node_id).push(q);
        }

        for (const secId of q.secondary_node_ids ?? []) {
          if (!nodeMap.has(secId)) {
            errors.push(`${label}: unknown secondary_node_id "${secId}"`);
          }
        }

        if (!Number.isInteger(q.difficulty) || q.difficulty < 1 || q.difficulty > 4) {
          errors.push(`${label}: difficulty must be integer 1..4 (L5 disallowed in v2), got ${q.difficulty}`);
        } else {
          globalDiffs[q.difficulty]++;
        }

        if (!REQUIRED_TYPES.has(q.type)) {
          errors.push(`${label}: invalid type "${q.type}"`);
        } else {
          dTypes.add(q.type);
          globalTypes[q.type]++;
        }

        if (typeof q.stem !== 'string' || q.stem.trim().length < 20) {
          errors.push(`${label}: stem missing or too short`);
        } else {
          if (q.stem.length > 160) errors.push(`${label}: stem exceeds 160 characters`);
          checkControlChars(q.stem, `${label}.stem`, errors);
          validateKatexInText(q.stem, `${label}.stem`, errors);
          const sm = q.stem.match(STEM_SPOILER_REGEX);
          if (sm) {
            errors.push(`${label}.stem: spoiler leak matched "${sm[0]}"`);
          }
        }

        if (q.type === 'code_debug') {
          const codeStr = typeof q.code_snippet === 'string' ? q.code_snippet.trim() : '';
          const lines = codeStr ? codeStr.split('\n').length : 0;
          if (lines < 10 || lines > 26) {
            errors.push(`${label}: code_debug requires code_snippet with 10..26 lines, got ${lines}`);
          }
          const cm = codeStr.match(CODE_SPOILER_REGEX);
          if (cm) {
            errors.push(`${label}.code_snippet: spoiler comment/word matched "${cm[0]}"`);
          }
        }
        if (typeof q.code_snippet === 'string' && q.code_snippet.length > 0) {
          checkControlChars(q.code_snippet, `${label}.code_snippet`, errors);
        }

        if (!Array.isArray(q.options) || (q.options.length !== 4 && q.options.length !== 5)) {
          errors.push(`${label}: requires 4 or 5 options`);
        } else {
          const expectedIds = q.options.length === 4 ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C', 'D', 'E'];
          const actualIds = q.options.map((o) => o?.id);
          if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
            errors.push(`${label}: option IDs must be strictly ${JSON.stringify(expectedIds)}, got ${JSON.stringify(actualIds)}`);
          }

          const correctOpts = [];
          const wrongOpts = [];
          for (const opt of q.options) {
            if (typeof opt.text !== 'string' || opt.text.trim().length < 4) {
              errors.push(`${label}.opt(${opt.id}): option text missing or too short`);
            } else {
              checkControlChars(opt.text, `${label}.opt(${opt.id}).text`, errors);
              validateKatexInText(opt.text, `${label}.opt(${opt.id}).text`, errors);
              checkNoHardcodedOptionRef(opt.text, `${label}.opt(${opt.id}).text`, errors);
            }
            if (opt.is_correct === true) {
              correctOpts.push(opt);
              if (typeof opt.rationale !== 'string' || !opt.rationale.trim()) {
                errors.push(`${label}.opt(${opt.id}): correct option needs a reason`);
              } else {
                checkControlChars(opt.rationale, `${label}.opt(${opt.id}).rationale`, errors);
                validateKatexInText(opt.rationale, `${label}.opt(${opt.id}).rationale`, errors);
                checkNoHardcodedOptionRef(opt.rationale, `${label}.opt(${opt.id}).rationale`, errors);
              }
            } else {
              wrongOpts.push(opt);
              if (typeof opt.misconception !== 'string' || opt.misconception.trim().length < 10) {
                errors.push(`${label}.opt(${opt.id}): wrong option requires misconception (>= 10 chars)`);
              } else {
                checkControlChars(opt.misconception, `${label}.opt(${opt.id}).misconception`, errors);
                validateKatexInText(opt.misconception, `${label}.opt(${opt.id}).misconception`, errors);
                checkNoHardcodedOptionRef(opt.misconception, `${label}.opt(${opt.id}).misconception`, errors);
              }
            }
          }

          if (q.type === 'multi_choice') {
            dMultiCount++;
            if (correctOpts.length < 2) {
              errors.push(`${label}: multi_choice must have >= 2 correct options, got ${correctOpts.length}`);
            }
            multiCombos.add(correctOpts.map((o) => o.id).sort().join(','));
          } else {
            if (correctOpts.length !== 1) {
              errors.push(`${label}: ${q.type} must have exactly 1 correct option, got ${correctOpts.length}`);
            } else {
              const cid = correctOpts[0].id;
              if (cid in singlePosCounts) singlePosCounts[cid]++;
              dSingleCount++;
              globalSingleCount++;

              const correctLen = correctOpts[0].text.trim().length;
              const maxWrongLen = Math.max(...wrongOpts.map((w) => w.text.trim().length));
              const limit = Math.max(45, Math.ceil(maxWrongLen * 1.4));
              if (correctLen > limit) {
                errors.push(
                  `${label}: correct option (${correctLen} chars) exceeds anti-length-bias limit ${limit} (maxWrong=${maxWrongLen})`
                );
              }
              if (correctLen > maxWrongLen) {
                dCorrectLongest++;
                globalCorrectLongest++;
              }
            }
          }
        }

        // Count both parts of the feedback, not filler in the expandable text.
        const reasoning = Array.isArray(q.options) ? q.options.map(o =>
          o.is_correct ? o.rationale : o.misconception
        ).filter(text => typeof text === 'string').join('').trim().length : 0;
        if (typeof q.explanation !== 'string' || q.explanation.trim().length < 40 ||
            q.explanation.trim().length + reasoning < 80) {
          errors.push(`${label}: expected >= 40 chars of explanation, >= 80 with option feedback`);
        } else {
          checkControlChars(q.explanation, `${label}.explanation`, errors);
          validateKatexInText(q.explanation, `${label}.explanation`, errors);
          checkNoHardcodedOptionRef(q.explanation, `${label}.explanation`, errors);
        }

        if (!Array.isArray(q.tags) || q.tags.length === 0) {
          warnings.push(`${label}: missing tags`);
        }
      }

      for (const reqType of REQUIRED_TYPES) {
        if (!dTypes.has(reqType)) {
          errors.push(`Domain ${domain.id} is missing question type: ${reqType}`);
        }
      }
      for (const letter of ['A', 'B', 'C', 'D']) {
        if (singlePosCounts[letter] < 3) {
          errors.push(`Domain ${domain.id}: single-correct option '${letter}' appears only ${singlePosCounts[letter]} time(s), expected >= 3`);
        }
      }
      if (dSingleCount > 0 && singlePosCounts.A / dSingleCount > 0.35) {
        errors.push(`Domain ${domain.id}: option 'A' is correct in ${((singlePosCounts.A / dSingleCount) * 100).toFixed(1)}% (> 35%) of single-correct questions`);
      }
      if (dMultiCount < 3) {
        errors.push(`Domain ${domain.id}: expected >= 3 multi_choice questions, got ${dMultiCount}`);
      }
      if (multiCombos.size < 3) {
        errors.push(`Domain ${domain.id}: multi_choice must use >= 3 distinct correct combinations, got ${JSON.stringify([...multiCombos])}`);
      }
      const dLongestRate = dSingleCount > 0 ? dCorrectLongest / dSingleCount : 0;
      if (dLongestRate > 0.45) {
        errors.push(`Domain ${domain.id}: correct option is strictly longest in ${(dLongestRate * 100).toFixed(1)}% (> 45%) of single-correct questions`);
      }

      domainStats.set(domain.id, {
        count: items.length,
        types: [...dTypes].sort(),
        pos: singlePosCounts,
        longestPct: (dLongestRate * 100).toFixed(1),
        multiCombos: multiCombos.size,
      });
    }

    // Node 4-rung coverage check
    let coveredNodes = 0;
    for (const node of nodes) {
      const qs = nodeQuestions.get(node.id) ?? [];
      const uniqueDiffs = [...new Set(qs.map((x) => x.difficulty))].sort((a, b) => a - b);
      if (qs.length < 5) {
        errors.push(`Node ${node.id} has only ${qs.length} question(s), expected >= 5`);
        continue;
      }
      if (uniqueDiffs.length < 4) {
        errors.push(`Node ${node.id} has only ${uniqueDiffs.length} distinct difficulty level(s) (${uniqueDiffs.join(',')}), expected >= 4`);
        continue;
      }
      const minDiff = uniqueDiffs[0];
      if (minDiff > 2) {
        errors.push(`Node ${node.id} minimum difficulty is L${minDiff}, expected <= L2`);
      }
      if (node.domain_id === 'embodied_ai' && minDiff !== 1) {
        errors.push(`Embodied node ${node.id} minimum difficulty is L${minDiff}, expected L1`);
      }
      coveredNodes++;
    }

    // Global difficulty distribution
    if (globalDiffs[1] < 48) errors.push(`Global L1 count ${globalDiffs[1]} < 48`);
    if (globalDiffs[2] < 52) errors.push(`Global L2 count ${globalDiffs[2]} < 52`);
    if (globalDiffs[3] < 48) errors.push(`Global L3 count ${globalDiffs[3]} < 48`);
    if (globalDiffs[4] < 20) errors.push(`Global L4 count ${globalDiffs[4]} < 20`);
    if (globalDiffs[5] !== 0) errors.push(`Global L5 count ${globalDiffs[5]} must be 0`);

    const gLongestRate = globalSingleCount > 0 ? globalCorrectLongest / globalSingleCount : 0;
    if (gLongestRate > 0.45) {
      errors.push(`Global correct-is-longest rate ${(gLongestRate * 100).toFixed(1)}% > 45%`);
    }

    console.log('=== Human Benchmark v2 Bank Audit ===');
    console.log(`Domains: ${domains.length} | Leaf Nodes: ${nodes.length} | DAG Edges: ${totalEdges} (cross-domain: ${crossDomainEdges})`);
    console.log(`Questions: ${totalQuestions} | Covered Nodes (>=4 distinct rungs): ${coveredNodes}/${nodes.length}`);
    console.log(`Types: ${JSON.stringify(globalTypes)}`);
    console.log(`Difficulties: ${JSON.stringify(globalDiffs)}`);
    console.log(`Global Single-Correct Longest Rate: ${(gLongestRate * 100).toFixed(1)}% (limit <= 45%)`);
    for (const d of domains) {
      const st = domainStats.get(d.id);
      if (st) {
        console.log(
          `  - ${d.id.padEnd(12)} ${String(st.count).padStart(3)} Qs | pos=${JSON.stringify(st.pos)} | longest=${st.longestPct}% | multiCombos=${st.multiCombos}`
        );
      }
    }
  }

  if (warnings.length > 0) {
    console.log(`\nWarnings (${warnings.length}):`);
    for (const w of warnings.slice(0, 20)) console.log(`  [WARN] ${w}`);
  }

  if (errors.length > 0) {
    console.error(`\nAudit FAILED with ${errors.length} error(s):`);
    for (const e of errors.slice(0, 80)) console.error(`  [ERR] ${e}`);
    if (errors.length > 80) console.error(`  ... and ${errors.length - 80} more error(s)`);
    process.exit(1);
  }

  console.log('\nAudit PASSED with 0 errors!');
}

main();
