import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, FileText, Loader2, Printer } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface ExportBundle {
  exportedAt: string;
  studentName: string;
  subjects: Array<{ id: number; name: string; code: string; examDate: string | null }>;
  topics: Array<{ id: number; subjectId: number; title: string; status: string }>;
  studyNotes: Array<{
    id: number;
    subjectId: number;
    topicId: number;
    simpleExplanation: string;
    revisionSummary: string;
    formulas: string[];
  }>;
  notebookEntries: Array<{ id: number; title: string; content: string; entryType: string }>;
  mistakes: Array<{
    id: number;
    topicTitle: string;
    questionText: string;
    userAnswer: string;
    correctAnswer: string;
    mistakeCategory: string;
    status: string;
  }>;
  flashcards: Array<{
    id: number;
    front: string;
    back: string;
    hint: string;
    cardType: string;
    masteryLevel: string;
    nextReviewDate: string;
  }>;
  submittedExams: Array<{
    id: number;
    title: string;
    totalMarks: number;
    obtainedMarks: number;
    percentage: number;
    submittedAt: string | null;
  }>;
}

function escapeCsv(val: string | number | null | undefined): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ExportCenterPage() {
  const [subjectId, setSubjectId] = useState<string>('');

  const { data: subData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: Array<{ id: number; name: string }> }>('/api/subjects'),
  });

  const { data: bundle, isLoading } = useQuery({
    queryKey: ['export-bundle', subjectId],
    queryFn: () =>
      apiFetch<ExportBundle>(
        `/api/exports/bundle${subjectId ? `?subjectId=${subjectId}` : ''}`
      ),
  });

  const subjects = subData?.subjects || [];

  const downloadMarkdownPack = () => {
    if (!bundle) return;
    const topicName = new Map(bundle.topics.map((t) => [t.id, t.title]));
    const lines: string[] = [
      `# StudyAI Revision Pack — ${bundle.studentName}`,
      `Exported: ${new Date(bundle.exportedAt).toLocaleString()}`,
      '',
      `## Subjects (${bundle.subjects.length})`,
      ...bundle.subjects.map(
        (s) => `- **${s.name}** ${s.code ? `(${s.code})` : ''} ${s.examDate ? `· Exam: ${s.examDate}` : ''}`
      ),
      '',
      `## Study Notes (${bundle.studyNotes.length})`,
    ];

    for (const note of bundle.studyNotes) {
      lines.push(`### ${topicName.get(note.topicId) || `Topic #${note.topicId}`}`);
      if (note.simpleExplanation) lines.push(note.simpleExplanation);
      if (note.formulas?.length) {
        lines.push('', '**Key Formulas / Syntax:**', ...note.formulas.map((f) => `- ${f}`));
      }
      if (note.revisionSummary) lines.push('', '**Revision Cues:**', note.revisionSummary);
      lines.push('');
    }

    if (bundle.notebookEntries.length > 0) {
      lines.push(`## Personal Notebook (${bundle.notebookEntries.length})`, '');
      for (const entry of bundle.notebookEntries) {
        lines.push(`### ${entry.title} (${entry.entryType})`, entry.content, '');
      }
    }

    triggerDownload('studyai-revision-pack.md', lines.join('\n'), 'text/markdown;charset=utf-8');
  };

  const downloadMistakesCsv = () => {
    if (!bundle) return;
    const rows = [
      ['Topic', 'Category', 'Status', 'Question', 'Your Answer', 'Correct Answer'].join(','),
      ...bundle.mistakes.map((m) =>
        [
          escapeCsv(m.topicTitle),
          escapeCsv(m.mistakeCategory),
          escapeCsv(m.status),
          escapeCsv(m.questionText),
          escapeCsv(m.userAnswer),
          escapeCsv(m.correctAnswer),
        ].join(',')
      ),
    ];
    triggerDownload('studyai-mistakes.csv', rows.join('\n'), 'text/csv;charset=utf-8');
  };

  const downloadFlashcardsCsv = () => {
    if (!bundle) return;
    const rows = [
      ['Front', 'Back', 'Hint', 'Card Type', 'Mastery Level', 'Next Review'].join(','),
      ...bundle.flashcards.map((f) =>
        [
          escapeCsv(f.front),
          escapeCsv(f.back),
          escapeCsv(f.hint),
          escapeCsv(f.cardType),
          escapeCsv(f.masteryLevel),
          escapeCsv(f.nextReviewDate),
        ].join(',')
      ),
    ];
    triggerDownload('studyai-flashcards.csv', rows.join('\n'), 'text/csv;charset=utf-8');
  };

  const downloadExamsCsv = () => {
    if (!bundle) return;
    const rows = [
      ['Exam Title', 'Obtained Marks', 'Total Marks', 'Percentage', 'Submitted At'].join(','),
      ...bundle.submittedExams.map((e) =>
        [
          escapeCsv(e.title),
          e.obtainedMarks,
          e.totalMarks,
          `${e.percentage}%`,
          escapeCsv(e.submittedAt),
        ].join(',')
      ),
    ];
    triggerDownload('studyai-exam-results.csv', rows.join('\n'), 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Academic Export Center
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Download portable Markdown study packs, CSV decks, mistake logs, and exam history for offline or print revision.
          </p>
        </div>

        <select
          value={subjectId}
          onChange={(e) => setSubjectId(e.target.value)}
          aria-label="Scope exports by subject"
          className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#0E1525] dark:text-white"
        >
          <option value="">All Subjects Combined</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {isLoading || !bundle ? (
        <div className="flex h-44 items-center justify-center text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin mr-2 text-cyan-500" />
          Preparing exportable records...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="holo-surface p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Complete Markdown Revision Pack
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Combines {bundle.studyNotes.length} topic study notes and {bundle.notebookEntries.length} personal notebook entries in clean Markdown.
                </p>
              </div>
              <FileText className="h-5 w-5 text-cyan-600 dark:text-cyan-400 shrink-0" />
            </div>
            <button
              type="button"
              onClick={downloadMarkdownPack}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500"
            >
              <Download className="h-4 w-4" />
              <span>Download Markdown (.md)</span>
            </button>
          </div>

          <div className="holo-surface p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Spaced Repetition Flashcards CSV
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Exports {bundle.flashcards.length} flashcards compatible with Anki, spreadsheets, and offline review.
                </p>
              </div>
              <FileSpreadsheet className="h-5 w-5 text-cyan-600 dark:text-cyan-400 shrink-0" />
            </div>
            <button
              type="button"
              onClick={downloadFlashcardsCsv}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-white dark:hover:bg-slate-800"
            >
              <Download className="h-4 w-4" />
              <span>Download Flashcards (.csv)</span>
            </button>
          </div>

          <div className="holo-surface p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Mistake Bank CSV
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Exports {bundle.mistakes.length} recorded mistake entries with categories, student answers, and solutions.
                </p>
              </div>
              <FileSpreadsheet className="h-5 w-5 text-cyan-600 dark:text-cyan-400 shrink-0" />
            </div>
            <button
              type="button"
              onClick={downloadMistakesCsv}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-white dark:hover:bg-slate-800"
            >
              <Download className="h-4 w-4" />
              <span>Download Mistakes (.csv)</span>
            </button>
          </div>

          <div className="holo-surface p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Mock Exam Results & Print View
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Exports {bundle.submittedExams.length} completed mock exam scorecards or opens a print sheet.
                </p>
              </div>
              <Printer className="h-5 w-5 text-cyan-600 dark:text-cyan-400 shrink-0" />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={downloadExamsCsv}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-white dark:hover:bg-slate-800"
              >
                <Download className="h-4 w-4" />
                <span>Download Exam CSV</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-white dark:hover:bg-slate-800"
              >
                <Printer className="h-4 w-4" />
                <span>Print Summary</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
