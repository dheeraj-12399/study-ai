import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Flag,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RichAcademicContent } from '../components/RichAcademicContent';

interface ExamSummary {
  id: number;
  subjectId: number;
  patternId?: number | null;
  title: string;
  durationMinutes: number;
  totalMarks: number;
  negativeMarkingPct?: number;
  status: string;
  scoreMarks: number;
  percentage: number;
  weakTopics: string[];
  recommendation: string;
  startedAt: string;
  submittedAt?: string | null;
  sectionsJson?: Array<{
    id: string;
    name: string;
    instructions?: string;
    questionIds: number[];
    attemptRequired: number;
  }>;
  sectionScoresJson?: Array<{
    sectionId: string;
    sectionName: string;
    maxMarks: number;
    awardedMarks: number;
    attemptedCount: number;
    correctCount: number;
  }>;
}

interface ExamQuestion {
  id: number;
  questionType: string;
  marks: number;
  questionText: string;
  options: string[];
  correctAnswer?: string;
  explanation?: string;
}

interface ExamAnswer {
  questionId: number;
  answerText: string;
  markedForReview: boolean;
  isVisited?: boolean;
  isCorrect: boolean | null;
  marksAwarded: number;
  evaluationNotes: string;
}

interface PatternSectionDraft {
  id: string;
  name: string;
  questionType:
    | 'mcq'
    | 'true_false'
    | 'short_answer'
    | 'long_answer'
    | 'numerical'
    | 'programming'
    | 'fill_blank';
  difficulty: 'easy' | 'medium' | 'hard' | 'mixed';
  totalQuestions: number;
  attemptRequired: number;
  marksPerQuestion: number;
}

interface ExamPattern {
  id: number;
  subjectId: number | null;
  name: string;
  totalMarks: number;
  durationMinutes: number;
  negativeMarkingPct: number;
  sectionsJson: PatternSectionDraft[];
  isAutoDetected: boolean;
  sourceNote: string;
}

const PENDING_EVAL_PREFIX = 'AI descriptive evaluation pending';

function computeRemainingSeconds(startedAt: string, durationMinutes: number): number {
  const startMs = new Date(startedAt).getTime();
  if (!Number.isFinite(startMs)) return durationMinutes * 60;
  const endMs = startMs + durationMinutes * 60_000;
  return Math.max(0, Math.floor((endMs - Date.now()) / 1000));
}

