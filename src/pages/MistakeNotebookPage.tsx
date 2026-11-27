import React, { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MessageSquareText,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RichAcademicContent } from '../components/RichAcademicContent';

interface SubjectItem {
  id: number;
  name: string;
  code: string;
}

type MistakeCategory =
  | 'concept_misunderstanding'
  | 'calculation_error'
  | 'formula_forgot'
  | 'careless_reading'
  | 'incomplete_answer'
  | 'time_pressure';

const MISTAKE_CATEGORY_LABELS: Record<MistakeCategory, string> = {
  concept_misunderstanding: 'Concept Misunderstanding',
  calculation_error: 'Calculation Error',
  formula_forgot: 'Formula Forgot',
  careless_reading: 'Careless Reading',
  incomplete_answer: 'Incomplete Answer',
  time_pressure: 'Time Pressure',
};

interface MistakeEntry {
  id: number;
  subjectId: number;
  topicId: number | null;
  questionId: number | null;
  topicTitle: string;
  questionText: string;
  userAnswer: string;
  correctAnswer: string;
  reflectionNote: string;
  mistakeCategory: MistakeCategory;
  retryCount: number;
  nextReviewDate: string | null;
  source: 'mock_exam' | 'practice' | 'manual';
  status: 'open' | 'reviewed' | 'resolved';
  createdAt: string;
}

