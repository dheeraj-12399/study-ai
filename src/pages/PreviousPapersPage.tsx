import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  ClipboardCheck,
  FileArchive,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';

interface PaperRecord {
  id: number;
  subjectId: number | null;
  title: string;
  fileName: string;
  fileType: string;
  examYear: string;
  examSession: string;
  institutionName: string;
  totalMarks: number | null;
  durationMinutes: number | null;
  patternSummary: string;
  status: string;
  createdAt: string;
}

interface ExtractedQuestion {
  id: number;
  paperId: number;
  subjectId: number | null;
  unitId: number | null;
  topicId: number | null;
  sectionName: string;
  questionNumber: string;
  questionText: string;
  marks: number;
  questionType: string;
  difficulty: 'easy' | 'medium' | 'hard';
  originLabel: 'extracted' | 'ai_inferred' | 'verified';
  confidenceNote: string;
  isVerified: boolean;
}

interface PapersResponse {
  papers: PaperRecord[];
  questions: ExtractedQuestion[];
  subjects: Array<{ id: number; name: string; code: string }>;
  units: Array<{ id: number; subjectId: number; unitNumber: string; title: string }>;
  topics: Array<{ id: number; subjectId: number; unitId: number; title: string }>;
}

interface IntelligenceResponse {
  paperCount: number;
  questionCount: number;
  disclaimer: string;
  unitDistribution: Array<{ label: string; count: number; totalMarks: number }>;
  typeDistribution: Array<{ type: string; count: number }>;
  difficultyDistribution: Array<{ difficulty: string; count: number }>;
  topRepeatedQuestions: Array<{
    representativeText: string;
    count: number;
    years: string[];
    marksList: number[];
  }>;
  topicFrequencies: Array<{ topic: string; count: number }>;
}

