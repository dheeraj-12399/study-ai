import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookMarked,
  Bookmark,
  Download,
  Eye,
  FileDown,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RichAcademicContent } from '../components/RichAcademicContent';

interface NoteItem {
  id: number;
  subjectId: number;
  subjectName: string;
  topicTitle: string;
  simpleExplanation: string;
  detailedExplanation?: string;
  revisionSummary: string;
  answer2Marks: string;
  answer5Marks: string;
  answer10Marks: string;
  formulas?: string[];
  definitions?: { term: string; definition: string }[];
  keyConcepts?: string[];
  isSaved: boolean;
  updatedAt: string;
}

export function NotesLibraryPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [savedOnly, setSavedOnly] = useState(false);
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [previewNote, setPreviewNote] = useState<NoteItem | null>(null);
  const [previewTab, setPreviewTab] = useState<
    'simple' | 'detailed' | '2m' | '5m' | '10m' | 'revision'
  >('simple');
  const [editingNote, setEditingNote] = useState<{
    id: number;
    simpleExplanation: string;
    detailedExplanation: string;
    revisionSummary: string;
    answer2Marks: string;
    answer5Marks: string;
    answer10Marks: string;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingDeleteNote, setPendingDeleteNote] = useState<{
    id: number;
    title: string;
  } | null>(null);

  useEffect(() => {
    if (!previewNote) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewNote(null);
        setEditingNote(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewNote]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['notes'],
    queryFn: () => apiFetch<{ notes: NoteItem[] }>('/api/notes'),
  });

  const toggleSaveMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/materials/${id}/toggle-save`, { method: 'POST' }),
    onMutate: () => setActionError(null),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes'] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Failed to update bookmark.');
    },
  });

  const saveEditMutation = useMutation({
    mutationFn: (payload: NonNullable<typeof editingNote>) =>
      apiFetch(`/api/materials/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          simpleExplanation: payload.simpleExplanation,
          detailedExplanation: payload.detailedExplanation,
          revisionSummary: payload.revisionSummary,
          answer2Marks: payload.answer2Marks,
          answer5Marks: payload.answer5Marks,
          answer10Marks: payload.answer10Marks,
        }),
      }),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['notes'] });
      if (previewNote && previewNote.id === vars.id) {
        setPreviewNote({
          ...previewNote,
          simpleExplanation: vars.simpleExplanation,
          detailedExplanation: vars.detailedExplanation,
          revisionSummary: vars.revisionSummary,
          answer2Marks: vars.answer2Marks,
          answer5Marks: vars.answer5Marks,
          answer10Marks: vars.answer10Marks,
        });
      }
      setEditingNote(null);
      showToast('Study note updated', { variant: 'success' });
    },
    onError: (err) => {
      showToast('Failed to save note edits', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/materials/${id}`, { method: 'DELETE' }),
    onMutate: () => setActionError(null),
    onSuccess: (_data, deletedId) => {
      if (previewNote?.id === deletedId) {
        setPreviewNote(null);
        setEditingNote(null);
      }
      setPendingDeleteNote(null);
      queryClient.invalidateQueries({ queryKey: ['notes'] });
      showToast('Study note deleted', { variant: 'success' });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Failed to delete study note.');
    },
  });

  const subjectOptions = useMemo(() => {
    const names = new Set<string>();
    for (const n of data?.notes || []) {
      if (n.subjectName) names.add(n.subjectName);
    }
    return Array.from(names).sort();
  }, [data]);

  const notes = (data?.notes || []).filter((n) => {
    if (savedOnly && !n.isSaved) return false;
    if (subjectFilter !== 'all' && n.subjectName !== subjectFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        n.topicTitle.toLowerCase().includes(q) ||
        n.subjectName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const downloadNote = (note: NoteItem) => {
    const content = `# ${note.subjectName} — ${note.topicTitle}\n\n## Simple Explanation\n${note.simpleExplanation}\n\n## Detailed Explanation\n${note.detailedExplanation || ''}\n\n## 2-Mark Answer\n${note.answer2Marks}\n\n## 5-Mark Answer\n${note.answer5Marks}\n\n## 10-Mark Answer\n${note.answer10Marks}\n\n## Revision Summary\n${note.revisionSummary}`;
    const blob = new Blob([content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${note.topicTitle.replace(/\s+/g, '_').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded note as Markdown', { variant: 'success' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Notes Library
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Browse, preview, edit, bookmark, and export all AI-generated study notes and exam answers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes..."
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#0E1525] dark:text-white"
            />
          </div>
          {subjectOptions.length > 0 && (
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              aria-label="Filter by subject"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#0E1525] dark:text-white"
            >
              <option value="all">All Subjects</option>
              {subjectOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
            <input
              type="checkbox"
              checked={savedOnly}
              onChange={(e) => setSavedOnly(e.target.checked)}
            />
            <span>Bookmarked</span>
          </label>
          <Link
            to="/exports"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0E1525] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FileDown className="h-3.5 w-3.5" />
            <span>Export Packs</span>
          </Link>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {actionError}
        </div>
      )}

      {isLoading ? (
        <div className="h-48 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525] animate-pulse" />
      ) : error ? (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-6 dark:border-red-900/60 dark:bg-red-950/30 flex items-center justify-between gap-4">
          <p className="text-sm text-red-700 dark:text-red-300">
            {error instanceof Error ? error.message : 'Unable to load study notes.'}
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
      ) : notes.length === 0 ? (
        <div className="holo-surface rounded-2xl p-10 text-center">
          <BookMarked className="mx-auto h-9 w-9 text-cyan-600 dark:text-cyan-400" />
          <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            No generated notes match your filter
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Open any subject workspace and generate study notes for a topic to build your library.
          </p>
          <Link
            to="/subjects"
            className="mt-4 inline-flex rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
          >
            Go to My Subjects
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {notes.map((n) => (
            <div
              key={n.id}
              className="holo-surface rounded-2xl p-5 flex flex-col justify-between space-y-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {n.subjectName} {n.isSaved ? '· Bookmarked' : ''}
                    </p>
                    <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                      {n.topicTitle}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleSaveMutation.mutate(n.id)}
                      aria-label={n.isSaved ? 'Remove bookmark' : 'Bookmark note'}
                      className={`p-1.5 rounded-lg border ${
                        n.isSaved
                          ? 'border-violet-500 text-violet-600 dark:text-violet-400'
                          : 'border-slate-200 text-slate-400 dark:border-slate-700'
                      }`}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={deleteNoteMutation.isPending}
                      onClick={() => setPendingDeleteNote({ id: n.id, title: n.topicTitle })}
                      aria-label={`Delete ${n.topicTitle}`}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-500 dark:border-slate-700 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 line-clamp-3">
                  {n.simpleExplanation}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewNote(n);
                      setEditingNote(null);
                      setPreviewTab('simple');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Read &amp; Edit</span>
                  </button>
                  <Link
                    to={`/subjects/${n.subjectId}`}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                  >
                    Workspace
                  </Link>
                </div>
                <button
                  type="button"
                  onClick={() => downloadNote(n)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download .md</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Full Note Preview & Edit Modal */}
      <AnimatePresence>
        {previewNote && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="note-preview-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18 }}
              className="holo-surface w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden"
            >
              <div className="flex items-start justify-between gap-4 p-5 border-b border-slate-200 dark:border-slate-800">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-cyan-600 dark:text-cyan-400">
                    {previewNote.subjectName}
                  </p>
                  <h2
                    id="note-preview-title"
                    className="text-lg font-bold text-slate-900 dark:text-white truncate"
                  >
                    {previewNote.topicTitle}
                  </h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {editingNote ? (
                    <button
                      type="button"
                      onClick={() => setEditingNote(null)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
                    >
                      Cancel Edit
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setEditingNote({
                          id: previewNote.id,
                          simpleExplanation: previewNote.simpleExplanation,
                          detailedExplanation:
                            previewNote.detailedExplanation || previewNote.simpleExplanation,
                          revisionSummary: previewNote.revisionSummary,
                          answer2Marks: previewNote.answer2Marks,
                          answer5Marks: previewNote.answer5Marks,
                          answer10Marks: previewNote.answer10Marks,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Edit Note</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewNote(null);
                      setEditingNote(null);
                    }}
                    aria-label="Close note preview"
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {!editingNote && (
                <div className="flex flex-wrap gap-1.5 px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B14]">
                  {(
                    [
                      ['simple', 'Simple'],
                      ['detailed', 'Detailed'],
                      ['2m', '2 Marks'],
                      ['5m', '5 Marks'],
                      ['10m', '10 Marks'],
                      ['revision', 'Revision & Formulas'],
                    ] as const
                  ).map(([tabKey, label]) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setPreviewTab(tabKey)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                        previewTab === tabKey
                          ? 'bg-violet-600 text-white'
                          : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300 space-y-4">
                {editingNote ? (
                  <div className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Simple Explanation
                      </label>
                      <textarea
                        rows={3}
                        value={editingNote.simpleExplanation}
                        onChange={(e) =>
                          setEditingNote({ ...editingNote, simpleExplanation: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Detailed Explanation
                      </label>
                      <textarea
                        rows={5}
                        value={editingNote.detailedExplanation}
                        onChange={(e) =>
                          setEditingNote({ ...editingNote, detailedExplanation: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        2-Mark Answer
                      </label>
                      <textarea
                        rows={2}
                        value={editingNote.answer2Marks}
                        onChange={(e) =>
                          setEditingNote({ ...editingNote, answer2Marks: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        5-Mark Answer
                      </label>
                      <textarea
                        rows={3}
                        value={editingNote.answer5Marks}
                        onChange={(e) =>
                          setEditingNote({ ...editingNote, answer5Marks: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        10-Mark Answer
                      </label>
                      <textarea
                        rows={4}
                        value={editingNote.answer10Marks}
                        onChange={(e) =>
                          setEditingNote({ ...editingNote, answer10Marks: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Revision Summary
                      </label>
                      <textarea
                        rows={2}
                        value={editingNote.revisionSummary}
                        onChange={(e) =>
                          setEditingNote({ ...editingNote, revisionSummary: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    {previewTab === 'simple' && (
                      <RichAcademicContent content={previewNote.simpleExplanation} />
                    )}
                    {previewTab === 'detailed' && (
                      <RichAcademicContent
                        content={previewNote.detailedExplanation || previewNote.simpleExplanation}
                      />
                    )}
                    {previewTab === '2m' && (
                      <RichAcademicContent content={previewNote.answer2Marks} />
                    )}
                    {previewTab === '5m' && (
                      <RichAcademicContent content={previewNote.answer5Marks} />
                    )}
                    {previewTab === '10m' && (
                      <RichAcademicContent content={previewNote.answer10Marks} />
                    )}
                    {previewTab === 'revision' && (
                      <div className="space-y-4">
                        <div>
                          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                            Revision Summary
                          </h3>
                          <RichAcademicContent content={previewNote.revisionSummary} />
                        </div>
                        {previewNote.formulas && previewNote.formulas.length > 0 && (
                          <div>
                            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                              Key Formulas / Syntax
                            </h3>
                            <ul className="list-disc pl-5 space-y-1 font-mono text-xs">
                              {previewNote.formulas.map((f, idx) => (
                                <li key={idx}>{f}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center justify-between px-5 py-3 border-t border-slate-200 dark:border-slate-800">
                <Link
                  to={`/subjects/${previewNote.subjectId}`}
                  className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline"
                >
                  Open in Subject Workspace
                </Link>
                {editingNote ? (
                  <button
                    type="button"
                    disabled={saveEditMutation.isPending}
                    onClick={() => saveEditMutation.mutate(editingNote)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{saveEditMutation.isPending ? 'Saving...' : 'Save Edits'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => downloadNote(previewNote)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download .md</span>
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={Boolean(pendingDeleteNote)}
        title="Delete study note?"
        description={
          pendingDeleteNote
            ? `Remove generated study notes for "${pendingDeleteNote.title}"?`
            : ''
        }
        confirmLabel="Delete"
        loading={deleteNoteMutation.isPending}
        onCancel={() => setPendingDeleteNote(null)}
        onConfirm={() => {
          if (pendingDeleteNote) deleteNoteMutation.mutate(pendingDeleteNote.id);
        }}
      />
    </div>
  );
}