export function MockExamsPage() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();

  const [subjectId, setSubjectId] = useState(searchParams.get('subjectId') || '');
  const [title, setTitle] = useState('Internal Assessment Mock Test');
  const [duration, setDuration] = useState(30);
  const [questionCount, setQuestionCount] = useState(5);
  const [mode, setMode] = useState<'objective' | 'mixed' | 'descriptive' | 'custom_pattern'>('mixed');
  const [selectedPatternId, setSelectedPatternId] = useState<string>('');
  const [negativeMarkingPct, setNegativeMarkingPct] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Pattern Builder UI state
  const [showPatternBuilder, setShowPatternBuilder] = useState(false);
  const [patternName, setPatternName] = useState('Custom Internal Pattern');
  const [patternDuration, setPatternDuration] = useState(60);
  const [patternNegPct, setPatternNegPct] = useState(0);
  const [draftSections, setDraftSections] = useState<PatternSectionDraft[]>([
    {
      id: 'sec-1',
      name: 'Part A · Objective',
      questionType: 'mcq',
      difficulty: 'medium',
      totalQuestions: 5,
      attemptRequired: 5,
      marksPerQuestion: 2,
    },
    {
      id: 'sec-2',
      name: 'Part B · Short Answers',
      questionType: 'short_answer',
      difficulty: 'medium',
      totalQuestions: 3,
      attemptRequired: 2,
      marksPerQuestion: 5,
    },
  ]);

  // Active Simulator State
  const [activeExamId, setActiveExamId] = useState<number | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [activeSectionId, setActiveSectionId] = useState<string>('all');
  const [localAnswers, setLocalAnswers] = useState<Record<number, string>>({});
  const [reviewFlags, setReviewFlags] = useState<Record<number, boolean>>({});
  const [visitedMap, setVisitedMap] = useState<Record<number, boolean>>({});
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [pendingDeleteExam, setPendingDeleteExam] = useState<ExamSummary | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const hydratedExamIdRef = useRef<number | null>(null);
  const autoSubmittedExamRef = useRef<number | null>(null);
  const localAnswersRef = useRef<Record<number, string>>({});
  localAnswersRef.current = localAnswers;
  const reviewFlagsRef = useRef<Record<number, boolean>>({});
  reviewFlagsRef.current = reviewFlags;
  const autosaveTimersRef = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const activeStartMsRef = useRef<number>(Date.now());

  const { data: subjectsData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: Array<{ id: number; name: string }> }>('/api/subjects'),
  });

  const { data: patternsData } = useQuery({
    queryKey: ['exam-patterns'],
    queryFn: () => apiFetch<{ patterns: ExamPattern[] }>('/api/exam-patterns'),
  });

  const {
    data: examsData,
    isLoading: isLoadingList,
    isError: isListError,
    error: listError,
    refetch: refetchList,
  } = useQuery({
    queryKey: ['exams'],
    queryFn: () => apiFetch<{ exams: ExamSummary[] }>('/api/exams'),
  });

  const {
    data: activeExamData,
    isLoading: isLoadingActive,
    error: activeExamError,
    refetch: refetchActive,
  } = useQuery({
    queryKey: ['exam', activeExamId],
    enabled: Boolean(activeExamId),
    queryFn: () =>
      apiFetch<{
        exam: ExamSummary;
        questions: ExamQuestion[];
        answers: ExamAnswer[];
      }>(`/api/exams/${activeExamId}`),
  });

  const subjects = subjectsData?.subjects || [];
  const patterns = patternsData?.patterns || [];
  const chosenSubject = subjectId || (subjects[0] ? String(subjects[0].id) : '');
  const activeStatus = activeExamData?.exam.status;

  const persistAutosave = useCallback(
    async (examId: number, qId: number, value: string, flag?: boolean) => {
      setSaveState('saving');
      try {
        const spentSec = Math.max(0, Math.round((Date.now() - activeStartMsRef.current) / 1000));
        await apiFetch(`/api/exams/${examId}/autosave`, {
          method: 'POST',
          body: JSON.stringify({
            questionId: qId,
            answerText: value,
            markedForReview: flag ?? reviewFlagsRef.current[qId] ?? false,
            isVisited: true,
            timeSpentSeconds: spentSec,
          }),
        });
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    },
    []
  );

  const flushPendingAutosaves = useCallback(async () => {
    const timers = autosaveTimersRef.current;
    const pendingQIds = Object.keys(timers).map(Number);
    if (pendingQIds.length === 0 || !activeExamId || activeStatus !== 'in_progress') return;
    await Promise.all(
      pendingQIds.map(async (qId) => {
        clearTimeout(timers[qId]);
        delete timers[qId];
        await persistAutosave(activeExamId, qId, localAnswersRef.current[qId] || '');
      })
    );
  }, [activeExamId, activeStatus, persistAutosave]);

  useEffect(() => {
    return () => {
      Object.values(autosaveTimersRef.current).forEach(clearTimeout);
    };
  }, []);

  useEffect(() => {
    if (!activeExamData) return;
    const examId = activeExamData.exam.id;
    if (hydratedExamIdRef.current !== examId) {
      const map: Record<number, string> = {};
      const flags: Record<number, boolean> = {};
      const visited: Record<number, boolean> = {};
      for (const a of activeExamData.answers) {
        map[a.questionId] = a.answerText || '';
        flags[a.questionId] = a.markedForReview;
        if (a.isVisited) visited[a.questionId] = true;
      }
      if (activeExamData.questions[0]) {
        visited[activeExamData.questions[0].id] = true;
      }
      setLocalAnswers(map);
      setReviewFlags(flags);
      setVisitedMap(visited);
      setCurrentIdx(0);
      setActiveSectionId('all');
      setConfirmSubmitOpen(false);
      setSaveState('idle');
      activeStartMsRef.current = new Date(activeExamData.exam.startedAt).getTime() || Date.now();
      hydratedExamIdRef.current = examId;
    }

    if (activeExamData.exam.status === 'in_progress') {
      setSecondsLeft(
        computeRemainingSeconds(
          activeExamData.exam.startedAt,
          activeExamData.exam.durationMinutes
        )
      );
    } else {
      setSecondsLeft(null);
    }
  }, [activeExamData]);

  useEffect(() => {
    if (!activeExamId) {
      hydratedExamIdRef.current = null;
      setSecondsLeft(null);
      setConfirmSubmitOpen(false);
      setSaveState('idle');
      Object.values(autosaveTimersRef.current).forEach(clearTimeout);
      autosaveTimersRef.current = {};
    }
  }, [activeExamId]);

  // Mark current question visited
  useEffect(() => {
    const q = activeExamData?.questions[currentIdx];
    if (q && activeStatus === 'in_progress') {
      setVisitedMap((prev) => (prev[q.id] ? prev : { ...prev, [q.id]: true }));
    }
  }, [activeExamData, currentIdx, activeStatus]);

  // Keyboard Alt+ArrowLeft / Alt+ArrowRight navigation during exam
  useEffect(() => {
    if (!activeExamData || activeStatus !== 'in_progress') return;
    const total = activeExamData.questions.length;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        setCurrentIdx((i) => Math.min(total - 1, i + 1));
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        setCurrentIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeExamData, activeStatus]);

  const submitMutation = useMutation({
    mutationFn: async () => {
      await flushPendingAutosaves();
      const spentSec = Math.max(0, Math.round((Date.now() - activeStartMsRef.current) / 1000));
      return apiFetch(`/api/exams/${activeExamId}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          timeSpentSeconds: spentSec,
          answers: Object.entries(localAnswersRef.current).map(([qId, text]) => ({
            questionId: Number(qId),
            answerText: text,
          })),
        }),
      });
    },
    onMutate: () => {
      setError(null);
      setConfirmSubmitOpen(false);
    },
    onSuccess: () => {
      refetchActive();
      queryClient.invalidateQueries({ queryKey: ['exams'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      queryClient.invalidateQueries({ queryKey: ['mistakes'] });
      queryClient.invalidateQueries({ queryKey: ['roadmap'] });
      showToast('Mock examination evaluated', { variant: 'success' });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Unable to grade examination.';
      setError(msg);
      showToast('Exam submission failed', { description: msg, variant: 'error' });
    },
  });

  const submitFnRef = useRef(submitMutation.mutate);
  submitFnRef.current = submitMutation.mutate;

  const retryEvalMutation = useMutation({
    mutationFn: (examId: number) =>
      apiFetch(`/api/exams/${examId}/evaluate-descriptive`, { method: 'POST' }),
    onMutate: () => setError(null),
    onSuccess: () => {
      refetchActive();
      queryClient.invalidateQueries({ queryKey: ['exams'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      queryClient.invalidateQueries({ queryKey: ['mistakes'] });
      showToast('Descriptive grading completed', { variant: 'success' });
    },
    onError: (err) => {
      setError(
        err instanceof Error
          ? err.message
          : 'Descriptive AI evaluation is still temporarily unavailable.'
      );
    },
  });

  const deleteExamMutation = useMutation({
    mutationFn: (examId: number) => apiFetch(`/api/exams/${examId}`, { method: 'DELETE' }),
    onMutate: () => setError(null),
    onSuccess: (_res, deletedId) => {
      if (activeExamId === deletedId) setActiveExamId(null);
      setPendingDeleteExam(null);
      queryClient.invalidateQueries({ queryKey: ['exams'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      showToast('Mock exam deleted', { variant: 'success' });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Unable to delete mock exam.';
      setError(msg);
      showToast('Failed to delete mock exam', { description: msg, variant: 'error' });
    },
  });

  useEffect(() => {
    if (!activeExamId || activeStatus !== 'in_progress') return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev === null) return null;
        return prev > 0 ? prev - 1 : 0;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [activeExamId, activeStatus]);

  useEffect(() => {
    if (
      activeExamId &&
      activeStatus === 'in_progress' &&
      secondsLeft === 0 &&
      autoSubmittedExamRef.current !== activeExamId &&
      !submitMutation.isPending
    ) {
      autoSubmittedExamRef.current = activeExamId;
      submitFnRef.current();
    }
  }, [activeExamId, activeStatus, secondsLeft, submitMutation.isPending]);

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ exam: ExamSummary }>('/api/exams/create', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(chosenSubject),
          title,
          durationMinutes: duration,
          questionCount,
          mode: selectedPatternId ? 'custom_pattern' : mode,
          patternId: selectedPatternId ? Number(selectedPatternId) : null,
          negativeMarkingPct,
        }),
      }),
    onMutate: () => setError(null),
    onSuccess: (res) => {
      hydratedExamIdRef.current = null;
      autoSubmittedExamRef.current = null;
      setActiveExamId(res.exam.id);
      setCurrentIdx(0);
      queryClient.invalidateQueries({ queryKey: ['exams'] });
      showToast('Mock examination started', { variant: 'success' });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Unable to create mock exam.';
      setError(msg);
      showToast('Failed to start mock exam', { description: msg, variant: 'error' });
    },
  });

  const savePatternMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ pattern: ExamPattern }>('/api/exam-patterns', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: chosenSubject ? Number(chosenSubject) : null,
          name: patternName.trim(),
          durationMinutes: patternDuration,
          negativeMarkingPct: patternNegPct,
          sectionsJson: draftSections,
        }),
      }),
    onSuccess: (res) => {
      setSelectedPatternId(String(res.pattern.id));
      setDuration(res.pattern.durationMinutes);
      setNegativeMarkingPct(res.pattern.negativeMarkingPct);
      setShowPatternBuilder(false);
      queryClient.invalidateQueries({ queryKey: ['exam-patterns'] });
      showToast(`Saved pattern "${res.pattern.name}"`, { variant: 'success' });
    },
    onError: (err) => {
      showToast('Invalid exam pattern', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const patternSummaryStats = useMemo(() => {
    const totalQuestions = draftSections.reduce((a, s) => a + s.totalQuestions, 0);
    const totalMarks = draftSections.reduce(
      (a, s) => a + Math.min(s.attemptRequired, s.totalQuestions) * s.marksPerQuestion,
      0
    );
    const invalidSection = draftSections.find((s) => s.attemptRequired > s.totalQuestions);
    return { totalQuestions, totalMarks, invalidSection };
  }, [draftSections]);

  const handleAnswerChange = (
    qId: number,
    value: string,
    options?: { flag?: boolean; immediate?: boolean }
  ) => {
    setLocalAnswers((prev) => ({ ...prev, [qId]: value }));
    if (!activeExamId || activeStatus !== 'in_progress') return;

    if (autosaveTimersRef.current[qId]) {
      clearTimeout(autosaveTimersRef.current[qId]);
      delete autosaveTimersRef.current[qId];
    }

    if (options?.immediate) {
      void persistAutosave(activeExamId, qId, value, options.flag);
    } else {
      setSaveState('saving');
      autosaveTimersRef.current[qId] = setTimeout(() => {
        delete autosaveTimersRef.current[qId];
        void persistAutosave(activeExamId, qId, value, options?.flag);
      }, 650);
    }
  };

  if (activeExamId && isLoadingActive) {
    return (
      <div className="space-y-4">
        <div className="h-20 holo-surface animate-pulse" />
        <div className="h-80 holo-surface animate-pulse" />
      </div>
    );
  }

  if (activeExamId && activeExamError) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-red-300 bg-red-50 p-5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {activeExamError instanceof Error
            ? activeExamError.message
            : 'Failed to load this mock examination.'}
        </div>
        <button
          type="button"
          onClick={() => setActiveExamId(null)}
          className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Back to Mock Exams
        </button>
      </div>
    );
  }

  // ACTIVE EXAM SIMULATOR OR RESULTS VIEW
  if (activeExamData) {
    const { exam, questions, answers } = activeExamData;
    const isSubmitted = exam.status === 'submitted';
    const currentQ = questions[currentIdx];

    const displaySeconds = secondsLeft ?? exam.durationMinutes * 60;
    const mins = Math.floor(displaySeconds / 60);
    const secs = displaySeconds % 60;

    const answeredCount = questions.filter((q) => Boolean((localAnswers[q.id] || '').trim())).length;
    const unansweredCount = Math.max(0, questions.length - answeredCount);
    const reviewCount = questions.filter((q) => Boolean(reviewFlags[q.id])).length;
    const isPendingEval = exam.recommendation.startsWith(PENDING_EVAL_PREFIX);

    const examSections = exam.sectionsJson && exam.sectionsJson.length > 0 ? exam.sectionsJson : [];
    const visibleQuestionIndices =
      activeSectionId === 'all' || examSections.length === 0
        ? questions.map((_, idx) => idx)
        : questions
            .map((q, idx) => ({ q, idx }))
            .filter(({ q }) =>
              examSections.find((s) => s.id === activeSectionId)?.questionIds.includes(q.id)
            )
            .map((x) => x.idx);

    // Submitted Exam Results View (inside AppShell)
    if (isSubmitted) {
      const sameSubjectHistory = (examsData?.exams || [])
        .filter((e) => e.subjectId === exam.subjectId && e.status === 'submitted' && e.id !== exam.id)
        .slice(0, 4);

      return (
        <div className="space-y-6">
          <div className="holo-surface flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <p className="text-xs text-cyan-700 dark:text-cyan-400">
                Examination Results · {exam.totalMarks} marks
                {exam.negativeMarkingPct ? ` · ${exam.negativeMarkingPct}% negative marking` : ''}
              </p>
              <h1 className="text-lg font-bold font-display text-slate-900 dark:text-white">
                {exam.title}
              </h1>
            </div>
            <button
              type="button"
              onClick={() => setActiveExamId(null)}
              className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Back to Mock Exams
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="holo-surface p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Estimated Score</p>
              <p className="mt-1 text-2xl font-bold font-display text-slate-900 dark:text-white tabular-nums">
                {exam.scoreMarks} / {exam.totalMarks} ({exam.percentage}%)
              </p>
            </div>
            <div className="sm:col-span-2 holo-surface p-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-cyan-700 dark:text-cyan-400">
                  Evaluation Summary &amp; Recommended Revision
                </p>
                {isPendingEval && (
                  <button
                    type="button"
                    disabled={retryEvalMutation.isPending}
                    onClick={() => retryEvalMutation.mutate(exam.id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-cyan-600 px-3 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${retryEvalMutation.isPending ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {retryEvalMutation.isPending ? 'Evaluating...' : 'Retry AI Evaluation'}
                    </span>
                  </button>
                )}
              </div>
              <p className="text-sm text-slate-700 dark:text-slate-300">{exam.recommendation}</p>
            </div>
          </div>

          {/* Section Breakdown */}
          {exam.sectionScoresJson && exam.sectionScoresJson.length > 0 && (
            <div className="holo-surface p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Section Performance Breakdown
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {exam.sectionScoresJson.map((sec) => (
                  <div
                    key={sec.sectionId}
                    className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-800 space-y-1"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      {sec.sectionName}
                    </p>
                    <p className="text-lg font-bold font-mono text-cyan-700 dark:text-cyan-300 tabular-nums">
                      {sec.awardedMarks} / {sec.maxMarks}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {sec.attemptedCount} attempted · {sec.correctCount} accurate
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Previous Attempts Comparison */}
          {sameSubjectHistory.length > 0 && (
            <div className="holo-surface p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Attempt Comparison (Same Subject)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                {sameSubjectHistory.map((prev) => (
                  <button
                    key={prev.id}
                    type="button"
                    onClick={() => setActiveExamId(prev.id)}
                    className="rounded-xl border border-slate-200 p-3 text-left hover:border-cyan-500/40 dark:border-slate-800"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {prev.title}
                    </p>
                    <p className="mt-1 font-mono text-sm font-bold text-cyan-700 dark:text-cyan-300 tabular-nums">
                      {prev.percentage}% ({prev.scoreMarks}/{prev.totalMarks})
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Question-by-Question Review */}
          <div className="space-y-4">
            {questions.map((q, idx) => {
              const ans = answers.find((a) => a.questionId === q.id);
              return (
                <div key={q.id} className="holo-surface p-5 space-y-3">
                  <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Question {idx + 1} · {q.questionType.replace('_', ' ')}
                    </span>
                    <span className="font-semibold font-mono text-slate-900 dark:text-white tabular-nums">
                      {ans?.marksAwarded ?? 0} / {q.marks} marks
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {q.questionText}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#070E1D]">
                      <p className="font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Your Answer
                      </p>
                      <p className="text-slate-600 dark:text-slate-400 whitespace-pre-wrap">
                        {ans?.answerText || '(Unanswered)'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#070E1D]">
                      <p className="font-semibold text-cyan-700 dark:text-cyan-400 mb-1">
                        Expected / Model Answer
                      </p>
                      <RichAcademicContent content={q.correctAnswer || ''} />
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Evaluation:{' '}
                    </span>
                    {ans?.evaluationNotes}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    // FULL-SCREEN DISTRACTION-FREE SIMULATOR OVERLAY (in_progress)
    return (
      <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-50 dark:bg-[#060B16] workspace-grid-bg">
        <div className="mx-auto max-w-[1380px] p-4 sm:p-6 space-y-5">
          {/* Simulator Header */}
          <header className="holo-surface flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="min-w-0">
              <p className="text-xs text-cyan-700 dark:text-cyan-400">
                Mock Exam Simulator · {exam.totalMarks} marks
                {exam.negativeMarkingPct ? ` · -${exam.negativeMarkingPct}% negative` : ''}
              </p>
              <h1 className="text-lg font-bold font-display text-slate-900 dark:text-white truncate">
                {exam.title}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {saveState === 'saving'
                  ? 'Saving...'
                  : saveState === 'error'
                    ? 'Retrying save'
                    : saveState === 'saved'
                      ? 'Saved'
                      : ''}
              </span>

              <span
                className={`inline-flex items-center gap-1.5 font-mono text-base font-bold tabular-nums px-3 py-1.5 rounded-xl border ${
                  displaySeconds <= 60
                    ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
                    : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                }`}
              >
                <Clock className="h-4 w-4" />
                {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
              </span>

              <button
                type="button"
                onClick={async () => {
                  await flushPendingAutosaves();
                  setActiveExamId(null);
                }}
                className="min-h-[40px] rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Save &amp; Exit
              </button>

              <button
                type="button"
                disabled={submitMutation.isPending}
                onClick={() => setConfirmSubmitOpen(true)}
                className="min-h-[40px] rounded-xl bg-cyan-600 px-5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
              >
                {submitMutation.isPending ? 'Evaluating...' : 'Submit Exam'}
              </button>
            </div>
          </header>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Section Tabs */}
          {examSections.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveSectionId('all')}
                className={`min-h-[38px] rounded-xl px-3.5 text-xs font-semibold transition-colors ${
                  activeSectionId === 'all'
                    ? 'bg-cyan-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-[#0D1629] dark:text-slate-300'
                }`}
              >
                All Sections ({questions.length})
              </button>
              {examSections.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => {
                    setActiveSectionId(sec.id);
                    const firstIdx = questions.findIndex((q) => sec.questionIds.includes(q.id));
                    if (firstIdx >= 0) setCurrentIdx(firstIdx);
                  }}
                  className={`min-h-[38px] rounded-xl px-3.5 text-xs font-semibold transition-colors ${
                    activeSectionId === sec.id
                      ? 'bg-cyan-600 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-[#0D1629] dark:text-slate-300'
                  }`}
                >
                  {sec.name} (Attempt {sec.attemptRequired}/{sec.questionIds.length})
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Active Question Card */}
            <div className="lg:col-span-8 holo-surface p-6 space-y-5">
              {currentQ && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      Question {currentIdx + 1} of {questions.length} · {currentQ.marks} marks ·{' '}
                      {currentQ.questionType.replace('_', ' ')}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextFlag = !reviewFlags[currentQ.id];
                        setReviewFlags((p) => ({ ...p, [currentQ.id]: nextFlag }));
                        handleAnswerChange(
                          currentQ.id,
                          localAnswers[currentQ.id] || '',
                          { flag: nextFlag, immediate: true }
                        );
                      }}
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                        reviewFlags[currentQ.id]
                          ? 'text-amber-500'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Flag className="h-3.5 w-3.5" />
                      <span>
                        {reviewFlags[currentQ.id] ? 'Marked for Review' : 'Mark for Review'}
                      </span>
                    </button>
                  </div>

                  <div className="text-base font-semibold text-slate-900 dark:text-white leading-relaxed">
                    {currentQ.questionText}
                  </div>

                  {currentQ.options && currentQ.options.length > 0 ? (
                    <div className="space-y-2.5">
                      {currentQ.options.map((opt, idx) => {
                        const selected = localAnswers[currentQ.id] === opt;
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() =>
                              handleAnswerChange(currentQ.id, opt, { immediate: true })
                            }
                            className={`w-full rounded-xl border px-4 py-3 text-left text-sm transition-colors ${
                              selected
                                ? 'border-cyan-500 bg-cyan-500/12 text-cyan-800 dark:text-cyan-200 font-semibold'
                                : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-800 dark:bg-[#070E1D] dark:text-slate-200 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <textarea
                      rows={8}
                      value={localAnswers[currentQ.id] || ''}
                      onChange={(e) => handleAnswerChange(currentQ.id, e.target.value)}
                      placeholder="Write your structured examination answer here..."
                      className={`w-full rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-800 dark:bg-[#070E1D] dark:text-white ${
                        currentQ.questionType === 'programming' ? 'font-mono text-xs' : ''
                      }`}
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      disabled={currentIdx === 0}
                      onClick={async () => {
                        await flushPendingAutosaves();
                        setCurrentIdx((i) => Math.max(0, i - 1));
                      }}
                      className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
                    >
                      Previous (Alt+Left)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAnswerChange(currentQ.id, '', { immediate: true })}
                      className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs text-slate-500 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400"
                    >
                      Clear Response
                    </button>
                    <button
                      type="button"
                      disabled={currentIdx >= questions.length - 1}
                      onClick={async () => {
                        await flushPendingAutosaves();
                        setCurrentIdx((i) => Math.min(questions.length - 1, i + 1));
                      }}
                      className="min-h-[40px] rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
                    >
                      Next (Alt+Right)
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* 5-State Palette */}
            <aside className="lg:col-span-4 holo-surface p-5 space-y-4">
              <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Question Palette ({answeredCount}/{questions.length} answered)
              </h2>

              <div className="grid grid-cols-5 gap-2">
                {visibleQuestionIndices.map((idx) => {
                  const q = questions[idx];
                  const answered = Boolean((localAnswers[q.id] || '').trim());
                  const flagged = Boolean(reviewFlags[q.id]);
                  const visited = Boolean(visitedMap[q.id]);
                  const isCurrent = currentIdx === idx;

                  let stateCls =
                    'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'; // 1. Not visited
                  if (isCurrent) {
                    stateCls = 'border-cyan-500 bg-cyan-600 text-white';
                  } else if (answered && flagged) {
                    stateCls =
                      'border-violet-500 bg-violet-500/20 text-violet-700 dark:text-violet-300'; // 5. Answered & marked
                  } else if (flagged) {
                    stateCls =
                      'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'; // 4. Marked
                  } else if (answered) {
                    stateCls =
                      'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'; // 3. Answered
                  } else if (visited) {
                    stateCls =
                      'border-red-400/50 bg-red-500/10 text-red-700 dark:text-red-300'; // 2. Visited not answered
                  }

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={async () => {
                        await flushPendingAutosaves();
                        setCurrentIdx(idx);
                      }}
                      className={`h-10 rounded-xl border text-xs font-bold tabular-nums transition-colors ${stateCls}`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Cyan: Current</span>
                <span>Green: Answered</span>
                <span>Red: Visited empty</span>
                <span>Amber: Marked review</span>
                <span>Violet: Answered + Review</span>
                <span>Gray: Not visited</span>
              </div>
            </aside>
          </div>

          <AnimatePresence>
            {confirmSubmitOpen && (
              <div
                role="dialog"
                aria-modal="true"
                className="fixed inset-0 z-50 flex items-center justify-center p-4"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs"
                  onClick={() => setConfirmSubmitOpen(false)}
                />
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 6 }}
                  transition={{ duration: 0.16 }}
                  className="relative z-10 max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 dark:border-cyan-500/25 dark:bg-[#0D1629] space-y-4 shadow-xl"
                >
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Submit Mock Examination?
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Submitted answers are locked immediately and graded automatically. Missed questions are added to your Mistake Bank.
                  </p>
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center dark:bg-[#070E1D] tabular-nums">
                    <div>
                      <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                        {answeredCount}
                      </p>
                      <p className="text-[11px] text-slate-500">Answered</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-slate-900 dark:text-white">
                        {unansweredCount}
                      </p>
                      <p className="text-[11px] text-slate-500">Unanswered</p>
                    </div>
                    <div>
                      <p className="text-lg font-bold text-amber-600 dark:text-amber-400">
                        {reviewCount}
                      </p>
                      <p className="text-[11px] text-slate-500">For Review</p>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setConfirmSubmitOpen(false)}
                      className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
                    >
                      Continue Exam
                    </button>
                    <button
                      type="button"
                      disabled={submitMutation.isPending}
                      onClick={() => submitMutation.mutate()}
                      className="min-h-[40px] rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
                    >
                      {submitMutation.isPending ? 'Submitting...' : 'Confirm & Submit'}
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>
        </div>
      </div>
    );
  }

  // MOCK EXAMS CONFIGURATOR & HISTORY
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Mock Examinations &amp; Pattern Simulator
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Configure quick tests or build multi-section university exam blueprints with negative marking and distraction-free simulation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowPatternBuilder((v) => !v)}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-4 text-xs font-semibold text-cyan-700 dark:text-cyan-300 whitespace-nowrap shrink-0"
        >
          <Layers className="h-4 w-4" />
          <span>{showPatternBuilder ? 'Hide Pattern Builder' : 'Build Custom Exam Pattern'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Custom Exam Pattern Builder */}
      {showPatternBuilder && (
        <div className="holo-surface p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Custom Exam Blueprint Builder
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Total Questions: {patternSummaryStats.totalQuestions} · Max Scoring Marks:{' '}
                {patternSummaryStats.totalMarks}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setDraftSections((prev) => [
                  ...prev,
                  {
                    id: `sec-${Date.now()}`,
                    name: `Part ${String.fromCharCode(65 + prev.length)}`,
                    questionType: 'long_answer',
                    difficulty: 'medium',
                    totalQuestions: 2,
                    attemptRequired: 1,
                    marksPerQuestion: 10,
                  },
                ])
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Section</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              value={patternName}
              onChange={(e) => setPatternName(e.target.value)}
              placeholder="Blueprint Name"
              className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <input
              type="number"
              min={5}
              max={240}
              value={patternDuration}
              onChange={(e) => setPatternDuration(Number(e.target.value))}
              aria-label="Blueprint duration in minutes"
              className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <select
              value={patternNegPct}
              onChange={(e) => setPatternNegPct(Number(e.target.value))}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value={0}>No Negative Marking</option>
              <option value={25}>-25% Negative Marking</option>
              <option value={33}>-33% Negative Marking</option>
              <option value={50}>-50% Negative Marking</option>
            </select>
          </div>

          <div className="space-y-2.5">
            {draftSections.map((sec, idx) => (
              <div
                key={sec.id}
                className="grid grid-cols-2 sm:grid-cols-6 gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
              >
                <input
                  type="text"
                  value={sec.name}
                  onChange={(e) =>
                    setDraftSections((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                    )
                  }
                  placeholder="Section Name"
                  className="col-span-2 min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <select
                  value={sec.questionType}
                  onChange={(e) =>
                    setDraftSections((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, questionType: e.target.value as PatternSectionDraft['questionType'] }
                          : item
                      )
                    )
                  }
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="mcq">MCQ</option>
                  <option value="true_false">True/False</option>
                  <option value="short_answer">Short Answer</option>
                  <option value="long_answer">Long Essay</option>
                  <option value="numerical">Numerical</option>
                  <option value="programming">Programming</option>
                  <option value="fill_blank">Fill Blank</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={40}
                  value={sec.totalQuestions}
                  onChange={(e) =>
                    setDraftSections((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, totalQuestions: Number(e.target.value) || 1 } : item
                      )
                    )
                  }
                  title="Total questions in section"
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <input
                  type="number"
                  min={1}
                  max={40}
                  value={sec.attemptRequired}
                  onChange={(e) =>
                    setDraftSections((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, attemptRequired: Number(e.target.value) || 1 } : item
                      )
                    )
                  }
                  title="Attempt required"
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={sec.marksPerQuestion}
                    onChange={(e) =>
                      setDraftSections((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, marksPerQuestion: Number(e.target.value) || 1 } : item
                        )
                      )
                    }
                    title="Marks per question"
                    className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  {draftSections.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraftSections((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {patternSummaryStats.invalidSection && (
            <p className="text-xs text-red-600 dark:text-red-400">
              In "{patternSummaryStats.invalidSection.name}", attempt required cannot exceed total questions.
            </p>
          )}

          <button
            type="button"
            disabled={
              Boolean(patternSummaryStats.invalidSection) ||
              !patternName.trim() ||
              savePatternMutation.isPending
            }
            onClick={() => savePatternMutation.mutate()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {savePatternMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            <span>Save Blueprint</span>
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 holo-surface p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Create Mock Examination
          </h2>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Subject
            </label>
            <select
              value={chosenSubject}
              onChange={(e) => setSubjectId(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
            >
              {subjects.length === 0 && <option value="">No subjects yet</option>}
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {patterns.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Saved / Auto-Detected Pattern (Optional)
              </label>
              <select
                value={selectedPatternId}
                onChange={(e) => {
                  const pId = e.target.value;
                  setSelectedPatternId(pId);
                  const found = patterns.find((p) => String(p.id) === pId);
                  if (found) {
                    setDuration(found.durationMinutes);
                    setNegativeMarkingPct(found.negativeMarkingPct);
                    setTitle(`${found.name} Simulation`);
                  }
                }}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
              >
                <option value="">Standard Custom Quiz Mode</option>
                {patterns.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.totalMarks} marks · {p.sectionsJson.length} sections)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Test Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Minutes
              </label>
              <input
                type="number"
                min={5}
                max={240}
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 tabular-nums dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
              />
            </div>
            {!selectedPatternId && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Questions
                </label>
                <input
                  type="number"
                  min={3}
                  max={25}
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 tabular-nums dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Negative
              </label>
              <select
                value={negativeMarkingPct}
                onChange={(e) => setNegativeMarkingPct(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
              >
                <option value={0}>None</option>
                <option value={25}>-25%</option>
                <option value={33}>-33%</option>
                <option value={50}>-50%</option>
              </select>
            </div>
          </div>

          {!selectedPatternId && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Format
              </label>
              <select
                value={mode}
                onChange={(e) =>
                  setMode(e.target.value as 'objective' | 'mixed' | 'descriptive')
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
              >
                <option value="mixed">Mixed (Objective + Short Answer)</option>
                <option value="objective">Objective Only (MCQ)</option>
                <option value="descriptive">Descriptive Only</option>
              </select>
            </div>
          )}

          <button
            type="button"
            disabled={!chosenSubject || !title.trim() || createMutation.isPending}
            onClick={() => createMutation.mutate()}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {createMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Preparing Exam Environment...</span>
              </>
            ) : (
              <>
                <ClipboardCheck className="h-4 w-4" />
                <span>Start Mock Examination</span>
              </>
            )}
          </button>
        </div>

        <div className="lg:col-span-7 holo-surface p-6">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white pb-3 border-b border-slate-200 dark:border-slate-800">
            Recent Mock Examinations
          </h2>
          {isLoadingList ? (
            <div className="mt-4 space-y-2.5">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-14 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/60" />
              ))}
            </div>
          ) : isListError ? (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              <span>{listError instanceof Error ? listError.message : 'Unable to load exams.'}</span>
              <button type="button" onClick={() => refetchList()} className="font-semibold underline shrink-0">
                Retry
              </button>
            </div>
          ) : !examsData?.exams?.length ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
              No mock examinations taken yet.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
              {examsData.exams.map((ex) => (
                <div key={ex.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {ex.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {ex.status === 'submitted'
                        ? `Score: ${ex.scoreMarks}/${ex.totalMarks} (${ex.percentage}%)`
                        : `In progress · ${ex.durationMinutes} min`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveExamId(ex.id)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                      <span>{ex.status === 'submitted' ? 'View Results' : 'Resume'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteExam(ex)}
                      aria-label={`Delete ${ex.title}`}
                      className="p-2 rounded-lg text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDeleteExam)}
        title="Delete mock examination?"
        description={
          pendingDeleteExam
            ? `Delete "${pendingDeleteExam.title}" and its saved responses? This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete Exam"
        loading={deleteExamMutation.isPending}
        onCancel={() => setPendingDeleteExam(null)}
        onConfirm={() => {
          if (pendingDeleteExam) deleteExamMutation.mutate(pendingDeleteExam.id);
        }}
      />
    </div>
  );
}
