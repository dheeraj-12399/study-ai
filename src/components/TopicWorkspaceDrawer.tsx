import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Layers,
  Loader2,
  MessageSquareText,
  Network,
  NotebookPen,
  RefreshCw,
  Send,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { RichAcademicContent } from './RichAcademicContent';

interface TopicMasteryInfo {
  score: number;
  state: string;
  stateLabel: string;
  hasSufficientData: boolean;
  evidenceSummary: string;
  isWeak: boolean;
  weakReason: string | null;
}

interface ConceptMapData {
  nodes: Array<{
    id: string;
    label: string;
    kind: string;
    summary: string;
  }>;
  edges: Array<{
    from: string;
    to: string;
    relation: string;
    isAiInferred: boolean;
  }>;
  generatedAt: string;
}

interface WorkspacePayload {
  topic: {
    id: number;
    subjectId: number;
    unitId: number;
    chapterTitle: string;
    title: string;
    subtopics: string[];
    learningObjectives: string;
    status: string;
    estimatedMinutes: number;
    importanceScore: number;
    confidenceScore: number;
    studiedCompleted: boolean;
    revisionDueDate: string | null;
    prerequisitesJson: Array<{
      topicId: number | null;
      title: string;
      reason: string;
      isAiInferred?: boolean;
    }>;
    conceptMapJson: ConceptMapData | null;
    mastery: TopicMasteryInfo;
  };
  unit?: { id: number; unitNumber: string; title: string };
  subject?: { id: number; name: string; code: string };
  material: {
    id: number;
    simpleExplanation: string;
    detailedExplanation: string;
    keyConcepts: string[];
    formulas: string[];
    revisionSummary: string;
    answer2Marks: string;
    answer5Marks: string;
    answer10Marks: string;
  } | null;
  flashcards: Array<{ id: number; front: string; back: string; masteryLevel: string; nextReviewDate: string }>;
  questions: Array<{
    id: number;
    questionType: string;
    difficulty: string;
    marks: number;
    questionText: string;
    options: string[];
    correctAnswer: string;
    explanation: string;
  }>;
  mistakes: Array<{
    id: number;
    questionText: string;
    userAnswer: string;
    correctAnswer: string;
    reflectionNote: string;
    status: string;
  }>;
  notebookEntries: Array<{ id: number; title: string; content: string; entryType: string }>;
  siblingTopics: Array<{ id: number; title: string; mastery: TopicMasteryInfo }>;
}

type WorkspaceTab =
  | 'overview'
  | 'tutor'
  | 'notes'
  | 'practice'
  | 'quiz'
  | 'mistakes'
  | 'flashcards'
  | 'concept_map';

interface TopicWorkspaceDrawerProps {
  topicId: number | null;
  onClose: () => void;
  onSelectTopic?: (nextTopicId: number) => void;
}

