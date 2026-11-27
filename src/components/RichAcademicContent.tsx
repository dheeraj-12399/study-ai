import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface RichAcademicContentProps {
  content: string;
  className?: string;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  let remaining = text;
  let keyCounter = 0;

  while (remaining.length > 0) {
    const codeMatch = remaining.match(/`([^`]+)`/);
    const boldMatch = remaining.match(/\*\*([^*]+)\*\*/);
    const italicMatch = remaining.match(/(^|[^*])\*([^*]+)\*/);

    type MatchEntry = { index: number; length: number; node: React.ReactNode; prefix?: string };
    const candidates: MatchEntry[] = [];

    if (codeMatch && codeMatch.index !== undefined) {
      candidates.push({
        index: codeMatch.index,
        length: codeMatch[0].length,
        node: (
          <code
            key={`code-${keyCounter++}`}
            className="rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[0.86em] text-cyan-800 dark:border-cyan-500/20 dark:bg-[#081020] dark:text-cyan-300"
          >
            {codeMatch[1]}
          </code>
        ),
      });
    }

    if (boldMatch && boldMatch.index !== undefined) {
      candidates.push({
        index: boldMatch.index,
        length: boldMatch[0].length,
        node: (
          <strong
            key={`bold-${keyCounter++}`}
            className="font-semibold text-slate-900 dark:text-white"
          >
            {boldMatch[1]}
          </strong>
        ),
      });
    }

    if (italicMatch && italicMatch.index !== undefined) {
      const prefix = italicMatch[1] || '';
      candidates.push({
        index: italicMatch.index + prefix.length,
        length: italicMatch[0].length - prefix.length,
        node: (
          <em key={`em-${keyCounter++}`} className="italic">
            {italicMatch[2]}
          </em>
        ),
      });
    }

    if (candidates.length === 0) {
      tokens.push(remaining);
      break;
    }

    candidates.sort((a, b) => a.index - b.index);
    const winner = candidates[0];
    if (winner.index > 0) {
      tokens.push(remaining.slice(0, winner.index));
    }
    tokens.push(winner.node);
    remaining = remaining.slice(winner.index + winner.length);
  }

  return tokens;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in some environments
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-slate-200 bg-slate-900 text-slate-100 dark:border-cyan-500/20 dark:bg-[#060B16]">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/60 px-3.5 py-2 text-xs text-slate-400">
        <span className="font-mono uppercase tracking-wider text-[11px] text-cyan-300">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-slate-100">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function RichAcademicContent({ content, className = '' }: RichAcademicContentProps) {
  if (!content || !content.trim()) return null;

  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: React.ReactNode[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const line = lines[idx];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      idx += 1;
      const codeLines: string[] = [];
      while (idx < lines.length && !lines[idx].trim().startsWith('```')) {
        codeLines.push(lines[idx]);
        idx += 1;
      }
      idx += 1;
      blocks.push(<CodeBlock key={`block-${blocks.length}`} language={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Markdown table
    if (
      line.trim().startsWith('|') &&
      idx + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|/.test(lines[idx + 1])
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(line);
      idx += 2;
      const rows: string[][] = [];
      while (idx < lines.length && lines[idx].trim().startsWith('|')) {
        rows.push(parseCells(lines[idx]));
        idx += 1;
      }

      blocks.push(
        <div
          key={`table-${blocks.length}`}
          className="my-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-cyan-500/20"
        >
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
            <thead className="bg-slate-100 dark:bg-[#0B1325]">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-cyan-200"
                  >
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800/80 dark:bg-[#09101E]">
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300 align-top"
                    >
                      {renderInlineMarkdown(r[cIdx] || '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const headingClass =
        level === 1
          ? 'text-base font-bold text-slate-900 dark:text-white mt-4 mb-1.5'
          : level === 2
            ? 'text-sm font-bold text-slate-900 dark:text-cyan-200 mt-3.5 mb-1.5'
            : 'text-sm font-semibold text-slate-800 dark:text-slate-100 mt-3 mb-1';
      blocks.push(
        <div key={`h-${blocks.length}`} className={headingClass}>
          {renderInlineMarkdown(text)}
        </div>
      );
      idx += 1;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('> ')) {
      const quoteLines: string[] = [];
      while (idx < lines.length && lines[idx].trim().startsWith('> ')) {
        quoteLines.push(lines[idx].trim().slice(2));
        idx += 1;
      }
      blocks.push(
        <div
          key={`quote-${blocks.length}`}
          className="my-2.5 rounded-xl border border-cyan-500/25 bg-cyan-500/5 px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200"
        >
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx} className={qIdx > 0 ? 'mt-1' : ''}>
              {renderInlineMarkdown(ql)}
            </p>
          ))}
        </div>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (idx < lines.length && /^\s*[-*•]\s+/.test(lines[idx])) {
        items.push(lines[idx].replace(/^\s*[-*•]\s+/, ''));
        idx += 1;
      }
      blocks.push(
        <ul key={`ul-${blocks.length}`} className="my-2 space-y-1.5 pl-5 list-disc text-sm leading-relaxed">
          {items.map((item, iIdx) => (
            <li key={iIdx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (idx < lines.length && /^\s*\d+[.)]\s+/.test(lines[idx])) {
        items.push(lines[idx].replace(/^\s*\d+[.)]\s+/, ''));
        idx += 1;
      }
      blocks.push(
        <ol key={`ol-${blocks.length}`} className="my-2 space-y-1.5 pl-5 list-decimal text-sm leading-relaxed">
          {items.map((item, iIdx) => (
            <li key={iIdx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      idx += 1;
      continue;
    }

    // Regular paragraph (group contiguous non-empty lines that aren't special syntax)
    const paraLines: string[] = [];
    while (
      idx < lines.length &&
      lines[idx].trim() &&
      !lines[idx].trim().startsWith('```') &&
      !lines[idx].trim().startsWith('|') &&
      !/^#{1,4}\s+/.test(lines[idx]) &&
      !lines[idx].trim().startsWith('> ') &&
      !/^\s*[-*•]\s+/.test(lines[idx]) &&
      !/^\s*\d+[.)]\s+/.test(lines[idx])
    ) {
      paraLines.push(lines[idx]);
      idx += 1;
    }

    blocks.push(
      <p key={`p-${blocks.length}`} className="text-sm leading-relaxed [&:not(:first-child)]:mt-2">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>
    );
  }

  return <div className={`space-y-1 text-slate-700 dark:text-slate-200 ${className}`}>{blocks}</div>;
}
