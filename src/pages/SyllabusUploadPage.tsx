import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { motion } from 'motion/react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { ParsedSyllabusStructure, ParsedSyllabusUnit } from '../db/schema';

interface SyllabusDoc {
  id: number;
  title: string;
  fileName: string;
  fileType: string;
  extractedText: string;
  parsedJson?: ParsedSyllabusStructure | null;
  status: string;
  createdAt: string;
}

type AnalysisStage = 'idle' | 'uploading' | 'analyzing' | 'validating' | 'success' | 'error';

const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.txt'];

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function normalizeSingleSubject(
  rawObj: Record<string, unknown>,
  fallbackTitle?: string
): ParsedSyllabusStructure | null {
  const rawUnits = Array.isArray(rawObj.units) ? rawObj.units : [];
  if (rawUnits.length === 0) return null;

  const subjectName =
    typeof rawObj.subjectName === 'string' && rawObj.subjectName.trim()
      ? rawObj.subjectName.trim()
      : fallbackTitle?.trim() || 'Extracted Subject';

  const units: ParsedSyllabusUnit[] = rawUnits
    .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
    .map((u, uIdx) => {
      const unitTitle =
        (typeof u.title === 'string' && u.title.trim()) ||
        (typeof u.unitTitle === 'string' && u.unitTitle.trim()) ||
        `Unit ${uIdx + 1}`;
      const rawUnitNum = u.unitNumber;
      const unitNumber =
        typeof rawUnitNum === 'number' && Number.isFinite(rawUnitNum)
          ? `Unit ${rawUnitNum}`
          : typeof rawUnitNum === 'string' && rawUnitNum.trim()
            ? rawUnitNum.trim()
            : `Unit ${uIdx + 1}`;

      let chapters: ParsedSyllabusUnit['chapters'] = [];
      if (Array.isArray(u.chapters) && u.chapters.length > 0) {
        chapters = u.chapters
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .map((c, cIdx) => {
            const chapterTitle =
              typeof c.chapterTitle === 'string' && c.chapterTitle.trim()
                ? c.chapterTitle.trim()
                : `Chapter ${cIdx + 1}`;
            const rawTopics = Array.isArray(c.topics) ? c.topics : [];
            const topics = rawTopics
              .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
              .map((t) => {
                const title =
                  (typeof t.title === 'string' && t.title.trim()) ||
                  (typeof t.topicName === 'string' && t.topicName.trim()) ||
                  '';
                if (!title) return null;
                return {
                  title,
                  subtopics: Array.isArray(t.subtopics)
                    ? t.subtopics.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                    : [],
                };
              })
              .filter((t): t is { title: string; subtopics: string[] } => t !== null);

            return { chapterTitle, topics };
          });
      } else if (Array.isArray(u.topics) && u.topics.length > 0) {
        const topics = u.topics
          .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
          .map((t) => {
            const title =
              (typeof t.topicName === 'string' && t.topicName.trim()) ||
              (typeof t.title === 'string' && t.title.trim()) ||
              '';
            if (!title) return null;
            return {
              title,
              subtopics: Array.isArray(t.subtopics)
                ? t.subtopics.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                : [],
            };
          })
          .filter((t): t is { title: string; subtopics: string[] } => t !== null);

        if (topics.length > 0) {
          chapters = [{ chapterTitle: 'Core Concepts', topics }];
        }
      }

      if (chapters.length === 0) {
        chapters = [{ chapterTitle: 'Core Concepts', topics: [{ title: unitTitle, subtopics: [] }] }];
      }

      return {
        unitNumber,
        title: unitTitle,
        description: typeof u.description === 'string' ? u.description : '',
        weightageMarks: typeof u.weightageMarks === 'number' ? u.weightageMarks : null,
        chapters,
      };
    });

  if (units.length === 0) return null;

  return {
    institution: typeof rawObj.institution === 'string' ? rawObj.institution : null,
    university: typeof rawObj.university === 'string' ? rawObj.university : null,
    program: typeof rawObj.program === 'string' ? rawObj.program : null,
    semester: typeof rawObj.semester === 'string' ? rawObj.semester : null,
    subjectName,
    subjectCode: typeof rawObj.subjectCode === 'string' ? rawObj.subjectCode : null,
    credits: typeof rawObj.credits === 'number' ? rawObj.credits : null,
    examPatternNotes:
      typeof rawObj.examPatternNotes === 'string' ? rawObj.examPatternNotes : null,
    units,
  };
}