export function TopicWorkspaceDrawer({
  topicId,
  onClose,
  onSelectTopic,
}: TopicWorkspaceDrawerProps) {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [savingSignal, setSavingSignal] = useState(false);

  // Tutor mini-chat state
  const [tutorQuestion, setTutorQuestion] = useState('');
  const [tutorMode, setTutorMode] = useState('teach');
  const [tutorAnswer, setTutorAnswer] = useState<string | null>(null);
  const [tutorConvId, setTutorConvId] = useState<number | null>(null);
  const [askingTutor, setAskingTutor] = useState(false);

  // Notes generation state
  const [generatingNotes, setGeneratingNotes] = useState(false);

  // Quick Topic Quiz state
  const [quizQuestions, setQuizQuestions] = useState<
    Array<{ id: number; questionText: string; options: string[]; marks: number }>
  >([]);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, string>>({});
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizResult, setQuizResult] = useState<{
    correctCount: number;
    totalQuestions: number;
    percentage: number;
    results: Array<{
      questionId: number;
      questionText: string;
      studentAnswer: string;
      correctAnswer: string;
      explanation: string;
      isCorrect: boolean;
    }>;
  } | null>(null);

  // Flashcards & Concept map loading
  const [generatingCards, setGeneratingCards] = useState(false);
  const [generatingMap, setGeneratingMap] = useState(false);

  // Quick notebook entry
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    setActiveTab('overview');
    setTutorAnswer(null);
    setTutorConvId(null);
    setQuizQuestions([]);
    setQuizAnswers({});
    setQuizResult(null);
  }, [topicId]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['topic-workspace', topicId],
    enabled: Boolean(topicId),
    queryFn: () => apiFetch<WorkspacePayload>(`/api/topics/${topicId}/workspace`),
  });

  const invalidateRelated = () => {
    queryClient.invalidateQueries({ queryKey: ['topic-workspace', topicId] });
    queryClient.invalidateQueries({ queryKey: ['roadmap'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['analytics'] });
    queryClient.invalidateQueries({ queryKey: ['subjects'] });
  };

  const updateSignal = async (payload: Record<string, unknown>, successMsg: string) => {
    if (!topicId || savingSignal) return;
    setSavingSignal(true);
    try {
      await apiFetch(`/api/topics/${topicId}/mastery-signal`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      invalidateRelated();
      showToast(successMsg, { variant: 'success' });
    } catch (err) {
      showToast('Failed to update topic progress', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setSavingSignal(false);
    }
  };

  const handleGenerateNotes = async (mode: 'standard' | 'simplify' | 'expand') => {
    if (!topicId || generatingNotes) return;
    setGeneratingNotes(true);
    try {
      await apiFetch(`/api/topics/${topicId}/generate-notes`, {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      await refetch();
      invalidateRelated();
      showToast('Study notes ready', { variant: 'success' });
    } catch (err) {
      showToast('Could not generate notes', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setGeneratingNotes(false);
    }
  };

  const handleAskTutor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicId || !tutorQuestion.trim() || askingTutor) return;
    setAskingTutor(true);
    try {
      const formData = new FormData();
      formData.append('question', tutorQuestion.trim());
      formData.append('explanationMode', tutorMode);
      formData.append('topicId', String(topicId));
      if (data?.subject?.id) formData.append('subjectId', String(data.subject.id));
      if (tutorConvId) formData.append('conversationId', String(tutorConvId));

      const res = await apiFetch<{
        conversationId: number;
        assistantMessage: { content: string };
      }>('/api/tutor/ask', {
        method: 'POST',
        body: formData,
      });
      setTutorConvId(res.conversationId);
      setTutorAnswer(res.assistantMessage.content);
      setTutorQuestion('');
      invalidateRelated();
    } catch (err) {
      showToast('AI Tutor could not answer right now', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setAskingTutor(false);
    }
  };

  const handleStartQuiz = async () => {
    if (!topicId || quizLoading) return;
    setQuizLoading(true);
    setQuizResult(null);
    setQuizAnswers({});
    try {
      const res = await apiFetch<{
        questions: Array<{ id: number; questionText: string; options: string[]; marks: number }>;
      }>(`/api/topics/${topicId}/quiz`, {
        method: 'POST',
        body: JSON.stringify({ action: 'generate', count: 4 }),
      });
      setQuizQuestions(res.questions || []);
    } catch (err) {
      showToast('Unable to start topic quiz', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setQuizLoading(false);
    }
  };

  const handleSubmitQuiz = async () => {
    if (!topicId || quizQuestions.length === 0 || quizLoading) return;
    setQuizLoading(true);
    try {
      const payload = quizQuestions.map((q) => ({
        questionId: q.id,
        answerText: quizAnswers[q.id] || '',
      }));
      const res = await apiFetch<{
        correctCount: number;
        totalQuestions: number;
        percentage: number;
        results: Array<{
          questionId: number;
          questionText: string;
          studentAnswer: string;
          correctAnswer: string;
          explanation: string;
          isCorrect: boolean;
        }>;
      }>(`/api/topics/${topicId}/quiz`, {
        method: 'POST',
        body: JSON.stringify({ action: 'grade', answers: payload }),
      });
      setQuizResult(res);
      await refetch();
      invalidateRelated();
      showToast(`Quiz scored ${res.percentage}%`, { variant: 'success' });
    } catch (err) {
      showToast('Unable to grade quiz', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setQuizLoading(false);
    }
  };

  const handleGenerateFlashcards = async () => {
    if (!topicId || !data?.subject?.id || generatingCards) return;
    setGeneratingCards(true);
    try {
      await apiFetch('/api/flashcards/generate', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: data.subject.id,
          topicId,
          count: 5,
        }),
      });
      await refetch();
      invalidateRelated();
      showToast('Generated topic flashcards', { variant: 'success' });
    } catch (err) {
      showToast('Could not generate flashcards', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setGeneratingCards(false);
    }
  };

  const handleGenerateConceptMap = async () => {
    if (!topicId || generatingMap) return;
    setGeneratingMap(true);
    try {
      await apiFetch(`/api/topics/${topicId}/concept-map`, { method: 'POST' });
      await refetch();
      showToast('Concept map built', { variant: 'success' });
    } catch (err) {
      showToast('Unable to generate concept map', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setGeneratingMap(false);
    }
  };

  const handleSaveQuickNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicId || !noteTitle.trim() || !noteContent.trim() || savingNote) return;
    setSavingNote(true);
    try {
      await apiFetch('/api/notebook', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: data?.subject?.id ?? null,
          unitId: data?.unit?.id ?? null,
          topicId,
          title: noteTitle.trim(),
          content: noteContent.trim(),
          entryType: 'note',
        }),
      });
      setNoteTitle('');
      setNoteContent('');
      await refetch();
      showToast('Saved to personal notebook', { variant: 'success' });
    } catch {
      showToast('Failed to save personal note', { variant: 'error' });
    } finally {
      setSavingNote(false);
    }
  };

  const tabs: Array<{ id: WorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: Target },
    { id: 'tutor', label: 'AI Tutor', icon: MessageSquareText },
    { id: 'notes', label: 'Study Notes', icon: BookOpen },
    { id: 'quiz', label: 'Quick Quiz', icon: CheckCircle2 },
    { id: 'practice', label: 'Questions', icon: ClipboardList },
    { id: 'mistakes', label: 'Mistakes', icon: AlertTriangle },
    { id: 'flashcards', label: 'Flashcards', icon: Layers },
    { id: 'concept_map', label: 'Concept Map', icon: Network },
  ];

  return (
    <AnimatePresence>
      {topicId !== null && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
            onClick={onClose}
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            aria-label="Topic Learning Workspace"
            className="relative z-10 flex h-full w-full max-w-3xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-cyan-500/20 dark:bg-[#091020]"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div className="min-w-0">
                <p className="text-xs font-medium text-cyan-700 dark:text-cyan-400 truncate">
                  {data?.subject?.name || 'Subject'}
                  {data?.unit ? ` · ${data.unit.unitNumber}: ${data.unit.title}` : ''}
                </p>
                <h2 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white truncate">
                  {data?.topic?.title || 'Loading Topic Workspace...'}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close topic workspace"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tab Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 px-5 py-2.5 dark:border-slate-800">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-cyan-600 text-white dark:bg-cyan-500 dark:text-slate-950'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5">
              {isLoading ? (
                <div className="flex h-48 items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />
                  <span>Loading topic intelligence...</span>
                </div>
              ) : error || !data ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                  Failed to load topic workspace. Please close and try again.
                </div>
              ) : (
                <>
                  {activeTab === 'overview' && (
                    <div className="space-y-5">
                      {/* Mastery Signal Summary */}
                      <div className="holo-surface p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                              Topic Mastery
                            </span>
                            <span className="text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                              {data.topic.mastery.stateLabel}
                            </span>
                          </div>
                          <p className="text-sm text-slate-700 dark:text-slate-200">
                            {data.topic.mastery.evidenceSummary}
                          </p>
                          {!data.topic.mastery.hasSufficientData && (
                            <p className="text-xs text-amber-700 dark:text-amber-300">
                              Marking a topic studied counts up to 30%. Complete the Quick Quiz or Flashcards to earn verified mastery.
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <div className="text-2xl font-bold font-display text-slate-900 dark:text-white tabular-nums">
                              {data.topic.mastery.score}%
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Estimated Score
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Study Controls */}
                      <div className="holo-surface p-4 space-y-4">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Study & Revision Controls
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                              Workflow Status
                            </label>
                            <select
                              value={data.topic.status}
                              disabled={savingSignal}
                              onChange={(e) => updateSignal({ status: e.target.value }, 'Topic status updated')}
                              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            >
                              <option value="not_started">Not Started</option>
                              <option value="in_progress">In Progress</option>
                              <option value="completed">Studied / Covered</option>
                              <option value="needs_revision">Needs Revision</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                              Confidence Rating (1–5)
                            </label>
                            <div className="flex items-center gap-1.5">
                              {[1, 2, 3, 4, 5].map((val) => (
                                <button
                                  key={val}
                                  type="button"
                                  disabled={savingSignal}
                                  onClick={() =>
                                    updateSignal({ confidenceScore: val }, `Confidence set to ${val}/5`)
                                  }
                                  className={`h-10 flex-1 rounded-xl border text-xs font-bold tabular-nums transition-colors ${
                                    data.topic.confidenceScore === val
                                      ? 'border-cyan-500 bg-cyan-600 text-white dark:bg-cyan-500 dark:text-slate-950'
                                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                                  }`}
                                >
                                  {val}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={data.topic.studiedCompleted}
                              disabled={savingSignal}
                              onChange={(e) =>
                                updateSignal(
                                  { studiedCompleted: e.target.checked },
                                  e.target.checked ? 'Marked topic studied' : 'Unmarked studied check'
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                            />
                            <span>Mark first-pass study complete</span>
                          </label>

                          <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500 dark:text-slate-400">Next Revision:</span>
                            <input
                              type="date"
                              value={data.topic.revisionDueDate || ''}
                              onChange={(e) =>
                                updateSignal({ revisionDueDate: e.target.value }, 'Revision date updated')
                              }
                              className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Subtopics & Objectives */}
                      {(data.topic.subtopics.length > 0 || data.topic.learningObjectives) && (
                        <div className="holo-surface p-4 space-y-3">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Syllabus Scope
                          </h3>
                          {data.topic.learningObjectives && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                              {data.topic.learningObjectives}
                            </p>
                          )}
                          {data.topic.subtopics.length > 0 && (
                            <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-5">
                              {data.topic.subtopics.map((st, idx) => (
                                <li key={idx}>{st}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {/* Quick Personal Note */}
                      <div className="holo-surface p-4 space-y-3">
                        <div className="flex items-center gap-2">
                          <NotebookPen className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Quick Personal Note ({data.notebookEntries.length})
                          </h3>
                        </div>
                        <form onSubmit={handleSaveQuickNote} className="space-y-2.5">
                          <input
                            type="text"
                            value={noteTitle}
                            onChange={(e) => setNoteTitle(e.target.value)}
                            placeholder="Note heading, formula, or mnemonic..."
                            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                          <textarea
                            rows={2}
                            value={noteContent}
                            onChange={(e) => setNoteContent(e.target.value)}
                            placeholder="Write your own takeaway or exam tip..."
                            className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                          <button
                            type="submit"
                            disabled={savingNote || !noteTitle.trim() || !noteContent.trim()}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                          >
                            {savingNote ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                            <span>Save Note</span>
                          </button>
                        </form>
                        {data.notebookEntries.length > 0 && (
                          <div className="space-y-2 pt-2">
                            {data.notebookEntries.slice(0, 3).map((ne) => (
                              <div
                                key={ne.id}
                                className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/60"
                              >
                                <p className="text-xs font-semibold text-slate-900 dark:text-white">{ne.title}</p>
                                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 line-clamp-3">
                                  {ne.content}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Sibling Topics */}
                      {data.siblingTopics.length > 0 && onSelectTopic && (
                        <div className="holo-surface p-4 space-y-2.5">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Related Topics in This Unit
                          </h3>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {data.siblingTopics.slice(0, 6).map((sib) => (
                              <button
                                key={sib.id}
                                type="button"
                                onClick={() => onSelectTopic(sib.id)}
                                className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-left text-xs hover:border-cyan-500/40 dark:border-slate-800 dark:hover:border-cyan-500/40"
                              >
                                <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {sib.title}
                                </span>
                                <span className="ml-2 shrink-0 font-mono text-cyan-700 dark:text-cyan-400 tabular-nums">
                                  {sib.mastery.score}%
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {activeTab === 'tutor' && (
                    <div className="space-y-4">
                      <form onSubmit={handleAskTutor} className="holo-surface p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Ask your mentor about "{data.topic.title}"
                          </label>
                          <select
                            value={tutorMode}
                            onChange={(e) => setTutorMode(e.target.value)}
                            className="min-h-[36px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          >
                            <option value="teach">Teach Naturally</option>
                            <option value="simple">Simple Intuition</option>
                            <option value="deep">Deep Academic Depth</option>
                            <option value="socratic">Socratic Step-by-Step</option>
                            <option value="exam">Exam Answer Format</option>
                            <option value="viva">Viva Preparation</option>
                            <option value="revision">Rapid Revision Cues</option>
                          </select>
                        </div>
                        <textarea
                          rows={3}
                          value={tutorQuestion}
                          onChange={(e) => setTutorQuestion(e.target.value)}
                          placeholder={`Ask anything about ${data.topic.title}...`}
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                        <button
                          type="submit"
                          disabled={askingTutor || !tutorQuestion.trim()}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                        >
                          {askingTutor ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          <span>{askingTutor ? 'Thinking...' : 'Ask Mentor'}</span>
                        </button>
                      </form>

                      {tutorAnswer && (
                        <div className="holo-surface p-5">
                          <RichAcademicContent content={tutorAnswer} />
                        </div>
                      )}
                    </div>
                  )}

                  {activeTab === 'notes' && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Topic Study Material
                        </h3>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={generatingNotes}
                            onClick={() => handleGenerateNotes('standard')}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                          >
                            {generatingNotes ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5" />
                            )}
                            <span>{data.material ? 'Regenerate Standard' : 'Generate Notes'}</span>
                          </button>
                          {data.material && (
                            <>
                              <button
                                type="button"
                                disabled={generatingNotes}
                                onClick={() => handleGenerateNotes('simplify')}
                                className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                Simplify
                              </button>
                              <button
                                type="button"
                                disabled={generatingNotes}
                                onClick={() => handleGenerateNotes('expand')}
                                className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                Deepen
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {!data.material ? (
                        <div className="holo-surface p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                          No generated study notes for this topic yet. Click "Generate Notes" to create clear explanations and mark-based exam answers.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          <div className="holo-surface p-4 space-y-2">
                            <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
                              Core Explanation
                            </h4>
                            <RichAcademicContent content={data.material.simpleExplanation} />
                          </div>
                          <div className="holo-surface p-4 space-y-2">
                            <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
                              Detailed Breakdown
                            </h4>
                            <RichAcademicContent content={data.material.detailedExplanation} />
                          </div>
                          <div className="holo-surface p-4 space-y-3">
                            <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
                              Exam-Format Model Answers
                            </h4>
                            <div>
                              <p className="text-xs font-semibold text-slate-900 dark:text-white mb-1">2-Mark Crisp Answer</p>
                              <RichAcademicContent content={data.material.answer2Marks} />
                            </div>
                            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                              <p className="text-xs font-semibold text-slate-900 dark:text-white mb-1">5-Mark Structured Answer</p>
                              <RichAcademicContent content={data.material.answer5Marks} />
                            </div>
                            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                              <p className="text-xs font-semibold text-slate-900 dark:text-white mb-1">10-Mark Comprehensive Answer</p>
                              <RichAcademicContent content={data.material.answer10Marks} />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {activeTab === 'quiz' && (
                    <div className="space-y-4">
                      <div className="holo-surface p-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Quick Topic Mastery Check
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            4 rapid multiple-choice questions that verify your mastery score and log any gaps to your Mistake Bank.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={quizLoading}
                          onClick={handleStartQuiz}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                        >
                          {quizLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                          <span>{quizQuestions.length ? 'New Quiz' : 'Start 4-Question Check'}</span>
                        </button>
                      </div>

                      {quizResult && (
                        <div className="holo-surface p-4 space-y-3 border-emerald-500/30">
                          <div className="flex items-center justify-between">
                            <p className="text-sm font-bold text-slate-900 dark:text-white">
                              Result: {quizResult.correctCount}/{quizResult.totalQuestions} Correct ({quizResult.percentage}%)
                            </p>
                            <span className="text-xs font-medium text-cyan-700 dark:text-cyan-400">
                              Topic mastery recalculated
                            </span>
                          </div>
                          <div className="space-y-2.5">
                            {quizResult.results.map((r, rIdx) => (
                              <div
                                key={r.questionId}
                                className={`rounded-xl border p-3 text-xs ${
                                  r.isCorrect
                                    ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/50 dark:bg-emerald-950/20'
                                    : 'border-red-200 bg-red-50/70 dark:border-red-900/50 dark:bg-red-950/20'
                                }`}
                              >
                                <p className="font-semibold text-slate-900 dark:text-white">
                                  {rIdx + 1}. {r.questionText}
                                </p>
                                <p className="mt-1 text-slate-700 dark:text-slate-300">
                                  Your answer: {r.studentAnswer || '(Skipped)'} · Correct: {r.correctAnswer}
                                </p>
                                {r.explanation && (
                                  <p className="mt-1 text-slate-600 dark:text-slate-400">{r.explanation}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {quizQuestions.length > 0 && !quizResult && (
                        <div className="space-y-4">
                          {quizQuestions.map((q, qIdx) => (
                            <div key={q.id} className="holo-surface p-4 space-y-3">
                              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                                Q{qIdx + 1}. {q.questionText}
                              </p>
                              <div className="space-y-2">
                                {q.options.map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                                    className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors ${
                                      quizAnswers[q.id] === opt
                                        ? 'border-cyan-500 bg-cyan-500/10 font-semibold text-slate-900 dark:text-white'
                                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900'
                                    }`}
                                  >
                                    <span>{opt}</span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                          <button
                            type="button"
                            disabled={quizLoading}
                            onClick={handleSubmitQuiz}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                          >
                            {quizLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            <span>Submit & Update Mastery</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {activeTab === 'practice' && (
                    <div className="space-y-3">
                      {data.questions.length === 0 ? (
                        <div className="holo-surface p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                          No practice questions saved specifically to this topic yet. Run a Quick Quiz or generate topic practice in the Question Bank.
                        </div>
                      ) : (
                        data.questions.map((q, qIdx) => (
                          <div key={q.id} className="holo-surface p-4 space-y-2">
                            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                              <span>
                                Q{qIdx + 1} · {q.questionType.replace('_', ' ')} · {q.difficulty}
                              </span>
                              <span className="font-mono tabular-nums">{q.marks}m</span>
                            </div>
                            <p className="text-sm font-medium text-slate-900 dark:text-white">
                              {q.questionText}
                            </p>
                            <details className="text-xs text-slate-600 dark:text-slate-300">
                              <summary className="cursor-pointer font-semibold text-cyan-700 dark:text-cyan-400">
                                Reveal model answer
                              </summary>
                              <p className="mt-2 font-medium text-emerald-700 dark:text-emerald-300">
                                {q.correctAnswer}
                              </p>
                              {q.explanation && <p className="mt-1">{q.explanation}</p>}
                            </details>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {activeTab === 'mistakes' && (
                    <div className="space-y-3">
                      {data.mistakes.length === 0 ? (
                        <div className="holo-surface p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                          No logged mistakes on "{data.topic.title}".
                        </div>
                      ) : (
                        data.mistakes.map((m) => (
                          <div key={m.id} className="holo-surface p-4 space-y-2 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {m.questionText}
                              </span>
                              <span className="ml-2 shrink-0 capitalize text-amber-700 dark:text-amber-300">
                                {m.status}
                              </span>
                            </div>
                            <p className="text-red-600 dark:text-red-400">Your answer: {m.userAnswer || '—'}</p>
                            <p className="text-emerald-700 dark:text-emerald-400">Correct: {m.correctAnswer || '—'}</p>
                            {m.reflectionNote && (
                              <p className="text-slate-600 dark:text-slate-300">{m.reflectionNote}</p>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {activeTab === 'flashcards' && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {data.flashcards.length} flashcard{data.flashcards.length === 1 ? '' : 's'} linked to this topic
                        </p>
                        <button
                          type="button"
                          disabled={generatingCards}
                          onClick={handleGenerateFlashcards}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                        >
                          {generatingCards ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                          <span>Generate 5 Topic Cards</span>
                        </button>
                      </div>
                      {data.flashcards.length === 0 ? (
                        <div className="holo-surface p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                          No flashcards for this topic yet.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-3">
                          {data.flashcards.map((fc) => (
                            <div key={fc.id} className="holo-surface p-4 space-y-1.5 text-xs">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-slate-900 dark:text-white">{fc.front}</span>
                                <span className="text-cyan-700 dark:text-cyan-400 capitalize">{fc.masteryLevel}</span>
                              </div>
                              <p className="text-slate-600 dark:text-slate-300">{fc.back}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {activeTab === 'concept_map' && (
                    <div className="space-y-4">
                      <div className="holo-surface p-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            Topic Concept Relationships
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Explicitly distinguishes syllabus-grounded links from AI-inferred connections.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={generatingMap}
                          onClick={handleGenerateConceptMap}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                        >
                          {generatingMap ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Network className="h-3.5 w-3.5" />}
                          <span>{data.topic.conceptMapJson ? 'Rebuild Concept Map' : 'Build Concept Map'}</span>
                        </button>
                      </div>

                      {!data.topic.conceptMapJson ? (
                        <div className="holo-surface p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                          Generate a concept map to see how "{data.topic.title}" connects with subtopics, formulas, and unit concepts.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {data.topic.conceptMapJson.nodes.map((node) => (
                              <div key={node.id} className="holo-surface p-3.5 space-y-1">
                                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
                                  <span>{node.kind}</span>
                                </div>
                                <p className="text-sm font-semibold text-slate-900 dark:text-white">{node.label}</p>
                                <p className="text-xs text-slate-600 dark:text-slate-300">{node.summary}</p>
                              </div>
                            ))}
                          </div>
                          <div className="holo-surface p-4 space-y-2">
                            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Concept Connections
                            </h4>
                            <div className="space-y-1.5">
                              {data.topic.conceptMapJson.edges.map((edge, eIdx) => {
                                const fromNode = data.topic.conceptMapJson?.nodes.find((n) => n.id === edge.from);
                                const toNode = data.topic.conceptMapJson?.nodes.find((n) => n.id === edge.to);
                                return (
                                  <div
                                    key={eIdx}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                                  >
                                    <span className="text-slate-800 dark:text-slate-200">
                                      <strong>{fromNode?.label || edge.from}</strong> →{' '}
                                      <span className="text-cyan-700 dark:text-cyan-400">{edge.relation}</span> →{' '}
                                      <strong>{toNode?.label || edge.to}</strong>
                                    </span>
                                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                      {edge.isAiInferred ? 'AI-inferred' : 'Syllabus-grounded'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