export function PreviousPapersPage() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [file, setFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [subjectId, setSubjectId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [examYear, setExamYear] = useState('');
  const [uploading, setUploading] = useState(false);

  const [selectedPaperId, setSelectedPaperId] = useState<number | null>(null);
  const [filterSubjectId, setFilterSubjectId] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [savingQuestionId, setSavingQuestionId] = useState<number | null>(null);
  const [editedText, setEditedText] = useState<Record<number, string>>({});
  const [editedMarks, setEditedMarks] = useState<Record<number, number>>({});

  const { data, isLoading } = useQuery({
    queryKey: ['previous-papers'],
    queryFn: () => apiFetch<PapersResponse>('/api/previous-papers'),
  });

  const { data: intelData } = useQuery({
    queryKey: ['previous-papers-intel', filterSubjectId],
    queryFn: () =>
      apiFetch<IntelligenceResponse>(
        `/api/previous-papers/intelligence${filterSubjectId ? `?subjectId=${filterSubjectId}` : ''}`
      ),
  });

  const papers = data?.papers || [];
  const allQuestions = data?.questions || [];
  const subjects = data?.subjects || [];
  const units = data?.units || [];
  const topics = data?.topics || [];

  const activePaper = useMemo(
    () => papers.find((p) => p.id === selectedPaperId) || papers[0] || null,
    [papers, selectedPaperId]
  );

  const activeQuestions = useMemo(
    () => (activePaper ? allQuestions.filter((q) => q.paperId === activePaper.id) : []),
    [allQuestions, activePaper]
  );

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!file && !pastedText.trim()) || uploading) return;
    setUploading(true);
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      if (pastedText.trim()) fd.append('pastedText', pastedText.trim());
      if (subjectId) fd.append('subjectId', subjectId);
      if (title.trim()) fd.append('title', title.trim());
      if (examYear.trim()) fd.append('examYear', examYear.trim());

      const res = await apiFetch<{
        paper: PaperRecord;
        questions: ExtractedQuestion[];
      }>('/api/previous-papers/upload', {
        method: 'POST',
        body: fd,
      });

      setFile(null);
      setPastedText('');
      setTitle('');
      setExamYear('');
      setSelectedPaperId(res.paper.id);
      queryClient.invalidateQueries({ queryKey: ['previous-papers'] });
      queryClient.invalidateQueries({ queryKey: ['previous-papers-intel'] });
      queryClient.invalidateQueries({ queryKey: ['exam-patterns'] });
      showToast(`Extracted ${res.questions.length} questions for review`, { variant: 'success' });
    } catch (err) {
      showToast('Failed to extract previous paper', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleUpdateQuestion = async (
    q: ExtractedQuestion,
    patch: Partial<ExtractedQuestion>
  ) => {
    setSavingQuestionId(q.id);
    try {
      await apiFetch(`/api/previous-papers/questions/${q.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      queryClient.invalidateQueries({ queryKey: ['previous-papers'] });
      queryClient.invalidateQueries({ queryKey: ['previous-papers-intel'] });
      showToast('Question updated', { variant: 'success' });
    } catch {
      showToast('Could not save question edits', { variant: 'error' });
    } finally {
      setSavingQuestionId(null);
    }
  };

  const handleVerifyAll = async (paperId: number) => {
    try {
      await apiFetch(`/api/previous-papers/${paperId}/verify-all`, { method: 'POST' });
      queryClient.invalidateQueries({ queryKey: ['previous-papers'] });
      showToast('All extracted questions marked verified', { variant: 'success' });
    } catch {
      showToast('Failed to verify all questions', { variant: 'error' });
    }
  };

  const handleDeletePaper = async (paperId: number) => {
    try {
      await apiFetch(`/api/previous-papers/${paperId}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      if (selectedPaperId === paperId) setSelectedPaperId(null);
      queryClient.invalidateQueries({ queryKey: ['previous-papers'] });
      queryClient.invalidateQueries({ queryKey: ['previous-papers-intel'] });
      showToast('Previous paper deleted', { variant: 'success' });
    } catch {
      showToast('Unable to delete previous paper', { variant: 'error' });
    }
  };

  const originLabelText = (origin: ExtractedQuestion['originLabel']) => {
    if (origin === 'verified') return 'Verified';
    if (origin === 'ai_inferred') return 'AI-inferred';
    return 'Extracted';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Previous Papers Intelligence
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Upload past question papers (PDF, DOCX, image, TXT, or pasted text), review extracted items, detect exam patterns, and analyze unit weightage.
          </p>
        </div>
        <Link
          to="/exams"
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 whitespace-nowrap shrink-0"
        >
          <ClipboardCheck className="h-4 w-4" />
          <span>Open Mock Exam Simulator</span>
        </Link>
      </div>

      {/* Upload + Intelligence Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Upload Form */}
        <form onSubmit={handleUpload} className="lg:col-span-5 holo-surface p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Upload Past Question Paper
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Subject (Recommended)
              </label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="">General / Unassigned</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Exam Year (Optional)
              </label>
              <input
                type="text"
                value={examYear}
                onChange={(e) => setExamYear(e.target.value)}
                placeholder="e.g. 2024 or Dec 2023"
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Paper Title (Optional)
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Mid-Semester Internal Paper 1"
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Select Document (PDF, DOCX, Image, TXT)
            </label>
            <input
              type="file"
              accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-xl file:border-0 file:bg-cyan-600/15 file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-cyan-700 dark:file:text-cyan-300"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Or Paste Paper Questions
            </label>
            <textarea
              rows={4}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              placeholder="Paste Part A, Part B, marks distribution, and exam questions here..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <button
            type="submit"
            disabled={uploading || (!file && !pastedText.trim())}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            <span>{uploading ? 'Extracting & Detecting Pattern...' : 'Extract Question Paper'}</span>
          </button>
        </form>

        {/* Intelligence Analytics */}
        <div className="lg:col-span-7 holo-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Exam Pattern & Weightage Trends
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {intelData?.disclaimer || 'Upload past papers to uncover unit weightage and repeated questions.'}
              </p>
            </div>
            <select
              value={filterSubjectId}
              onChange={(e) => setFilterSubjectId(e.target.value)}
              aria-label="Filter analytics by subject"
              className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="">All Subjects</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {!intelData || intelData.questionCount === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No extracted paper questions yet. Upload your first past paper to view unit marks distribution and recurring question clusters.
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-3 gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Uploaded Papers</p>
                  <p className="text-xl font-bold font-display text-slate-900 dark:text-white tabular-nums">
                    {intelData.paperCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Questions Parsed</p>
                  <p className="text-xl font-bold font-display text-slate-900 dark:text-white tabular-nums">
                    {intelData.questionCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Repeated Clusters</p>
                  <p className="text-xl font-bold font-display text-cyan-600 dark:text-cyan-400 tabular-nums">
                    {intelData.topRepeatedQuestions.length}
                  </p>
                </div>
              </div>

              {intelData.unitDistribution.length > 0 && (() => {
                const topUnits = intelData.unitDistribution.slice(0, 8);
                const maxMarks = Math.max(10, ...topUnits.map((u) => u.totalMarks));
                return (
                  <div>
                    <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-3">
                      Marks Weightage by Unit
                    </h3>
                    <div className="space-y-2.5">
                      {topUnits.map((u) => {
                        const pct = Math.max(4, Math.round((u.totalMarks / maxMarks) * 100));
                        return (
                          <div key={u.label} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                                {u.label}
                              </span>
                              <span className="font-mono text-cyan-700 dark:text-cyan-300 tabular-nums shrink-0">
                                {u.totalMarks} marks ({u.count} Qs)
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${pct}%` }}
                                transition={{ duration: 0.45, ease: 'easeOut' }}
                                className="h-full rounded-full bg-cyan-500"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {intelData.topRepeatedQuestions.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Repeated Question Themes Across Uploaded Papers
                  </h3>
                  <div className="space-y-2">
                    {intelData.topRepeatedQuestions.slice(0, 5).map((item, idx) => (
                      <div key={idx} className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
                        <p className="font-medium text-slate-900 dark:text-white">
                          {item.representativeText}
                        </p>
                        <p className="mt-1 text-slate-500 dark:text-slate-400 tabular-nums">
                          Appeared {item.count} times · Papers: {item.years.join(', ')} · Marks: {item.marksList.join('/')}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Papers List & Editable Review UI */}
      {isLoading ? (
        <div className="flex h-32 items-center justify-center text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin mr-2 text-cyan-500" />
          Loading uploaded papers...
        </div>
      ) : papers.length === 0 ? (
        <div className="holo-surface p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          <FileArchive className="h-8 w-8 text-slate-400 mx-auto mb-2" />
          No previous question papers uploaded yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Paper Selector */}
          <div className="lg:col-span-4 space-y-2">
            {papers.map((p) => {
              const active = activePaper?.id === p.id;
              return (
                <div
                  key={p.id}
                  className={`holo-surface p-4 space-y-2 cursor-pointer transition-colors ${
                    active ? 'border-cyan-500 dark:border-cyan-400' : ''
                  }`}
                  onClick={() => setSelectedPaperId(p.id)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {p.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {[p.examYear || 'Year N/A', p.totalMarks ? `${p.totalMarks} marks` : null, p.status === 'verified' ? 'Verified' : 'Pending Review']
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    {confirmDeleteId === p.id ? (
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => handleDeletePaper(p.id)}
                          className="rounded-lg bg-red-600 px-2 py-1 text-xs font-semibold text-white"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-slate-200 px-2 py-1 text-xs dark:border-slate-700"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(p.id);
                        }}
                        aria-label="Delete paper"
                        className="text-slate-400 hover:text-red-500 p-1"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Extraction Review Table */}
          {activePaper && (
            <div className="lg:col-span-8 holo-surface p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {activePaper.title} — Extraction Review ({activeQuestions.length})
                  </h3>
                  {activePaper.patternSummary && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {activePaper.patternSummary}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleVerifyAll(activePaper.id)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Verify All Items</span>
                </button>
              </div>

              <div className="space-y-3">
                {activeQuestions.map((q) => {
                  const subjUnits = q.subjectId
                    ? units.filter((u) => u.subjectId === q.subjectId)
                    : units;
                  const subjTopics = q.unitId
                    ? topics.filter((t) => t.unitId === q.unitId)
                    : q.subjectId
                      ? topics.filter((t) => t.subjectId === q.subjectId)
                      : topics;
                  const currentText = editedText[q.id] ?? q.questionText;
                  const currentMarks = editedMarks[q.id] ?? q.marks;

                  return (
                    <div
                      key={q.id}
                      className="rounded-xl border border-slate-200 p-4 space-y-3 dark:border-slate-800"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          {q.sectionName} · {q.questionNumber} · Origin: {originLabelText(q.originLabel)}
                        </span>
                        <span className="font-mono tabular-nums">
                          {q.isVerified ? 'Verified' : 'Needs Check'}
                        </span>
                      </div>

                      <textarea
                        rows={2}
                        value={currentText}
                        onChange={(e) =>
                          setEditedText((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={currentMarks}
                          onChange={(e) =>
                            setEditedMarks((prev) => ({ ...prev, [q.id]: Number(e.target.value) || 1 }))
                          }
                          aria-label="Question marks"
                          className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />

                        <select
                          value={q.unitId ?? ''}
                          onChange={(e) =>
                            handleUpdateQuestion(q, {
                              unitId: e.target.value ? Number(e.target.value) : null,
                              topicId: null,
                            })
                          }
                          className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="">Map to Unit...</option>
                          {subjUnits.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.unitNumber}: {u.title}
                            </option>
                          ))}
                        </select>

                        <select
                          value={q.topicId ?? ''}
                          onChange={(e) =>
                            handleUpdateQuestion(q, {
                              topicId: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="">Map to Topic...</option>
                          {subjTopics.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.title}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          disabled={savingQuestionId === q.id}
                          onClick={() =>
                            handleUpdateQuestion(q, {
                              questionText: currentText,
                              marks: currentMarks,
                              isVerified: true,
                            })
                          }
                          className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-cyan-600 px-3 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Save & Verify</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
