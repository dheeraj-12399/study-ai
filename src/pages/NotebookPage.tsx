import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  Download,
  Loader2,
  NotebookPen,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { RichAcademicContent } from '../components/RichAcademicContent';

interface NotebookEntry {
  id: number;
  subjectId: number | null;
  unitId: number | null;
  topicId: number | null;
  title: string;
  content: string;
  entryType: 'note' | 'formula' | 'mnemonic' | 'summary' | 'exam_tip' | 'revision_sheet';
  tags: string[];
  isBookmarked: boolean;
  needsRevision: boolean;
  updatedAt: string;
}

interface SubjectRow {
  id: number;
  name: string;
  code: string;
}

const ENTRY_TYPES: Array<{ value: NotebookEntry['entryType']; label: string }> = [
  { value: 'note', label: 'Study Note' },
  { value: 'formula', label: 'Formula Sheet' },
  { value: 'mnemonic', label: 'Mnemonic' },
  { value: 'summary', label: 'Summary' },
  { value: 'exam_tip', label: 'Exam Tip' },
  { value: 'revision_sheet', label: 'Revision Sheet' },
];

export function NotebookPage() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [filterSubject, setFilterSubject] = useState('');
  const [filterType, setFilterType] = useState('');
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [onlyRevision, setOnlyRevision] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [previewMode, setPreviewMode] = useState<'edit' | 'preview'>('edit');

  // Editor state
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [entryType, setEntryType] = useState<NotebookEntry['entryType']>('note');
  const [subjectId, setSubjectId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { data: nbData, isLoading } = useQuery({
    queryKey: ['notebook'],
    queryFn: () => apiFetch<{ entries: NotebookEntry[] }>('/api/notebook'),
  });

  const { data: subData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: SubjectRow[] }>('/api/subjects'),
  });

  const entries = nbData?.entries || [];
  const subjects = subData?.subjects || [];
  const subMap = useMemo(() => new Map(subjects.map((s) => [s.id, s.name])), [subjects]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return entries.filter((e) => {
      if (filterSubject && String(e.subjectId || '') !== filterSubject) return false;
      if (filterType && e.entryType !== filterType) return false;
      if (onlyBookmarked && !e.isBookmarked) return false;
      if (onlyRevision && !e.needsRevision) return false;
      if (q && !e.title.toLowerCase().includes(q) && !e.content.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [entries, filterSubject, filterType, onlyBookmarked, onlyRevision, searchTerm]);

  const activeEntry = useMemo(
    () => (creating ? null : filtered.find((e) => e.id === selectedId) || null),
    [creating, filtered, selectedId]
  );

  const openEntry = (entry: NotebookEntry) => {
    setCreating(false);
    setSelectedId(entry.id);
    setTitle(entry.title);
    setContent(entry.content);
    setEntryType(entry.entryType);
    setSubjectId(entry.subjectId ? String(entry.subjectId) : '');
    setConfirmDelete(false);
  };

  const startNew = () => {
    setCreating(true);
    setSelectedId(null);
    setTitle('');
    setContent('');
    setEntryType('note');
    setSubjectId(filterSubject || '');
    setPreviewMode('edit');
    setConfirmDelete(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      if (creating || !activeEntry) {
        const res = await apiFetch<{ entry: NotebookEntry }>('/api/notebook', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            content,
            entryType,
            subjectId: subjectId ? Number(subjectId) : null,
          }),
        });
        setCreating(false);
        setSelectedId(res.entry.id);
        showToast('Notebook entry created', { variant: 'success' });
      } else {
        await apiFetch(`/api/notebook/${activeEntry.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: title.trim(),
            content,
            entryType,
          }),
        });
        showToast('Notebook entry saved', { variant: 'success' });
      }
      queryClient.invalidateQueries({ queryKey: ['notebook'] });
    } catch {
      showToast('Could not save notebook entry', { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleFlag = async (
    entry: NotebookEntry,
    field: 'isBookmarked' | 'needsRevision'
  ) => {
    try {
      await apiFetch(`/api/notebook/${entry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: !entry[field] }),
      });
      queryClient.invalidateQueries({ queryKey: ['notebook'] });
    } catch {
      showToast('Failed to update entry flag', { variant: 'error' });
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/notebook/${id}`, { method: 'DELETE' });
      setSelectedId(null);
      setCreating(false);
      setConfirmDelete(false);
      queryClient.invalidateQueries({ queryKey: ['notebook'] });
      showToast('Notebook entry deleted', { variant: 'success' });
    } catch {
      showToast('Unable to delete entry', { variant: 'error' });
    }
  };

  const handleDownloadMd = (entry: NotebookEntry) => {
    const blob = new Blob([`# ${entry.title}\n\n${entry.content}`], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${entry.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Personal Academic Notebook
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Organize formulas, mnemonics, custom summaries, and insights saved from your AI Tutor sessions.
          </p>
        </div>
        <button
          type="button"
          onClick={startNew}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>New Entry</span>
        </button>
      </div>

      {/* Filters */}
      <div className="holo-surface p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search personal notes..."
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </div>
        <select
          value={filterSubject}
          onChange={(e) => setFilterSubject(e.target.value)}
          className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        >
          <option value="">All Subjects</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        >
          <option value="">All Types</option>
          {ENTRY_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setOnlyBookmarked((v) => !v)}
          className={`min-h-[40px] rounded-xl px-3 text-xs font-semibold border transition-colors ${
            onlyBookmarked
              ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
              : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
          }`}
        >
          Bookmarked
        </button>
        <button
          type="button"
          onClick={() => setOnlyRevision((v) => !v)}
          className={`min-h-[40px] rounded-xl px-3 text-xs font-semibold border transition-colors ${
            onlyRevision
              ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
              : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
          }`}
        >
          Needs Revision
        </button>
      </div>

      {/* Main Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 space-y-2.5">
          {isLoading ? (
            <div className="flex h-32 items-center justify-center text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin mr-2 text-cyan-500" />
              Loading notebook...
            </div>
          ) : filtered.length === 0 ? (
            <div className="holo-surface p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              <NotebookPen className="h-7 w-7 mx-auto mb-2 text-slate-400" />
              No notebook entries match this view. Click "New Entry" to write one.
            </div>
          ) : (
            filtered.map((entry) => (
              <div
                key={entry.id}
                onClick={() => openEntry(entry)}
                className={`holo-surface-interactive p-4 cursor-pointer space-y-1.5 ${
                  activeEntry?.id === entry.id ? 'border-cyan-500 dark:border-cyan-400' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {entry.title}
                  </p>
                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => handleToggleFlag(entry, 'isBookmarked')}
                      aria-label="Toggle bookmark"
                      className={`p-1 rounded ${
                        entry.isBookmarked ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-400'
                      }`}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleFlag(entry, 'needsRevision')}
                      aria-label="Toggle revision flag"
                      className={`p-1 rounded ${
                        entry.needsRevision ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
                      }`}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {ENTRY_TYPES.find((t) => t.value === entry.entryType)?.label || entry.entryType}
                  {entry.subjectId && subMap.get(entry.subjectId)
                    ? ` · ${subMap.get(entry.subjectId)}`
                    : ''}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                  {entry.content || 'Empty note'}
                </p>
              </div>
            ))
          )}
        </div>

        <div className="lg:col-span-8 holo-surface p-5">
          {!creating && !activeEntry ? (
            <div className="py-16 text-center space-y-3">
              <NotebookPen className="h-8 w-8 text-cyan-600 dark:text-cyan-400 mx-auto" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Select an existing note or create a new formula, mnemonic, or summary.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('edit')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      previewMode === 'edit'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Write Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('preview')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      previewMode === 'preview'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Formatted Preview
                  </button>
                </div>

                {activeEntry && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadMd(activeEntry)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download .md</span>
                    </button>
                    {confirmDelete ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDelete(activeEntry.id)}
                          className="min-h-[36px] rounded-xl bg-red-600 px-3 text-xs font-semibold text-white"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="min-h-[36px] rounded-xl border border-slate-200 px-3 text-xs dark:border-slate-700"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        aria-label="Delete notebook entry"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:text-red-500 dark:border-slate-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Entry title..."
                  className="sm:col-span-2 min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <select
                  value={entryType}
                  onChange={(e) => setEntryType(e.target.value as NotebookEntry['entryType'])}
                  className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {ENTRY_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              {creating && (
                <select
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="">General Note (No specific subject)</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}

              {previewMode === 'edit' ? (
                <textarea
                  rows={14}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Write using Markdown headings, bullet lists, code blocks, or tables..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3.5 font-mono text-xs leading-relaxed text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              ) : (
                <div className="min-h-[280px] rounded-xl border border-slate-200 bg-slate-50/50 p-5 dark:border-slate-800 dark:bg-slate-900/50">
                  {content.trim() ? (
                    <RichAcademicContent content={content} />
                  ) : (
                    <p className="text-xs text-slate-400">Nothing to preview yet.</p>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={saving || !title.trim()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                <span>{creating ? 'Create Entry' : 'Save Changes'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