function safeNormalizeParsedSyllabus(
  raw: unknown,
  fallbackTitle?: string
): { primary: ParsedSyllabusStructure; allSubjects: ParsedSyllabusStructure[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (Array.isArray(obj.subjects) && obj.subjects.length > 0) {
    const normalizedList = obj.subjects
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s) => normalizeSingleSubject(s, fallbackTitle))
      .filter((s): s is ParsedSyllabusStructure => s !== null);

    if (normalizedList.length > 0) {
      return {
        primary: structuredClone(normalizedList[0]),
        allSubjects: normalizedList.map((s) => structuredClone(s)),
      };
    }
  }

  const single = normalizeSingleSubject(obj, fallbackTitle);
  if (!single) return null;
  return {
    primary: structuredClone(single),
    allSubjects: [structuredClone(single)],
  };
}

function countTopics(parsed: ParsedSyllabusStructure): number {
  return parsed.units.reduce(
    (sum, u) => sum + u.chapters.reduce((cSum, ch) => cSum + ch.topics.length, 0),
    0
  );
}

export function SyllabusUploadPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [manualText, setManualText] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [stage, setStage] = useState<AnalysisStage>('idle');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [activeDoc, setActiveDoc] = useState<SyllabusDoc | null>(null);
  const [extractedSubjects, setExtractedSubjects] = useState<ParsedSyllabusStructure[]>([]);
  const [selectedSubjectIdx, setSelectedSubjectIdx] = useState(0);
  const [editable, setEditable] = useState<ParsedSyllabusStructure | null>(null);
  const [examDate, setExamDate] = useState('');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [pendingDeleteDoc, setPendingDeleteDoc] = useState<{ id: number; title: string } | null>(
    null
  );

  const { data: docsData, isLoading: loadingDocs, error: docsError, refetch: refetchDocs } = useQuery({
    queryKey: ['syllabus-docs'],
    queryFn: () => apiFetch<{ documents: SyllabusDoc[] }>('/api/syllabus'),
  });

  const deleteDocMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/syllabus/${id}`, { method: 'DELETE' }),
    onMutate: () => setError(null),
    onSuccess: () => {
      setPendingDeleteDoc(null);
      queryClient.invalidateQueries({ queryKey: ['syllabus-docs'] });
      showToast('Syllabus document deleted', { variant: 'success' });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Failed to delete syllabus document.';
      setError(msg);
      showToast(msg, { variant: 'error' });
    },
  });

  const handleFilePick = (file: File | null) => {
    setError(null);
    setSuccessMsg(null);
    if (!file) return;

    const ext = getFileExtension(file.name);
    if (ext === '.doc') {
      setError('Legacy .doc files are not supported. Please save as .docx or .pdf, or paste the syllabus text.');
      return;
    }
    if (ext && !ALLOWED_EXTENSIONS.includes(ext)) {
      setError('Unsupported file format. Please upload PDF, DOCX, PNG, JPG, WEBP, or TXT.');
      return;
    }
    if (file.size === 0) {
      setError('The selected file is empty (0 bytes). Please choose a valid syllabus file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('File size exceeds 10MB limit.');
      return;
    }
    setSelectedFile(file);
  };

  const handleAnalyze = async () => {
    if (!selectedFile && !manualText.trim()) {
      setError('Upload a PDF, DOCX, PNG/JPG file or paste your syllabus text.');
      setStage('error');
      return;
    }
    if (!selectedFile && manualText.trim().length < 10) {
      setError('Please enter at least 10 characters of syllabus content to analyze.');
      setStage('error');
      return;
    }

    setError(null);
    setSuccessMsg(null);
    setStage('uploading');

    let analyzeTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const formData = new FormData();
      if (selectedFile) formData.append('file', selectedFile);
      if (manualText.trim()) formData.append('manualText', manualText.trim());

      analyzeTimer = setTimeout(() => {
        setStage((prev) => (prev === 'uploading' ? 'analyzing' : prev));
      }, 450);

      const res = await apiFetch<{
        success?: boolean;
        message?: string;
        detail?: string;
        error?: string;
        data?: {
          subjects?: ParsedSyllabusStructure[];
          document?: SyllabusDoc;
        };
        document?: SyllabusDoc;
      }>('/api/syllabus/analyze', {
        method: 'POST',
        body: formData,
      });

      if (analyzeTimer) clearTimeout(analyzeTimer);
      setStage('validating');

      if (res?.success === false) {
        throw new Error(
          res.detail || res.error || res.message || 'Unable to process the uploaded document.'
        );
      }

      const returnedDoc = res?.data?.document ?? res?.document;
      if (!returnedDoc) {
        throw new Error(
          res?.detail ||
            res?.error ||
            'Server returned an incomplete response. Please try analyzing your syllabus again.'
        );
      }

      const rawParsedSource =
        returnedDoc.parsedJson ??
        (Array.isArray(res?.data?.subjects) && res.data.subjects.length > 0
          ? { subjects: res.data.subjects }
          : null);

      const normalized = safeNormalizeParsedSyllabus(
        rawParsedSource,
        returnedDoc.title || selectedFile?.name
      );

      if (!normalized) {
        throw new Error(
          'AI analysis did not return a valid syllabus structure with units and topics. Please verify your document is legible and try again.'
        );
      }

      setActiveDoc(returnedDoc);
      setExtractedSubjects(normalized.allSubjects);
      setSelectedSubjectIdx(0);
      setEditable(normalized.primary);
      setStage('success');
      setSuccessMsg(
        `Extracted ${normalized.primary.units.length} unit${normalized.primary.units.length === 1 ? '' : 's'} and ${countTopics(normalized.primary)} topic${countTopics(normalized.primary) === 1 ? '' : 's'} for "${normalized.primary.subjectName}".`
      );
      queryClient.invalidateQueries({ queryKey: ['syllabus-docs'] });
    } catch (err) {
      if (analyzeTimer) clearTimeout(analyzeTimer);
      setStage('error');
      const rawMessage = err instanceof Error ? err.message : 'Syllabus analysis failed.';
      if (rawMessage === 'Failed to fetch' || rawMessage.toLowerCase().includes('networkerror')) {
        setError('Network error while contacting the server. Please check your connection and try again.');
      } else {
        setError(rawMessage);
      }
    }
  };

  const handleReviewDocument = (doc: SyllabusDoc) => {
    setError(null);
    setSuccessMsg(null);
    const normalized = safeNormalizeParsedSyllabus(doc?.parsedJson, doc?.title);
    if (!normalized) {
      setStage('error');
      setError(
        `The saved analysis for "${doc?.title || 'this document'}" is incomplete or corrupted. Please re-upload or paste the syllabus text to analyze it again.`
      );
      return;
    }
    setActiveDoc(doc);
    setExtractedSubjects(normalized.allSubjects);
    setSelectedSubjectIdx(0);
    setEditable(normalized.primary);
    setStage('success');
  };

  const handleSubjectSwitch = (idx: number) => {
    const nextSubject = extractedSubjects[idx];
    if (!nextSubject) return;
    setSelectedSubjectIdx(idx);
    setEditable(structuredClone(nextSubject));
    setError(null);
    setSuccessMsg(
      `Loaded ${nextSubject.units.length} unit${nextSubject.units.length === 1 ? '' : 's'} and ${countTopics(nextSubject)} topics for "${nextSubject.subjectName}".`
    );
  };

  const handleConfirm = async () => {
    if (!activeDoc || !editable) return;
    if (!editable.subjectName.trim()) {
      setError('Please enter a subject name before confirming.');
      return;
    }
    if (!Array.isArray(editable.units) || editable.units.length === 0) {
      setError('Please include at least one unit before confirming.');
      return;
    }

    setConfirming(true);
    setError(null);
    try {
      const res = await apiFetch<{ subject?: { id: number } }>(
        `/api/syllabus/${activeDoc.id}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({
            subjectName: editable.subjectName.trim(),
            subjectCode: editable.subjectCode || null,
            credits: editable.credits ?? null,
            examDate: examDate || null,
            difficulty,
            units: editable.units,
          }),
        }
      );
      if (!res?.subject?.id) {
        throw new Error('Subject workspace was not returned after confirmation.');
      }
      queryClient.invalidateQueries({ queryKey: ['subjects'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['syllabus-docs'] });
      showToast('Subject workspace created from syllabus', { variant: 'success' });
      navigate(`/subjects/${res.subject.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm syllabus.');
    } finally {
      setConfirming(false);
    }
  };

  const addUnit = () => {
    if (!editable) return;
    setEditable({
      ...editable,
      units: [
        ...editable.units,
        {
          unitNumber: `Unit ${editable.units.length + 1}`,
          title: 'New Unit Title',
          description: '',
          weightageMarks: null,
          chapters: [
            {
              chapterTitle: 'Chapter 1',
              topics: [{ title: 'New Topic', subtopics: [] }],
            },
          ],
        },
      ],
    });
  };

  const removeUnit = (uIdx: number) => {
    if (!editable) return;
    setEditable({
      ...editable,
      units: editable.units.filter((_, idx) => idx !== uIdx),
    });
  };

  const isBusy = stage === 'uploading' || stage === 'analyzing' || stage === 'validating';

  const stageLabel =
    stage === 'uploading'
      ? 'Reading & Uploading Document...'
      : stage === 'analyzing'
        ? 'Analyzing Syllabus with AI...'
        : stage === 'validating'
          ? 'Validating Extracted Units & Topics...'
          : 'Analyze & Extract Syllabus';

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Smart Syllabus Upload & Analysis
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Upload PDF, DOCX, JPG/PNG, or paste syllabus text. Review and edit the extracted units and topics before confirming.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          {!editable && (selectedFile || manualText.trim()) && !isBusy && (
            <button
              type="button"
              onClick={handleAnalyze}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 px-2.5 py-1 text-xs font-semibold hover:bg-red-100 dark:border-red-800 dark:hover:bg-red-900/40 shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {!editable ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-5 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800/80 dark:bg-[#0E1525]">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handleFilePick(e.dataTransfer.files?.[0] || null);
              }}
              onClick={() => !isBusy && fileInputRef.current?.click()}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
                dragActive
                  ? 'border-violet-500 bg-violet-500/10'
                  : 'border-slate-300 hover:border-violet-500/60 dark:border-slate-700'
              } ${isBusy ? 'pointer-events-none opacity-60' : ''}`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.txt"
                className="hidden"
                onChange={(e) => {
                  handleFilePick(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
              <Upload className="mx-auto h-8 w-8 text-violet-600 dark:text-violet-400" />
              <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                {selectedFile
                  ? selectedFile.name
                  : 'Drop syllabus file here or click to browse'}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Supports PDF, DOCX, PNG, JPG, WEBP, TXT · Max 10 MB
              </p>
              {selectedFile && !isBusy && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedFile(null);
                  }}
                  className="mt-3 text-xs font-medium text-red-500 hover:underline"
                >
                  Remove file
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Or paste syllabus text directly
              </label>
              <textarea
                rows={7}
                value={manualText}
                disabled={isBusy}
                onChange={(e) => setManualText(e.target.value)}
                placeholder="Paste units, chapters, topics, course code, and marks distribution..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-violet-500 focus:outline-none disabled:opacity-60 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>

            <button
              type="button"
              onClick={handleAnalyze}
              disabled={isBusy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60 transition-colors"
            >
              {isBusy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{stageLabel}</span>
                </>
              ) : (
                <>
                  <FileText className="h-4 w-4" />
                  <span>{stageLabel}</span>
                </>
              )}
            </button>
          </div>

          {/* Uploaded Documents History */}
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800/80 dark:bg-[#0E1525]">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white pb-3 border-b border-slate-200 dark:border-slate-800">
              Uploaded Syllabus Documents
            </h2>
            {loadingDocs ? (
              <div className="mt-4 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading documents...</span>
              </div>
            ) : docsError ? (
              <div className="mt-4 flex items-center justify-between gap-2 text-xs text-red-600 dark:text-red-400">
                <span>Failed to load documents.</span>
                <button
                  type="button"
                  onClick={() => refetchDocs()}
                  className="font-semibold underline"
                >
                  Retry
                </button>
              </div>
            ) : !docsData?.documents?.length ? (
              <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
                No syllabus documents uploaded yet. Extracted syllabi appear here for review or re-confirmation.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                {docsData.documents.map((doc) => (
                  <div key={doc.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {doc.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {doc.fileName} · {doc.status === 'confirmed' ? 'Confirmed' : 'Pending Review'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleReviewDocument(doc)}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        Review
                      </button>
                      <button
                        type="button"
                        disabled={deleteDocMutation.isPending}
                        onClick={() => setPendingDeleteDoc({ id: doc.id, title: doc.title })}
                        aria-label={`Delete ${doc.title}`}
                        className="rounded-lg p-1.5 text-slate-400 hover:text-red-500 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Confirmation & Editing Screen */
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800/80 dark:bg-[#0E1525]"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs font-medium text-violet-600 dark:text-violet-400">
                Syllabus Review & Confirmation
              </p>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Verify extracted units and topics before saving
              </h2>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setEditable(null);
                  setActiveDoc(null);
                  setExtractedSubjects([]);
                  setSuccessMsg(null);
                  setError(null);
                  setStage('idle');
                }}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Back to Upload
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={confirming}
                className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-5 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
              >
                {confirming ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                <span>{confirming ? 'Saving...' : 'Confirm & Create Workspace'}</span>
              </button>
            </div>
          </div>

          {extractedSubjects.length > 1 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-[#070B14]">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                Multiple subjects detected ({extractedSubjects.length}). Select the subject to review & create:
              </p>
              <div className="flex flex-wrap gap-2">
                {extractedSubjects.map((subj, idx) => (
                  <button
                    key={`${subj.subjectName}-${idx}`}
                    type="button"
                    onClick={() => handleSubjectSwitch(idx)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      selectedSubjectIdx === idx
                        ? 'bg-violet-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0E1525] dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    {subj.subjectName}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Subject Name
              </label>
              <input
                type="text"
                value={editable.subjectName}
                onChange={(e) => setEditable({ ...editable, subjectName: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Subject Code
              </label>
              <input
                type="text"
                value={editable.subjectCode || ''}
                onChange={(e) => setEditable({ ...editable, subjectCode: e.target.value })}
                placeholder="Optional"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Internal Exam Date
              </label>
              <input
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Extracted Units ({editable.units.length})
            </h3>
            <div className="flex items-center gap-3">
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as 'easy' | 'medium' | 'hard')}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              >
                <option value="easy">Difficulty: Easy</option>
                <option value="medium">Difficulty: Medium</option>
                <option value="hard">Difficulty: Hard</option>
              </select>
              <button
                type="button"
                onClick={addUnit}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Unit</span>
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {editable.units.map((unit, uIdx) => (
              <div
                key={uIdx}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-[#070B14] space-y-3"
              >
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
                  <input
                    type="text"
                    value={unit.unitNumber}
                    onChange={(e) => {
                      const next = structuredClone(editable.units);
                      next[uIdx].unitNumber = e.target.value;
                      setEditable({ ...editable, units: next });
                    }}
                    className="w-24 sm:w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:border-slate-800 dark:bg-[#0E1525] dark:text-white"
                  />
                  <input
                    type="text"
                    value={unit.title}
                    onChange={(e) => {
                      const next = structuredClone(editable.units);
                      next[uIdx].title = e.target.value;
                      setEditable({ ...editable, units: next });
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:bg-[#0E1525] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => removeUnit(uIdx)}
                    className="text-slate-400 hover:text-red-500 p-1 shrink-0"
                    title="Remove unit"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                {(unit.chapters || []).map((chap, cIdx) => (
                  <div key={cIdx} className="pl-3 space-y-2">
                    <input
                      type="text"
                      value={chap.chapterTitle}
                      onChange={(e) => {
                        const next = structuredClone(editable.units);
                        next[uIdx].chapters[cIdx].chapterTitle = e.target.value;
                        setEditable({ ...editable, units: next });
                      }}
                      className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-[#0E1525] dark:text-slate-300"
                    />
                    <div className="space-y-1.5 pl-3">
                      {(chap.topics || []).map((topic, tIdx) => (
                        <div key={tIdx} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={topic.title}
                            onChange={(e) => {
                              const next = structuredClone(editable.units);
                              next[uIdx].chapters[cIdx].topics[tIdx].title = e.target.value;
                              setEditable({ ...editable, units: next });
                            }}
                            className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#0E1525] dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const next = structuredClone(editable.units);
                              next[uIdx].chapters[cIdx].topics = chap.topics.filter(
                                (_, i) => i !== tIdx
                              );
                              setEditable({ ...editable, units: next });
                            }}
                            className="text-slate-400 hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          const next = structuredClone(editable.units);
                          next[uIdx].chapters[cIdx].topics.push({
                            title: 'New Topic',
                            subtopics: [],
                          });
                          setEditable({ ...editable, units: next });
                        }}
                        className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline"
                      >
                        + Add topic
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </motion.div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteDoc)}
        title="Delete syllabus document?"
        description={
          pendingDeleteDoc
            ? `Remove "${pendingDeleteDoc.title}" from uploaded syllabus history?`
            : ''
        }
        confirmLabel="Delete"
        loading={deleteDocMutation.isPending}
        onCancel={() => setPendingDeleteDoc(null)}
        onConfirm={() => {
          if (pendingDeleteDoc) deleteDocMutation.mutate(pendingDeleteDoc.id);
        }}
      />
    </div>
  );
}
