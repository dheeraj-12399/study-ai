import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, ArrowRight, BookOpen, Pencil, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface SubjectSummary {
  id: number;
  name: string;
  code: string;
  examDate: string | null;
  examName: string;
  difficulty: string;
  totalUnits: number;
  completedUnits: number;
  totalTopics: number;
  completedTopics: number;
  preparationPercentage: number;
}

export function SubjectsPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [examDate, setExamDate] = useState('');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');

  const [editing, setEditing] = useState<SubjectSummary | null>(null);
  const [editName, setEditName] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editExamDate, setEditExamDate] = useState('');
  const [editExamName, setEditExamName] = useState('');
  const [editDifficulty, setEditDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [pendingDelete, setPendingDelete] = useState<SubjectSummary | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: SubjectSummary[] }>('/api/subjects'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/subjects', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          code: code.trim(),
          examDate: examDate || null,
          difficulty,
        }),
      }),
    onMutate: () => setActionError(null),
    onSuccess: () => {
      setName('');
      setCode('');
      setExamDate('');
      setShowAdd(false);
      queryClient.invalidateQueries({ queryKey: ['subjects'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      showToast('Subject added', { variant: 'success' });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Failed to create subject.');
    },
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error('No subject selected');
      return apiFetch(`/api/subjects/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          code: editCode.trim(),
          examDate: editExamDate || null,
          examName: editExamName.trim() || 'Internal Examination',
          difficulty: editDifficulty,
        }),
      });
    },
    onMutate: () => setActionError(null),
    onSuccess: () => {
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: ['subjects'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      showToast('Subject details updated', { variant: 'success' });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Failed to update subject.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/subjects/${id}`, { method: 'DELETE' }),
    onMutate: () => setActionError(null),
    onSuccess: () => {
      setPendingDelete(null);
      queryClient.invalidateQueries({ queryKey: ['subjects'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      showToast('Subject deleted', { variant: 'success' });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Failed to delete subject.');
    },
  });

  const openEdit = (subj: SubjectSummary) => {
    setActionError(null);
    setEditing(subj);
    setEditName(subj.name);
    setEditCode(subj.code || '');
    setEditExamDate(subj.examDate || '');
    setEditExamName(subj.examName || 'Internal Examination');
    setEditDifficulty(
      subj.difficulty === 'easy' || subj.difficulty === 'hard' ? subj.difficulty : 'medium'
    );
  };

  const subjects = data?.subjects || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            My Subjects
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Access units, structured AI study notes, important questions, and topic mastery trackers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0E1525] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Subject</span>
          </button>
          <Link
            to="/syllabus-upload"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload Syllabus</span>
          </Link>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {actionError}
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="p-1 hover:opacity-75"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <AnimatePresence>
        {showAdd && (
          <motion.form
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) createMutation.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0E1525]"
          >
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Subject Name"
              className="sm:col-span-2 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Code (e.g. ECO-204)"
              className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
            <input
              type="date"
              value={examDate}
              onChange={(e) => setExamDate(e.target.value)}
              className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
            <div className="flex gap-2">
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as 'easy' | 'medium' | 'hard')}
                className="flex-1 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="min-h-[40px] rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
              >
                {createMutation.isPending ? 'Saving...' : 'Save'}
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-44 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525] animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-6 dark:border-red-900/60 dark:bg-red-950/30 flex items-center justify-between gap-4">
          <p className="text-sm text-red-700 dark:text-red-300">
            {error instanceof Error ? error.message : 'Unable to load subjects.'}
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
      ) : subjects.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-[#0E1525]">
          <BookOpen className="mx-auto h-10 w-10 text-violet-600 dark:text-violet-400" />
          <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
            No subjects added yet
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Upload a syllabus document to auto-extract units and topics, or manually add your first subject above.
          </p>
          <Link
            to="/syllabus-upload"
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-500"
          >
            <Upload className="h-4 w-4" />
            <span>Upload Syllabus</span>
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {subjects.map((subj, idx) => (
            <motion.div
              key={subj.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: Math.min(idx * 0.03, 0.15) }}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 transition-colors hover:border-violet-400/70 dark:border-slate-800/80 dark:bg-[#0E1525] dark:hover:border-violet-500/40"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {subj.code || 'Curriculum Subject'} · {subj.difficulty}
                    </p>
                    <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white truncate">
                      {subj.name}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(subj)}
                      aria-label={`Edit ${subj.name}`}
                      className="text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 p-1 rounded"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete(subj)}
                      aria-label={`Delete ${subj.name}`}
                      className="text-slate-400 hover:text-red-500 p-1 rounded"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 space-y-1.5 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  <div className="flex justify-between">
                    <span>Units Completed</span>
                    <span className="font-medium text-slate-900 dark:text-white">
                      {subj.completedUnits}/{subj.totalUnits}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Topics Mastered</span>
                    <span className="font-medium text-slate-900 dark:text-white">
                      {subj.completedTopics}/{subj.totalTopics}
                    </span>
                  </div>
                  {subj.examDate && (
                    <div className="flex justify-between">
                      <span>Exam Date</span>
                      <span className="font-medium text-violet-600 dark:text-violet-400">
                        {subj.examDate}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-4">
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-500 dark:text-slate-400">Preparation</span>
                    <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {subj.preparationPercentage}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-violet-600 transition-all duration-300"
                      style={{ width: `${subj.preparationPercentage}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
                <Link
                  to={`/subjects/${subj.id}`}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:text-violet-500 dark:text-violet-400"
                >
                  <span>Open Workspace</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  to={`/tutor?subjectId=${subj.id}`}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                >
                  Ask Doubt
                </Link>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Edit Subject Modal */}
      <AnimatePresence>
        {editing && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-subject-title"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
              onClick={() => setEditing(null)}
            />
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={(e) => {
                e.preventDefault();
                if (editName.trim()) updateMutation.mutate();
              }}
              className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0E1525] space-y-4 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h2 id="edit-subject-title" className="text-base font-bold text-slate-900 dark:text-white">
                  Edit Subject Details
                </h2>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  aria-label="Close edit modal"
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Subject Name
                  </label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Subject Code
                    </label>
                    <input
                      type="text"
                      value={editCode}
                      onChange={(e) => setEditCode(e.target.value)}
                      placeholder="e.g. CS-301"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Difficulty
                    </label>
                    <select
                      value={editDifficulty}
                      onChange={(e) =>
                        setEditDifficulty(e.target.value as 'easy' | 'medium' | 'hard')
                      }
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                    >
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Exam Name
                    </label>
                    <input
                      type="text"
                      value={editExamName}
                      onChange={(e) => setEditExamName(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Exam Date
                    </label>
                    <input
                      type="date"
                      value={editExamDate}
                      onChange={(e) => setEditExamDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="min-h-[38px] rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updateMutation.isPending}
                  className="min-h-[38px] rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete subject?"
        description={
          pendingDelete
            ? `Delete "${pendingDelete.name}" along with its syllabus units, topics, study notes, and linked mock exams?`
            : ''
        }
        confirmLabel="Delete Subject"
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
