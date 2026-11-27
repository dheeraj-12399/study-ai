import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Loader2, Mic, RotateCcw, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { VivaQuestionItem } from '../db/schema';

interface VivaSession {
  id: number;
  subjectId: number;
  title: string;
  questionsJson: VivaQuestionItem[];
  createdAt: string;
}

export function VivaPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [subjectId, setSubjectId] = useState(searchParams.get('subjectId') || '');
  const [count, setCount] = useState(6);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [pendingDeleteSession, setPendingDeleteSession] = useState<{
    id: number;
    title: string;
  } | null>(null);

  useEffect(() => {
    const paramSubj = searchParams.get('subjectId');
    if (paramSubj) setSubjectId(paramSubj);
  }, [searchParams]);

  const { data: subjectsData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: Array<{ id: number; name: string }> }>('/api/subjects'),
  });

  const {
    data: vivaData,
    isLoading: loadingViva,
    error: vivaError,
    refetch: refetchViva,
  } = useQuery({
    queryKey: ['viva'],
    queryFn: () => apiFetch<{ sessions: VivaSession[] }>('/api/viva'),
  });

  const subjects = subjectsData?.subjects || [];
  const chosenSubject = subjectId || (subjects[0] ? String(subjects[0].id) : '');

  const generateMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ session: VivaSession }>('/api/viva/generate', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(chosenSubject),
          count,
        }),
      }),
    onMutate: () => setError(null),
    onSuccess: (res) => {
      setActiveSessionId(res.session.id);
      queryClient.invalidateQueries({ queryKey: ['viva'] });
      showToast('Mock viva session generated', { variant: 'success' });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to generate viva session.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/viva/${id}`, { method: 'DELETE' }),
    onSuccess: (_res, deletedId) => {
      if (activeSessionId === deletedId) setActiveSessionId(null);
      setPendingDeleteSession(null);
      queryClient.invalidateQueries({ queryKey: ['viva'] });
      showToast('Viva session deleted', { variant: 'success' });
    },
    onError: (err) => {
      showToast('Could not delete session', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const sessions = vivaData?.sessions || [];
  const activeSession =
    sessions.find((s) => s.id === activeSessionId) || sessions[0] || null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Viva & Practical Preparation
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Practice oral examination questions with crisp spoken answers, examiner follow-ups, and core practical concepts.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0E1525]">
        <select
          value={chosenSubject}
          aria-label="Subject for viva session"
          onChange={(e) => setSubjectId(e.target.value)}
          className="flex-1 min-w-[200px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
        >
          {subjects.length === 0 && <option value="">No subjects yet</option>}
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={count}
          aria-label="Number of viva questions"
          onChange={(e) => setCount(Number(e.target.value))}
          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
        >
          <option value={5}>5 Questions</option>
          <option value={8}>8 Questions</option>
          <option value={10}>10 Questions</option>
        </select>

        <button
          type="button"
          disabled={!chosenSubject || generateMutation.isPending}
          onClick={() => generateMutation.mutate()}
          className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
        >
          {generateMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Mic className="h-4 w-4" />
          )}
          <span>Start Mock Viva Session</span>
        </button>
      </div>

      {sessions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {sessions.map((s) => (
            <div key={s.id} className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveSessionId(s.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeSession?.id === s.id
                    ? 'border-violet-600 bg-violet-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-[#0E1525] dark:text-slate-300'
                }`}
              >
                {s.title}
              </button>
              <button
                type="button"
                onClick={() => setPendingDeleteSession({ id: s.id, title: s.title })}
                aria-label={`Delete ${s.title}`}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:text-red-500 dark:border-slate-800"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {loadingViva ? (
        <div className="h-48 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525] animate-pulse" />
      ) : vivaError ? (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-6 dark:border-red-900/60 dark:bg-red-950/30 flex items-center justify-between gap-4">
          <p className="text-sm text-red-700 dark:text-red-300">
            {vivaError instanceof Error ? vivaError.message : 'Unable to load viva sessions.'}
          </p>
          <button
            type="button"
            onClick={() => refetchViva()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-800 dark:text-red-300 shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      ) : !activeSession ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-[#0E1525]">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Select a subject above and launch a mock viva session to practice oral examiner questions.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {activeSession.questionsJson.map((q, idx) => {
            const isOpen = Boolean(revealed[q.id]);
            return (
              <div
                key={q.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0E1525] space-y-3"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Question {idx + 1} · Practical Concept: {q.practicalConcept}
                    </p>
                    <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
                      {q.question}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setRevealed((p) => ({ ...p, [q.id]: !p[q.id] }))
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-violet-600 hover:bg-slate-50 dark:border-slate-700 dark:text-violet-400 dark:hover:bg-slate-800 shrink-0"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>{isOpen ? 'Hide Answer' : 'Reveal Answer'}</span>
                  </button>
                </div>

                {isOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16 }}
                    className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-sm"
                  >
                    <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-[#070B14]">
                      <p className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                        Crisp Spoken Answer
                      </p>
                      <p className="mt-1 text-slate-900 dark:text-slate-100">
                        {q.shortAnswer}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Detailed Explanation
                      </p>
                      <p className="mt-1 text-slate-600 dark:text-slate-400">
                        {q.detailedExplanation}
                      </p>
                    </div>
                    {q.followUpQuestions?.length > 0 && (
                      <div>
                        <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Likely Examiner Follow-ups
                        </p>
                        <ul className="mt-1 list-disc pl-5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                          {q.followUpQuestions.map((f, i) => (
                            <li key={i}>{f}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </motion.div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteSession)}
        title="Delete viva session?"
        description={
          pendingDeleteSession
            ? `Remove "${pendingDeleteSession.title}" and its practice questions?`
            : ''
        }
        confirmLabel="Delete"
        loading={deleteMutation.isPending}
        onCancel={() => setPendingDeleteSession(null)}
        onConfirm={() => {
          if (pendingDeleteSession) deleteMutation.mutate(pendingDeleteSession.id);
        }}
      />
    </div>
  );
}
