import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  BookX,
  CheckCircle2,
  Code2,
  Eye,
  Flag,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RichAcademicContent } from '../components/RichAcademicContent';

interface QuestionItem {
  id: number;
  subjectId: number;
  questionType: string;
  difficulty: string;
  marks: number;
  questionText: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  sourceType: string;
  sourceLabel: string;
  isSaved: boolean;
  isReported?: boolean;
  reportReason?: string;
}

interface SubjectOption {
  id: number;
  name: string;
}

function isOptionCorrect(option: string, correctAnswer: string): boolean {
  const normOpt = option.trim().toLowerCase();
  const normAns = correctAnswer.trim().toLowerCase();
  if (!normAns) return false;
  if (normOpt === normAns) return true;
  const optStripped = normOpt.replace(/^[a-d][).:\s]+/, '').trim();
  const ansStripped = normAns.replace(/^[a-d][).:\s]+/, '').trim();
  if (optStripped && ansStripped && optStripped === ansStripped) return true;
  if (normAns.length === 1 && normOpt.startsWith(`${normAns})`)) return true;
  if (normAns.length === 1 && normOpt.startsWith(`${normAns}.`)) return true;
  return false;
}

export function QuestionBankPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [selectedSubject, setSelectedSubject] = useState<string>(
    searchParams.get('subjectId') || ''
  );
  const [questionType, setQuestionType] = useState('mcq');
  const [difficulty, setDifficulty] = useState('medium');
  const [count, setCount] = useState(5);
  const [marks, setMarks] = useState(2);

  const [search, setSearch] = useState('');
  const [filterSaved, setFilterSaved] = useState(false);
  const [filterType, setFilterType] = useState('all');
  const [filterDifficulty, setFilterDifficulty] = useState('all');
  const [revealedIds, setRevealedIds] = useState<Record<number, boolean>>({});
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string>>({});
  const [codeDrafts, setCodeDrafts] = useState<Record<number, string>>({});
  const [savedMistakeIds, setSavedMistakeIds] = useState<Record<number, boolean>>({});
  const [reportingId, setReportingId] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  useEffect(() => {
    const paramSubj = searchParams.get('subjectId');
    if (paramSubj) setSelectedSubject(paramSubj);
  }, [searchParams]);

  const {
    data: qData,
    isLoading,
    error: qError,
    refetch,
  } = useQuery({
    queryKey: ['questions'],
    queryFn: () => apiFetch<{ questions: QuestionItem[] }>('/api/questions'),
  });

  const { data: subjData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: SubjectOption[] }>('/api/subjects'),
  });

  const subjects = subjData?.subjects || [];
  const activeSubjId = selectedSubject || (subjects[0] ? String(subjects[0].id) : '');

  const generateMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/questions/generate', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(activeSubjId),
          questionType,
          difficulty,
          count,
          marks,
        }),
      }),
    onMutate: () => setGenError(null),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['questions'] });
      showToast('Questions generated', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Question generation failed.');
    },
  });

  const saveMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/questions/${id}/toggle-save`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['questions'] });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Could not update bookmark.');
    },
  });

  const reportMutation = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      apiFetch(`/api/questions/${id}/report`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => {
      setReportingId(null);
      setReportReason('');
      queryClient.invalidateQueries({ queryKey: ['questions'] });
      showToast('Question flagged for review', { variant: 'info' });
    },
    onError: (err) => {
      showToast('Failed to report question', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/questions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setPendingDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ['questions'] });
      showToast('Question deleted', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Could not delete question.');
    },
  });

  const saveMistakeMutation = useMutation({
    mutationFn: (payload: { q: QuestionItem; chosen?: string }) =>
      apiFetch('/api/mistakes', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: payload.q.subjectId,
          questionId: payload.q.id,
          topicTitle: payload.q.sourceLabel || 'Practice Question',
          questionText: payload.q.questionText,
          userAnswer: payload.chosen || '',
          correctAnswer: payload.q.correctAnswer,
          reflectionNote: payload.q.explanation || '',
          source: 'practice',
        }),
      }),
    onSuccess: (_res, payload) => {
      setSavedMistakeIds((prev) => ({ ...prev, [payload.q.id]: true }));
      queryClient.invalidateQueries({ queryKey: ['mistakes'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      showToast('Saved to Mistake Notebook', { variant: 'success' });
    },
    onError: (err) => {
      showToast('Could not save mistake', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const subMap = useMemo(
    () => new Map(subjects.map((s) => [s.id, s.name])),
    [subjects]
  );

  const filtered = (qData?.questions || []).filter((q) => {
    if (filterSaved && !q.isSaved) return false;
    if (selectedSubject && String(q.subjectId) !== selectedSubject) return false;
    if (filterType !== 'all' && q.questionType !== filterType) return false;
    if (filterDifficulty !== 'all' && q.difficulty !== filterDifficulty) return false;
    if (search.trim()) {
      return q.questionText.toLowerCase().includes(search.trim().toLowerCase());
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Question Bank
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Generate syllabus-aligned practice questions across objective, numerical, programming, and descriptive formats.
        </p>
      </div>

      {/* Generator Bar */}
      <div className="holo-surface rounded-2xl p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <select
            value={activeSubjId}
            onChange={(e) => setSelectedSubject(e.target.value)}
            className="lg:col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
          >
            {subjects.length === 0 && <option value="">No subjects yet</option>}
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={questionType}
            onChange={(e) => setQuestionType(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
          >
            <option value="mcq">Multiple Choice</option>
            <option value="fill_blank">Fill in the Blanks</option>
            <option value="true_false">True / False</option>
            <option value="short_answer">Short Answer</option>
            <option value="long_answer">Long Answer</option>
            <option value="numerical">Numerical</option>
            <option value="programming">Programming</option>
          </select>

          <select
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
          >
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>

          <input
            type="number"
            min={1}
            max={15}
            value={marks}
            onChange={(e) => setMarks(Number(e.target.value))}
            placeholder="Marks"
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 tabular-nums dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
          />

          <button
            type="button"
            disabled={!activeSubjId || generateMutation.isPending}
            onClick={() => generateMutation.mutate()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
          >
            {generateMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>Generate {count}</span>
          </button>
        </div>

        {genError && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {genError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter questions..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              aria-label="Filter by question type"
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            >
              <option value="all">All Types</option>
              <option value="mcq">MCQ</option>
              <option value="fill_blank">Fill Blank</option>
              <option value="true_false">True/False</option>
              <option value="short_answer">Short Answer</option>
              <option value="long_answer">Long Answer</option>
              <option value="numerical">Numerical</option>
              <option value="programming">Programming</option>
            </select>
            <select
              value={filterDifficulty}
              onChange={(e) => setFilterDifficulty(e.target.value)}
              aria-label="Filter by difficulty"
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            >
              <option value="all">All Levels</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={filterSaved}
                onChange={(e) => setFilterSaved(e.target.checked)}
              />
              <span>Saved only</span>
            </label>
            <select
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
              aria-label="Generation batch size"
              className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            >
              <option value={3}>Batch: 3</option>
              <option value={5}>Batch: 5</option>
              <option value={10}>Batch: 10</option>
            </select>
          </div>
        </div>
      </div>

      {/* Question List */}
      {isLoading ? (
        <div className="h-48 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525] animate-pulse" />
      ) : qError ? (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-6 dark:border-red-900/60 dark:bg-red-950/30 flex items-center justify-between gap-4">
          <p className="text-sm text-red-700 dark:text-red-300">
            {qError instanceof Error ? qError.message : 'Unable to load question bank.'}
          </p>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-800 dark:text-red-300 shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="holo-surface rounded-2xl p-10 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No matching questions yet. Select a subject above and generate practice questions.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((q) => {
            const chosenOption = selectedAnswers[q.id];
            const hasAnswered = Boolean(chosenOption);
            const revealed = Boolean(revealedIds[q.id]) || hasAnswered;
            const draftCode = codeDrafts[q.id] ?? '';

            const interactiveOptions =
              q.options && q.options.length > 0
                ? q.options
                : q.questionType === 'true_false'
                  ? ['True', 'False']
                  : [];

            return (
              <div
                key={q.id}
                className="holo-surface rounded-2xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {subMap.get(q.subjectId) || 'Subject'} · {q.questionType.replace('_', ' ')} ·{' '}
                      {q.difficulty} · {q.marks} marks · {q.sourceLabel}
                      {q.isReported ? ' · Flagged' : ''}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {q.questionText}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => saveMutation.mutate(q.id)}
                      aria-label={q.isSaved ? 'Remove bookmark' : 'Bookmark question'}
                      className={`p-1.5 rounded-lg border ${
                        q.isSaved
                          ? 'border-violet-500 text-violet-600 dark:text-violet-400'
                          : 'border-slate-200 text-slate-400 dark:border-slate-700'
                      }`}
                    >
                      <Bookmark className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (reportingId === q.id) {
                          setReportingId(null);
                        } else {
                          setReportingId(q.id);
                          setReportReason(q.reportReason || '');
                        }
                      }}
                      aria-label="Report issue with question"
                      className={`p-1.5 rounded-lg border ${
                        q.isReported
                          ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                          : 'border-slate-200 text-slate-400 hover:text-amber-500 dark:border-slate-700'
                      }`}
                    >
                      <Flag className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={deleteMutation.isPending}
                      onClick={() => setPendingDeleteId(q.id)}
                      aria-label="Delete question"
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-500 dark:border-slate-700 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {reportingId === q.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!reportReason.trim()) return;
                      reportMutation.mutate({ id: q.id, reason: reportReason.trim() });
                    }}
                    className="flex flex-col sm:flex-row gap-2 rounded-xl border border-amber-300/60 bg-amber-50/70 p-3 dark:border-amber-800/50 dark:bg-amber-950/20"
                  >
                    <input
                      type="text"
                      required
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      placeholder="Describe the error (wrong answer key, typo, out of syllabus)..."
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={reportMutation.isPending}
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
                      >
                        Submit Flag
                      </button>
                      <button
                        type="button"
                        onClick={() => setReportingId(null)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {q.questionType === 'programming' && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-[#070B14] space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5 font-medium text-cyan-700 dark:text-cyan-300">
                        <Code2 className="h-3.5 w-3.5" />
                        <span>Client-Side Code Scratchpad</span>
                      </span>
                      {draftCode && (
                        <button
                          type="button"
                          onClick={() =>
                            setCodeDrafts((prev) => ({ ...prev, [q.id]: '' }))
                          }
                          className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={5}
                      value={draftCode}
                      onChange={(e) =>
                        setCodeDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                      }
                      spellCheck={false}
                      placeholder="// Draft your pseudocode or implementation locally, then reveal the model answer to compare..."
                      className="w-full rounded-lg border border-slate-200 bg-white p-3 font-mono text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-800 dark:bg-[#0A101D] dark:text-cyan-100"
                    />
                  </div>
                )}

                {interactiveOptions.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {interactiveOptions.map((opt, i) => {
                      const isChosen = chosenOption === opt;
                      const correct = isOptionCorrect(opt, q.correctAnswer);

                      let btnStyle =
                        'border-slate-200 bg-slate-50 text-slate-700 hover:border-cyan-400 dark:border-slate-800 dark:bg-[#070B14] dark:text-slate-300';
                      if (hasAnswered) {
                        if (correct) {
                          btnStyle =
                            'border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300';
                        } else if (isChosen) {
                          btnStyle =
                            'border-red-400 bg-red-50 text-red-700 dark:border-red-700 dark:bg-red-950/40 dark:text-red-300';
                        }
                      }

                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() =>
                            setSelectedAnswers((prev) => ({ ...prev, [q.id]: opt }))
                          }
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${btnStyle}`}
                        >
                          <span>{opt}</span>
                          {hasAnswered && correct && (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          )}
                          {hasAnswered && isChosen && !correct && (
                            <XCircle className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (hasAnswered) {
                        setSelectedAnswers((prev) => {
                          const next = { ...prev };
                          delete next[q.id];
                          return next;
                        });
                        setRevealedIds((prev) => ({ ...prev, [q.id]: false }));
                      } else {
                        setRevealedIds((prev) => ({ ...prev, [q.id]: !prev[q.id] }));
                      }
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>
                      {hasAnswered
                        ? 'Reset Practice Attempt'
                        : revealed
                          ? 'Hide Model Answer'
                          : 'View Model Answer'}
                    </span>
                  </button>

                  {savedMistakeIds[q.id] ? (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      Logged in Mistake Notebook
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={saveMistakeMutation.isPending}
                      onClick={() =>
                        saveMistakeMutation.mutate({
                          q,
                          chosen: chosenOption || draftCode || undefined,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        hasAnswered && !isOptionCorrect(chosenOption, q.correctAnswer)
                          ? 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <BookX className="h-3.5 w-3.5" />
                      <span>Save to Mistakes</span>
                    </button>
                  )}
                </div>

                {revealed && (
                  <div className="mt-2 rounded-xl bg-slate-50 p-4 text-xs text-slate-700 dark:bg-[#070B14] dark:text-slate-300 space-y-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white mb-1">
                        Model Answer
                      </p>
                      <RichAcademicContent content={q.correctAnswer} />
                    </div>
                    {q.explanation && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                        <p className="font-semibold text-slate-900 dark:text-white mb-1">
                          Explanation
                        </p>
                        <RichAcademicContent content={q.explanation} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title="Delete practice question?"
        description="This removes the question from your Question Bank."
        confirmLabel="Delete"
        loading={deleteMutation.isPending}
        onCancel={() => setPendingDeleteId(null)}
        onConfirm={() => {
          if (pendingDeleteId !== null) deleteMutation.mutate(pendingDeleteId);
        }}
      />
    </div>
  );
}