export function MistakeNotebookPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [subjectFilter, setSubjectFilter] = useState<string>(
    searchParams.get('subjectId') || 'all'
  );
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'reviewed' | 'resolved'>(
    'all'
  );
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [showAddForm, setShowAddForm] = useState(false);
  const [newSubjectId, setNewSubjectId] = useState('');
  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [newCategory, setNewCategory] = useState<MistakeCategory>('concept_misunderstanding');
  const [newQuestionText, setNewQuestionText] = useState('');
  const [newUserAnswer, setNewUserAnswer] = useState('');
  const [newCorrectAnswer, setNewCorrectAnswer] = useState('');
  const [newReflection, setNewReflection] = useState('');

  const [draftNotes, setDraftNotes] = useState<Record<number, string>>({});
  const [retryModalEntry, setRetryModalEntry] = useState<MistakeEntry | null>(null);
  const [retryAttempt, setRetryAttempt] = useState('');
  const [retryShowSolution, setRetryShowSolution] = useState(false);
  const [retryReflection, setRetryReflection] = useState('');
  const [pendingDelete, setPendingDelete] = useState<MistakeEntry | null>(null);

  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const { data: subjectsData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: SubjectItem[] }>('/api/subjects'),
  });

  const {
    data: mistakesData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['mistakes'],
    queryFn: () => apiFetch<{ mistakes: MistakeEntry[] }>('/api/mistakes'),
  });

  const subjectsList = subjectsData?.subjects || [];
  const allMistakes = mistakesData?.mistakes || [];

  const subjectMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const s of subjectsList) {
      map.set(s.id, s.code ? `${s.code} · ${s.name}` : s.name);
    }
    return map;
  }, [subjectsList]);

  const filteredMistakes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allMistakes.filter((item) => {
      if (subjectFilter !== 'all' && item.subjectId !== Number(subjectFilter)) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && item.mistakeCategory !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.questionText.toLowerCase().includes(q) ||
        item.topicTitle.toLowerCase().includes(q) ||
        item.reflectionNote.toLowerCase().includes(q) ||
        item.correctAnswer.toLowerCase().includes(q)
      );
    });
  }, [allMistakes, subjectFilter, statusFilter, categoryFilter, searchQuery]);

  const counts = useMemo(() => {
    const scoped =
      subjectFilter === 'all'
        ? allMistakes
        : allMistakes.filter((m) => m.subjectId === Number(subjectFilter));
    return {
      total: scoped.length,
      open: scoped.filter((m) => m.status === 'open').length,
      reviewed: scoped.filter((m) => m.status === 'reviewed').length,
      resolved: scoped.filter((m) => m.status === 'resolved').length,
    };
  }, [allMistakes, subjectFilter]);

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ mistake: MistakeEntry }>('/api/mistakes', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(newSubjectId || subjectsList[0]?.id),
          topicTitle: newTopicTitle.trim(),
          mistakeCategory: newCategory,
          questionText: newQuestionText.trim(),
          userAnswer: newUserAnswer.trim(),
          correctAnswer: newCorrectAnswer.trim(),
          reflectionNote: newReflection.trim(),
          source: 'manual',
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mistakes'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      setNewTopicTitle('');
      setNewQuestionText('');
      setNewUserAnswer('');
      setNewCorrectAnswer('');
      setNewReflection('');
      setShowAddForm(false);
      showToast('Mistake logged for targeted revision', { variant: 'success' });
    },
    onError: (err: Error) => {
      showToast('Failed to save mistake', { description: err.message, variant: 'error' });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      status,
      reflectionNote,
      mistakeCategory,
    }: {
      id: number;
      status?: 'open' | 'reviewed' | 'resolved';
      reflectionNote?: string;
      mistakeCategory?: MistakeCategory;
    }) =>
      apiFetch<{ mistake: MistakeEntry }>(`/api/mistakes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reflectionNote, mistakeCategory }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mistakes'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      showToast('Mistake notebook updated', { variant: 'success' });
    },
    onError: (err: Error) => {
      showToast('Update failed', { description: err.message, variant: 'error' });
    },
  });

  const retryMutation = useMutation({
    mutationFn: ({
      id,
      gotItRight,
      reflectionNote,
    }: {
      id: number;
      gotItRight: boolean;
      reflectionNote?: string;
    }) =>
      apiFetch<{ mistake: MistakeEntry }>(`/api/mistakes/${id}/retry`, {
        method: 'POST',
        body: JSON.stringify({ gotItRight, reflectionNote }),
      }),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['mistakes'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      queryClient.invalidateQueries({ queryKey: ['roadmap'] });
      setRetryModalEntry(null);
      setRetryAttempt('');
      setRetryShowSolution(false);
      showToast(
        vars.gotItRight
          ? 'Mistake marked resolved after retry'
          : 'Retry logged — scheduled for follow-up in 2 days',
        { variant: vars.gotItRight ? 'success' : 'info' }
      );
    },
    onError: (err: Error) => {
      showToast('Retry update failed', { description: err.message, variant: 'error' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/mistakes/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mistakes'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      setPendingDelete(null);
      showToast('Mistake entry deleted', { variant: 'success' });
    },
    onError: (err: Error) => {
      showToast('Delete failed', { description: err.message, variant: 'error' });
    },
  });

  const handleSubjectFilter = (val: string) => {
    setSubjectFilter(val);
    if (val === 'all') {
      searchParams.delete('subjectId');
    } else {
      searchParams.set('subjectId', val);
    }
    setSearchParams(searchParams, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Mistake Notebook
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Categorize errors, capture reflections, and retry missed questions until resolved.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!newSubjectId && subjectsList[0]) {
              setNewSubjectId(String(subjectsList[0].id));
            }
            setShowAddForm((v) => !v);
          }}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Log Mistake</span>
        </button>
      </div>

      {/* Metrics Strip */}
      <div className="grid gap-4 grid-cols-2 sm:grid-cols-4">
        <div className="holo-surface rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Open</p>
          <p className="mt-1 text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
            {counts.open}
          </p>
        </div>
        <div className="holo-surface rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Reviewed</p>
          <p className="mt-1 text-2xl font-bold text-cyan-600 dark:text-cyan-400 tabular-nums">
            {counts.reviewed}
          </p>
        </div>
        <div className="holo-surface rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Resolved</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {counts.resolved}
          </p>
        </div>
        <div className="holo-surface rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Logged</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {counts.total}
          </p>
        </div>
      </div>

      {/* Manual Mistake Entry Form */}
      <AnimatePresence>
        {showAddForm && (
          <motion.form
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!newQuestionText.trim()) return;
              createMutation.mutate();
            }}
            className="holo-surface rounded-xl p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Add Mistake Entry
            </h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Subject
                </label>
                <select
                  required
                  value={newSubjectId || String(subjectsList[0]?.id || '')}
                  onChange={(e) => setNewSubjectId(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {subjectsList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Error Category
                </label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as MistakeCategory)}
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {(Object.entries(MISTAKE_CATEGORY_LABELS) as Array<[MistakeCategory, string]>).map(
                    ([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Topic or Paper Reference
                </label>
                <input
                  type="text"
                  value={newTopicTitle}
                  onChange={(e) => setNewTopicTitle(e.target.value)}
                  placeholder="e.g. Unit 3 · Deadlock Prevention"
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Question / Concept
              </label>
              <textarea
                required
                rows={2}
                value={newQuestionText}
                onChange={(e) => setNewQuestionText(e.target.value)}
                placeholder="Write the question or problem statement you missed..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  What You Wrote
                </label>
                <textarea
                  rows={2}
                  value={newUserAnswer}
                  onChange={(e) => setNewUserAnswer(e.target.value)}
                  placeholder="Your previous answer or misconception..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Correct Answer / Formula
                </label>
                <textarea
                  rows={2}
                  value={newCorrectAnswer}
                  onChange={(e) => setNewCorrectAnswer(e.target.value)}
                  placeholder="Expected exam solution..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Reflection Note
              </label>
              <input
                type="text"
                value={newReflection}
                onChange={(e) => setNewReflection(e.target.value)}
                placeholder="Key insight so you do not repeat this mistake..."
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="min-h-[40px] rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending || subjectsList.length === 0}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
              >
                {createMutation.isPending && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Save Entry</span>
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800/70 w-fit">
          {(['all', 'open', 'reviewed', 'resolved'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#0E1525] dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search logged mistakes..."
              className="min-h-[40px] w-full sm:w-56 rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1525] dark:text-white"
            />
          </div>

          <select
            aria-label="Filter mistakes by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1525] dark:text-white"
          >
            <option value="all">All Categories</option>
            {(Object.entries(MISTAKE_CATEGORY_LABELS) as Array<[MistakeCategory, string]>).map(
              ([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              )
            )}
          </select>

          <select
            aria-label="Filter mistakes by subject"
            value={subjectFilter}
            onChange={(e) => handleSubjectFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1525] dark:text-white"
          >
            <option value="all">All Subjects</option>
            {subjectsList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525]"
            />
          ))}
        </div>
      ) : isError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-5 dark:border-red-900/50 dark:bg-red-950/30 flex items-center justify-between gap-4">
          <p className="text-sm text-red-700 dark:text-red-300">
            {error instanceof Error ? error.message : 'Unable to load mistake notebook.'}
          </p>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      ) : filteredMistakes.length === 0 ? (
        <div className="holo-surface rounded-xl p-8 text-center space-y-2">
          {allMistakes.length === 0 ? (
            <>
              <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                No mistakes logged yet
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Incorrect mock exam questions are captured automatically, or you can log practice errors manually.
              </p>
            </>
          ) : (
            <>
              <AlertTriangle className="mx-auto h-8 w-8 text-slate-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                No entries match your current filter
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Try clearing the search box or switching status/category filters to All.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredMistakes.map((entry) => {
            const noteValue =
              draftNotes[entry.id] !== undefined
                ? draftNotes[entry.id]
                : entry.reflectionNote;
            const noteDirty = noteValue !== entry.reflectionNote;

            return (
              <article
                key={entry.id}
                className="holo-surface rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {subjectMap.get(entry.subjectId) || 'Subject'}
                      </span>
                      {entry.topicTitle && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{entry.topicTitle}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        {entry.source === 'mock_exam'
                          ? 'Mock Exam'
                          : entry.source === 'practice'
                            ? 'Practice Bank'
                            : 'Manual Log'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        Retries: {entry.retryCount ?? 0}
                      </span>
                      {entry.nextReviewDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">Next review {entry.nextReviewDate}</span>
                        </>
                      )}
                    </div>
                    <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                      {entry.questionText}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setRetryModalEntry(entry);
                        setRetryAttempt('');
                        setRetryShowSolution(false);
                        setRetryReflection(entry.reflectionNote || '');
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Practice Retry</span>
                    </button>

                    <select
                      aria-label="Mistake category"
                      value={entry.mistakeCategory || 'concept_misunderstanding'}
                      disabled={updateMutation.isPending}
                      onChange={(e) =>
                        updateMutation.mutate({
                          id: entry.id,
                          mistakeCategory: e.target.value as MistakeCategory,
                        })
                      }
                      className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      {(Object.entries(MISTAKE_CATEGORY_LABELS) as Array<[MistakeCategory, string]>).map(
                        ([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        )
                      )}
                    </select>

                    <select
                      aria-label="Mistake resolution status"
                      value={entry.status}
                      disabled={updateMutation.isPending}
                      onChange={(e) =>
                        updateMutation.mutate({
                          id: entry.id,
                          status: e.target.value as 'open' | 'reviewed' | 'resolved',
                        })
                      }
                      className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      <option value="open">Open</option>
                      <option value="reviewed">Reviewed</option>
                      <option value="resolved">Resolved</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => setPendingDelete(entry)}
                      aria-label="Delete mistake entry"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {(entry.userAnswer || entry.correctAnswer) && (
                  <div className="grid gap-3 sm:grid-cols-2 border-t border-slate-100 pt-3 dark:border-slate-800/80">
                    <div>
                      <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                        Your Answer
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                        {entry.userAnswer || '(No answer recorded)'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        Expected Answer
                      </p>
                      <div className="mt-1 text-xs">
                        <RichAcademicContent
                          content={entry.correctAnswer || '(Not specified)'}
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-2 sm:flex-row sm:items-end border-t border-slate-100 pt-3 dark:border-slate-800/80">
                  <div className="flex-1">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Reflection &amp; Fix Note
                    </label>
                    <input
                      type="text"
                      value={noteValue}
                      onChange={(e) =>
                        setDraftNotes((prev) => ({ ...prev, [entry.id]: e.target.value }))
                      }
                      placeholder="Add why this was missed or the rule to remember..."
                      className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {noteDirty && (
                      <button
                        type="button"
                        disabled={updateMutation.isPending}
                        onClick={() =>
                          updateMutation.mutate({
                            id: entry.id,
                            reflectionNote: noteValue,
                          })
                        }
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>Save Note</span>
                      </button>
                    )}
                    <Link
                      to={`/tutor?subjectId=${entry.subjectId}`}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <MessageSquareText className="h-3.5 w-3.5" />
                      <span>Ask AI Tutor</span>
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Practice Retry Modal */}
      <AnimatePresence>
        {retryModalEntry && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16 }}
              className="holo-surface w-full max-w-xl rounded-2xl p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-cyan-600 dark:text-cyan-400">
                    Active Retry · {subjectMap.get(retryModalEntry.subjectId) || 'Subject'}
                  </p>
                  <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                    {retryModalEntry.questionText}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setRetryModalEntry(null)}
                  aria-label="Close retry dialog"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Write your fresh answer from memory before checking
                </label>
                <textarea
                  rows={3}
                  value={retryAttempt}
                  onChange={(e) => setRetryAttempt(e.target.value)}
                  placeholder="Recall the steps, key definition, or formula..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              {!retryShowSolution ? (
                <button
                  type="button"
                  onClick={() => setRetryShowSolution(true)}
                  className="rounded-lg border border-cyan-500/40 px-3.5 py-2 text-xs font-semibold text-cyan-700 hover:bg-cyan-50 dark:text-cyan-300 dark:hover:bg-cyan-950/40"
                >
                  Reveal Expected Answer to Self-Check
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                    <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 mb-1">
                      Expected Answer
                    </p>
                    <RichAcademicContent
                      content={retryModalEntry.correctAnswer || 'No reference answer recorded.'}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Updated Reflection Note
                    </label>
                    <input
                      type="text"
                      value={retryReflection}
                      onChange={(e) => setRetryReflection(e.target.value)}
                      className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={retryMutation.isPending}
                      onClick={() =>
                        retryMutation.mutate({
                          id: retryModalEntry.id,
                          gotItRight: false,
                          reflectionNote: retryReflection,
                        })
                      }
                      className="rounded-lg border border-amber-400 px-3.5 py-2 text-xs font-semibold text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40"
                    >
                      Still Need Practice (+2d)
                    </button>
                    <button
                      type="button"
                      disabled={retryMutation.isPending}
                      onClick={() =>
                        retryMutation.mutate({
                          id: retryModalEntry.id,
                          gotItRight: true,
                          reflectionNote: retryReflection,
                        })
                      }
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      Got It Right — Mark Resolved
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete mistake entry?"
        description="This entry and your reflection notes will be removed from your Mistake Notebook."
        confirmLabel="Delete Entry"
        loading={deleteMutation.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            deleteMutation.mutate(pendingDelete.id);
          }
        }}
      />
    </div>
  );
}
