import React, { useMemo } from 'react';
import katex from 'katex';

interface MathMarkdownProps {
  content: string;
  className?: string;
  inline?: boolean;
}

type BlockToken =
  | { kind: 'code'; lang: string; value: string }
  | { kind: 'math_display'; value: string }
  | { kind: 'text'; value: string };

type InlineToken =
  | { kind: 'code'; value: string }
  | { kind: 'math'; value: string }
  | { kind: 'bold'; value: string }
  | { kind: 'text'; value: string };

const PYTHON_KEYWORDS = new Set([
  'def', 'class', 'return', 'import', 'from', 'as', 'if', 'elif', 'else', 'for',
  'while', 'in', 'not', 'and', 'or', 'True', 'False', 'None', 'with', 'try',
  'except', 'finally', 'raise', 'lambda', 'yield', 'pass', 'break', 'continue',
  'async', 'await', 'is', 'assert', 'super', 'self',
]);

export function highlightPythonLine(line: string): React.ReactNode {
  // Split comment portion outside strings cleanly (simple heuristic)
  let inSingle = false;
  let inDouble = false;
  let commentIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const prev = i > 0 ? line[i - 1] : '';
    if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
    else if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) {
      commentIdx = i;
      break;
    }
  }
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : '';

  const tokens = codePart.split(/(\s+|"[^"]*"|'[^']*'|@[\w.]+|\b\d+(?:\.\d+)?\b|[()[\]{}:,=.+\-*/<>!]+)/g);

  return (
    <>
      {tokens.map((tok, i) => {
        if (!tok) return null;
        if (tok.startsWith('"') || tok.startsWith("'")) {
          return (
            <span key={i} className="text-emerald-300">
              {tok}
            </span>
          );
        }
        if (tok.startsWith('@')) {
          return (
            <span key={i} className="text-amber-300">
              {tok}
            </span>
          );
        }
        if (PYTHON_KEYWORDS.has(tok)) {
          return (
            <span key={i} className="text-sky-300 font-semibold">
              {tok}
            </span>
          );
        }
        if (/^\d+(?:\.\d+)?$/.test(tok)) {
          return (
            <span key={i} className="text-orange-300">
              {tok}
            </span>
          );
        }
        return <span key={i}>{tok}</span>;
      })}
      {commentPart && (
        <span className="text-slate-400 italic">{commentPart}</span>
      )}
    </>
  );
}

export const CodeBlock: React.FC<{
  code: string;
  language?: string;
  title?: string;
}> = ({ code, language = 'python', title }) => {
  const lines = useMemo(() => code.replace(/\n$/, '').split('\n'), [code]);

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-slate-800 bg-slate-950 shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3.5 py-2 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <span className="flex gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
          </span>
          <span className="font-mono text-slate-300">{title ?? language}</span>
        </div>
        <span className="text-[11px] text-slate-500">{lines.length} lines</span>
      </div>
      <div className="overflow-x-auto p-3 text-[13px] leading-6 text-slate-100">
        <table className="w-full border-collapse font-mono">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-slate-900/60">
                <td className="select-none pr-4 text-right align-top text-xs text-slate-500 w-8">
                  {idx + 1}
                </td>
                <td className="whitespace-pre pr-3">
                  {language === 'python' || language === 'py'
                    ? highlightPythonLine(line)
                    : line}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

function renderKatexSafe(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
    });
  } catch {
    return expr;
  }
}

/**
 * Tokenize fenced code blocks BEFORE math delimiters so `$` inside code never triggers KaTeX.
 */
function tokenizeBlocks(input: string): BlockToken[] {
  const result: BlockToken[] = [];
  const fenceRegex = /```([\w+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushTextWithDisplayMath = (segment: string) => {
    const mathRegex = /\$\$([\s\S]+?)\$\$/g;
    let mLast = 0;
    let m: RegExpExecArray | null;
    while ((m = mathRegex.exec(segment)) !== null) {
      if (m.index > mLast) {
        result.push({ kind: 'text', value: segment.slice(mLast, m.index) });
      }
      result.push({ kind: 'math_display', value: m[1] });
      mLast = m.index + m[0].length;
    }
    if (mLast < segment.length) {
      result.push({ kind: 'text', value: segment.slice(mLast) });
    }
  };

  while ((match = fenceRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      pushTextWithDisplayMath(input.slice(lastIndex, match.index));
    }
    result.push({
      kind: 'code',
      lang: match[1] || 'python',
      value: match[2],
    });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < input.length) {
    pushTextWithDisplayMath(input.slice(lastIndex));
  }
  return result;
}

/**
 * Tokenize inline code spans (`...`) BEFORE inline math ($...$) and bold (**...**).
 */
function tokenizeInline(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let i = 0;
  let buf = '';

  const flush = () => {
    if (buf) {
      tokens.push({ kind: 'text', value: buf });
      buf = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // Escaped dollar \$
    if (ch === '\\' && input[i + 1] === '$') {
      buf += '$';
      i += 2;
      continue;
    }

    // Inline code span
    if (ch === '`') {
      const end = input.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        tokens.push({ kind: 'code', value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Inline math $...$
    if (ch === '$' && input[i + 1] !== '$') {
      let end = i + 1;
      while (end < input.length) {
        if (input[end] === '$' && input[end - 1] !== '\\') break;
        if (input[end] === '\n') {
          end = -1;
          break;
        }
        end++;
      }
      if (end > i + 1 && end < input.length) {
        flush();
        tokens.push({ kind: 'math', value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Bold **...**
    if (ch === '*' && input[i + 1] === '*') {
      const end = input.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        tokens.push({ kind: 'bold', value: input.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    buf += ch;
    i++;
  }

  flush();
  return tokens;
}

function renderInlineTokens(text: string): React.ReactNode {
  const tokens = tokenizeInline(text);
  return tokens.map((tok, idx) => {
    if (tok.kind === 'code') {
      return (
        <code
          key={idx}
          className="mx-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[0.9em] font-mono text-indigo-700 border border-slate-200/80"
        >
          {tok.value}
        </code>
      );
    }
    if (tok.kind === 'math') {
      return (
        <span
          key={idx}
          dangerouslySetInnerHTML={{ __html: renderKatexSafe(tok.value, false) }}
        />
      );
    }
    if (tok.kind === 'bold') {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {renderInlineTokens(tok.value)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{tok.value}</React.Fragment>;
  });
}

export const MathMarkdown: React.FC<MathMarkdownProps> = ({
  content,
  className = '',
  inline = false,
}) => {
  const blocks = useMemo(() => tokenizeBlocks(content || ''), [content]);

  if (inline) {
    return (
      <span className={className}>
        {renderInlineTokens((content || '').replace(/\n+/g, ' '))}
      </span>
    );
  }

  return (
    <div className={`space-y-2 leading-relaxed ${className}`}>
      {blocks.map((block, bIdx) => {
        if (block.kind === 'code') {
          return (
            <CodeBlock key={bIdx} code={block.value} language={block.lang} />
          );
        }
        if (block.kind === 'math_display') {
          return (
            <div
              key={bIdx}
              className="my-2 overflow-x-auto rounded-lg bg-slate-50/80 px-3 py-1.5 border border-slate-200/60"
              dangerouslySetInnerHTML={{
                __html: renderKatexSafe(block.value, true),
              }}
            />
          );
        }
        // Paragraphs & simple bullet lists
        const paragraphs = block.value
          .split(/\n{2,}/)
          .map((p) => p.trim())
          .filter(Boolean);

        return (
          <React.Fragment key={bIdx}>
            {paragraphs.map((para, pIdx) => {
              const lines = para.split('\n');
              const isList = lines.every((l) => /^\s*[-*•]\s+/.test(l));
              if (isList) {
                return (
                  <ul key={pIdx} className="list-disc pl-5 space-y-1">
                    {lines.map((l, li) => (
                      <li key={li}>
                        {renderInlineTokens(l.replace(/^\s*[-*•]\s+/, ''))}
                      </li>
                    ))}
                  </ul>
                );
              }
              return (
                <p key={pIdx} className="whitespace-pre-line">
                  {renderInlineTokens(para)}
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
};

export function QuestionReferences({ references }: { references?: string[] }) {
  if (!references?.length) return null;
  return (
    <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
      {references.map(ref => {
        const match = ref.match(/^(.*?)\s*·\s*(https:\/\/[^\s]+)$/);
        return match ? (
          <a key={ref} href={match[2]} target="_blank" rel="noopener noreferrer"
            className="text-indigo-700 underline underline-offset-2">
            {match[1]} ↗
          </a>
        ) : <span key={ref}>{ref}</span>;
      })}
    </div>
  );
}
