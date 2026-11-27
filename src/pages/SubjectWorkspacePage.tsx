import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Bookmark,
  ClipboardCheck,
  Download,
  Eye,
  Layers,
  Loader2,
  MessageSquareText,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RichAcademicContent } from '../components/RichAcademicContent';
import { TopicWorkspaceDrawer } from '../components/TopicWorkspaceDrawer';

interface StudyMaterial {
  id: number;
  topicId: number;
  simpleExplanation: string;
  detailedExplanation: string;
  definitions: Array<{ term: string; definition: string }>;
  keyConcepts: string[];
  stepByStep: string[];
  realWorldExamples: string[];
  formulas: string[];
  diagramDescription: string;
  advantages: string[];
  disadvantages: string[];
  revisionSummary: string;
  answer2Marks: string;
  answer5Marks: string;
  answer10Marks: string;
  isSaved: boolean;
}

interface TopicMasterySummary {
  score: number;
  state: string;
  stateLabel: string;
  hasSufficientData: boolean;
  evidenceSummary: string;
  isWeak: boolean;
  weakReason: string | null;
}

interface TopicItem {
  id: number;
  unitId: number;
  chapterTitle: string;
  title: string;
  subtopics: string[];
  learningObjectives: string;
  status: 'not_started' | 'in_progress' | 'completed' | 'needs_revision';
  mastery?: TopicMasterySummary;
  studyMaterial: StudyMaterial | null;
}

interface UnitItem {
  id: number;
  unitNumber: string;
  title: string;
  description: string;
  weightageMarks: number | null;
  completedTopics: number;
  totalTopics: number;
  completionPercentage: number;
  topics: TopicItem[];
}

interface SubjectQuestionItem {
  id: number;
  questionType: string;
  difficulty: string;
  marks: number;
  questionText: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
}

interface SubjectDetailResponse {
  subject: {
    id: number;
    name: string;
    code: string;
    examDate: string | null;
    examName: string;
    difficulty: string;
    readinessPercentage?: number;
  };
  units: UnitItem[];
  questions?: SubjectQuestionItem[];
}

export function SubjectWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [workspaceTab, setWorkspaceTab] = useState<'syllabus' | 'questions'>('syllabus');
  const [selectedUnitId, setSelectedUnitId] = useState<number | null>(null);
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);
  const [answerMarksTab, setAnswerMarksTab] = useState<'notes' | '2m' | '5m' | '10m'>('notes');
  const [showAddUnit, setShowAddUnit] = useState(false);
  const [unitTitle, setUnitTitle] = useState('');
  const [unitTopicsText, setUnitTopicsText] = useState('');
  const [addingTopicUnitId, setAddingTopicUnitId] = useState<number | null>(null);
  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [editingMaterial, setEditingMaterial] = useState<{
    id: number;
    simpleExplanation: string;
    detailedExplanation: string;
    revisionSummary: string;
    answer2Marks: string;
    answer5Marks: string;
    answer10Marks: string;
  } | null>(null);
  const [revealedQuestions, setRevealedQuestions] = useState<Record<number, boolean>>({});
  const [drawerTopicId, setDrawerTopicId] = useState<number | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    type: 'unit' | 'topic' | 'material';
    id: number;
    label: string;
  } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['subject', id],
    queryFn: () => apiFetch<SubjectDetailResponse>(`/api/subjects/${id}`),
  });

  const requestedTopicId = Number(searchParams.get('topicId') || 0);
  useEffect(() => {
    if (!data || !requestedTopicId) return;
    for (const unit of data.units) {
      const match = unit.topics.find((t) => t.id === requestedTopicId);
      if (match) {
        setSelectedUnitId(unit.id);
        setSelectedTopicId(match.id);
        break;
      }
    }
  }, [data, requestedTopicId]);

  const invalidateWorkspace = () => {
    queryClient.invalidateQueries({ queryKey: ['subject', id] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['subjects'] });
    queryClient.invalidateQueries({ queryKey: ['notes'] });
    queryClient.invalidateQueries({ queryKey: ['analytics'] });
  };

  const statusMutation = useMutation({
    mutationFn: ({ topicId, status }: { topicId: number; status: string }) =>
      apiFetch(`/api/topics/${topicId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onMutate: () => setGenError(null),
    onSuccess: () => {
      invalidateWorkspace();
      showToast('Topic progress updated', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Unable to update topic status.');
    },
  });

  const generateNotesMutation = useMutation({
    mutationFn: ({ topicId, mode }: { topicId: number; mode: 'standard' | 'simplify' | 'expand' }) =>
      apiFetch(`/api/topics/${topicId}/generate-notes`, {
        method: 'POST',
        body: JSON.stringify({ mode }),
      }),
    onMutate: () => setGenError(null),
    onSuccess: () => {
      invalidateWorkspace();
      showToast('Study notes ready', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Failed to generate notes.');
    },
  });

  const generateFlashcardsMutation = useMutation({
    mutationFn: (topicId: number) =>
      apiFetch<{ flashcards: Array<{ id: number }> }>('/api/flashcards/generate', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(id),
          topicId,
          count: 5,
        }),
      }),
    onSuccess: (res, topicId) => {
      queryClient.invalidateQueries({ queryKey: ['flashcards'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      showToast(`Created ${res.flashcards.length} flashcards for this topic`, {
        variant: 'success',
      });
      navigate(`/flashcards?subjectId=${id}&topicId=${topicId}`);
    },
    onError: (err) => {
      showToast('Flashcard generation failed', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const editMaterialMutation = useMutation({
    mutationFn: (payload: NonNullable<typeof editingMaterial>) =>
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
    onMutate: () => setGenError(null),
    onSuccess: () => {
      setEditingMaterial(null);
      invalidateWorkspace();
      showToast('Study notes saved', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Unable to save note changes.');
    },
  });

  const deleteMaterialMutation = useMutation({
    mutationFn: (materialId: number) =>
      apiFetch(`/api/materials/${materialId}`, { method: 'DELETE' }),
    onMutate: () => setGenError(null),
    onSuccess: () => {
      setPendingDelete(null);
      invalidateWorkspace();
      showToast('Study note deleted', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Unable to delete study note.');
    },
  });

  const toggleSaveMutation = useMutation({
    mutationFn: (materialId: number) =>
      apiFetch(`/api/materials/${materialId}/toggle-save`, { method: 'POST' }),
    onMutate: () => setGenError(null),
    onSuccess: invalidateWorkspace,
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Unable to update bookmark.');
    },
  });

  const addUnitMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/subjects/${id}/units`, {
        method: 'POST',
        body: JSON.stringify({
          unitNumber: `Unit ${(data?.units.length || 0) + 1}`,
          title: unitTitle.trim(),
          topics: unitTopicsText
            .split('\n')
            .map((t) => t.trim())
            .filter(Boolean),
        }),
      }),
    onMutate: () => setGenError(null),
    onSuccess: () => {
      setUnitTitle('');
      setUnitTopicsText('');
      setShowAddUnit(false);
      invalidateWorkspace();
      showToast('Unit added to syllabus', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Unable to add syllabus unit.');
    },
  });

  const deleteUnitMutation = useMutation({
    mutationFn: (unitId: number) =>
      apiFetch(`/api/units/${unitId}`, { method: 'DELETE' }),
    onMutate: () => setGenError(null),
    onSuccess: (_res, deletedUnitId) => {
      if (selectedUnitId === deletedUnitId) {
        setSelectedUnitId(null);
        setSelectedTopicId(null);
      }
      setPendingDelete(null);
      invalidateWorkspace();
      showToast('Unit deleted', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Unable to delete unit.');
    },
  });

  const addTopicMutation = useMutation({
    mutationFn: ({ unitId, title }: { unitId: number; title: string }) =>
      apiFetch(`/api/units/${unitId}/topics`, {
        method: 'POST',
        body: JSON.stringify({ title }),
      }),
    onMutate: () => setGenError(null),
    onSuccess: () => {
      setNewTopicTitle('');
      setAddingTopicUnitId(null);
      invalidateWorkspace();
      showToast('Topic added', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Unable to add topic.');
    },
  });

  const deleteTopicMutation = useMutation({
    mutationFn: (topicId: number) =>
      apiFetch(`/api/topics/${topicId}`, { method: 'DELETE' }),
    onMutate: () => setGenError(null),
    onSuccess: (_res, deletedTopicId) => {
      if (selectedTopicId === deletedTopicId) setSelectedTopicId(null);
      setPendingDelete(null);
      invalidateWorkspace();
      showToast('Topic deleted', { variant: 'success' });
    },
    onError: (err) => {
      setGenError(err instanceof Error ? err.message : 'Unable to delete topic.');
    },
  });

  if (isLoading) {
    return (
      <div className="h-64 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525] animate-pulse" />
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-red-300 bg-red-50 p-6 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
        {error instanceof Error ? error.message : 'Subject workspace not found.'}
      </div>
    );
  }

  const units = data.units;
  const subjectQuestions = data.questions || [];
  const activeUnit =
    units.find((u) => u.id === selectedUnitId) || units[0] || null;
  const activeTopic =
    activeUnit?.topics.find((t) => t.id === selectedTopicId) ||
    activeUnit?.topics[0] ||
    null;

  const totalTopics = units.reduce((acc, u) => acc + u.totalTopics, 0);
  const completedTopics = units.reduce((acc, u) => acc + u.completedTopics, 0);
  const overallPct =
    totalTopics > 0 ? Math.round((completedTopics / totalTopics) * 100) : 0;

  const downloadNotes = (topic: TopicItem) => {
    if (!topic.studyMaterial) return;
    const m = topic.studyMaterial;
    const md = [
      `# ${data.subject.name} — ${topic.title}`,
      `\n## Simple Explanation\n${m.simpleExplanation}`,
      `\n## Detailed Explanation\n${m.detailedExplanation}`,
      `\n## Key Concepts\n${m.keyConcepts.map((c) => `- ${c}`).join('\n')}`,
      `\n## 2-Mark Exam Answer\n${m.answer2Marks}`,
      `\n## 5-Mark Exam Answer\n${m.answer5Marks}`,
      `\n## 10-Mark Exam Answer\n${m.answer10Marks}`,
      `\n## Revision Summary\n${m.revisionSummary}`,
    ].join('\n');
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${topic.title.replace(/\s+/g, '_').toLowerCase()}_notes.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Notes exported as Markdown', { variant: 'success' });
  };

  return (
    <div className="space-y-6">
      {/* Subject Header */}
      <div className="holo-surface rounded-2xl p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {data.subject.code || 'Subject Workspace'} · {units.length} units ·{' '}
              {completedTopics}/{totalTopics} topics completed
              {data.subject.examDate ? ` · Exam ${data.subject.examDate}` : ''}
            </p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
              {data.subject.name}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-base font-bold text-cyan-700 dark:text-cyan-300 tabular-nums mr-1">
              {data.subject.readinessPercentage ?? overallPct}% Ready
            </span>
            <Link
              to={`/roadmap?subjectId=${data.subject.id}`}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <span>Roadmap</span>
            </Link>
            <button
              type="button"
              onClick={() => setShowAddUnit((v) => !v)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Unit</span>
            </button>
            <Link
              to={`/flashcards?subjectId=${data.subject.id}`}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Flashcards</span>
            </Link>
            <Link
              to={`/exams?subjectId=${data.subject.id}`}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              <span>Mock Exam</span>
            </Link>
            <Link
              to={`/viva?subjectId=${data.subject.id}`}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Mic className="h-3.5 w-3.5" />
              <span>Viva</span>
            </Link>
            <Link
              to={`/tutor?subjectId=${data.subject.id}`}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 whitespace-nowrap"
            >
              <MessageSquareText className="h-3.5 w-3.5" />
              <span>Ask Doubt</span>
            </Link>
          </div>
        </div>

        {/* Workspace Sub-Navigation */}
        <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#070B14]">
            <button
              type="button"
              onClick={() => setWorkspaceTab('syllabus')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                workspaceTab === 'syllabus'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-violet-600 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Syllabus & Notes ({units.length} units)
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceTab('questions')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                workspaceTab === 'questions'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-violet-600 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Subject Questions ({subjectQuestions.length})
            </button>
          </div>
        </div>

        {showAddUnit && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (unitTitle.trim()) addUnitMutation.mutate();
            }}
            className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3"
          >
            <input
              type="text"
              required
              value={unitTitle}
              onChange={(e) => setUnitTitle(e.target.value)}
              placeholder="Unit Title (e.g. Dynamic Programming)"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
            <textarea
              rows={3}
              value={unitTopicsText}
              onChange={(e) => setUnitTopicsText(e.target.value)}
              placeholder="Enter topics (one per line)"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
            <button
              type="submit"
              disabled={addUnitMutation.isPending}
              className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
            >
              {addUnitMutation.isPending ? 'Saving Unit...' : 'Save Unit'}
            </button>
          </form>
        )}
      </div>

      {genError && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{genError}</span>
          </div>
          <button type="button" onClick={() => setGenError(null)} className="font-semibold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Edit Notes Modal */}
      <AnimatePresence>
        {editingMaterial && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18 }}
              className="max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0E1525] space-y-4 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Edit Study Notes & Model Answers
                </h2>
                <button
                  type="button"
                  onClick={() => setEditingMaterial(null)}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  Cancel
                </button>
              </div>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Simple Explanation
                  </label>
                  <textarea
                    rows={3}
                    value={editingMaterial.simpleExplanation}
                    onChange={(e) =>
                      setEditingMaterial({ ...editingMaterial, simpleExplanation: e.target.value })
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
                    value={editingMaterial.detailedExplanation}
                    onChange={(e) =>
                      setEditingMaterial({ ...editingMaterial, detailedExplanation: e.target.value })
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
                    value={editingMaterial.answer2Marks}
                    onChange={(e) =>
                      setEditingMaterial({ ...editingMaterial, answer2Marks: e.target.value })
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
                    value={editingMaterial.answer5Marks}
                    onChange={(e) =>
                      setEditingMaterial({ ...editingMaterial, answer5Marks: e.target.value })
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
                    value={editingMaterial.answer10Marks}
                    onChange={(e) =>
                      setEditingMaterial({ ...editingMaterial, answer10Marks: e.target.value })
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
                    value={editingMaterial.revisionSummary}
                    onChange={(e) =>
                      setEditingMaterial({ ...editingMaterial, revisionSummary: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMaterial(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={editMaterialMutation.isPending}
                  onClick={() => editMaterialMutation.mutate(editingMaterial)}
                  className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
                >
                  {editMaterialMutation.isPending ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {workspaceTab === 'questions' ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800/80 dark:bg-[#0E1525] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Practice Questions for {data.subject.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Questions generated in the Question Bank or Mock Exams for this subject.
              </p>
            </div>
            <Link
              to={`/questions?subjectId=${data.subject.id}`}
              className="rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-500"
            >
              Generate More Questions
            </Link>
          </div>
          {subjectQuestions.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No questions generated for this subject yet. Head to Question Bank or Mock Exams to create practice sets.
            </p>
          ) : (
            <div className="space-y-3">
              {subjectQuestions.map((q) => {
                const open = Boolean(revealedQuestions[q.id]);
                return (
                  <div
                    key={q.id}
                    className="rounded-xl border border-slate-200 p-4 dark:border-slate-800 space-y-2"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {q.questionType.replace('_', ' ')} · {q.difficulty} · {q.marks} marks
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {q.questionText}
                    </p>
                    {q.options?.length > 0 && (
                      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700 dark:text-slate-300">
                        {q.options.map((o, idx) => (
                          <li key={idx} className="rounded-lg bg-slate-50 px-3 py-1.5 dark:bg-[#070B14]">
                            {o}
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedQuestions((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                      }
                      className="inline-flex items-center gap-1 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{open ? 'Hide Answer' : 'Show Model Answer'}</span>
                    </button>
                    {open && (
                      <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700 dark:bg-[#070B14] dark:text-slate-300 space-y-1">
                        <p>
                          <span className="font-semibold">Answer: </span>
                          {q.correctAnswer}
                        </p>
                        {q.explanation && (
                          <p>
                            <span className="font-semibold">Explanation: </span>
                            {q.explanation}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : units.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0E1525]">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            This subject has no units yet. Add a unit above or upload its syllabus document to auto-populate units and topics.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Units & Topics Navigator */}
          <div className="lg:col-span-4 space-y-4">
            <div className="holo-surface rounded-2xl p-4 space-y-3">
              <h2 className="text-xs font-semibold text-slate-600 dark:text-slate-300 px-2">
                Units & Topics
              </h2>
              {units.map((unit) => {
                const isSelectedUnit = activeUnit?.id === unit.id;
                return (
                  <div key={unit.id} className="space-y-1">
                    <div className="flex items-start gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedUnitId(unit.id);
                          setSelectedTopicId(unit.topics[0]?.id || null);
                        }}
                        className={`flex-1 min-w-0 rounded-xl p-3 text-left transition-colors ${
                          isSelectedUnit
                            ? 'bg-cyan-600/10 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-200'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span>{unit.unitNumber}</span>
                          <span className="tabular-nums">{unit.completionPercentage}%</span>
                        </div>
                        <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {unit.title}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingDelete({ type: 'unit', id: unit.id, label: unit.title })
                        }
                        aria-label={`Delete ${unit.title}`}
                        className="mt-2 p-1.5 text-slate-400 hover:text-red-500 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {isSelectedUnit && (
                      <div className="pl-3 space-y-1">
                        {unit.topics.map((t) => (
                          <div key={t.id} className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setSelectedTopicId(t.id)}
                              className={`flex flex-1 min-w-0 items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                                activeTopic?.id === t.id
                                  ? 'bg-violet-600 text-white font-semibold'
                                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60'
                              }`}
                            >
                              <span className="truncate">{t.title}</span>
                              <span className="shrink-0 opacity-85 tabular-nums font-mono">
                                {t.mastery ? `${t.mastery.score}%` : t.status === 'completed' ? 'Done' : 'New'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPendingDelete({ type: 'topic', id: t.id, label: t.title })
                              }
                              aria-label={`Delete topic ${t.title}`}
                              className="p-1 text-slate-400 hover:text-red-500 shrink-0"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}

                        {addingTopicUnitId === unit.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (newTopicTitle.trim()) {
                                addTopicMutation.mutate({
                                  unitId: unit.id,
                                  title: newTopicTitle.trim(),
                                });
                              }
                            }}
                            className="flex items-center gap-1.5 pt-1"
                          >
                            <input
                              type="text"
                              value={newTopicTitle}
                              onChange={(e) => setNewTopicTitle(e.target.value)}
                              placeholder="New topic name..."
                              className="flex-1 min-w-0 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
                            />
                            <button
                              type="submit"
                              disabled={addTopicMutation.isPending}
                              className="rounded-md bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white"
                            >
                              Add
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setAddingTopicUnitId(unit.id);
                              setNewTopicTitle('');
                            }}
                            className="px-3 py-1 text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline"
                          >
                            + Add topic
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Topic Study Material & Exam Answers */}
          <div className="lg:col-span-8">
            {activeTopic ? (
              <div className="holo-surface rounded-2xl p-6 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {activeUnit?.unitNumber} · {activeTopic.chapterTitle}
                      {activeTopic.mastery
                        ? ` · ${activeTopic.mastery.stateLabel} (${activeTopic.mastery.score}%)`
                        : ''}
                    </p>
                    <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                      {activeTopic.title}
                    </h2>
                    {activeTopic.mastery?.evidenceSummary && (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {activeTopic.mastery.evidenceSummary}
                      </p>
                    )}
                    {activeTopic.subtopics.length > 0 && (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {activeTopic.subtopics.join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setDrawerTopicId(activeTopic.id)}
                      className="rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 whitespace-nowrap"
                    >
                      Open Topic Workspace
                    </button>
                    <select
                      value={activeTopic.status}
                      aria-label="Topic study status"
                      onChange={(e) =>
                        statusMutation.mutate({
                          topicId: activeTopic.id,
                          status: e.target.value,
                        })
                      }
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-[#070B14] dark:text-white"
                    >
                      <option value="not_started">Not Started</option>
                      <option value="in_progress">In Progress</option>
                      <option value="completed">Completed</option>
                      <option value="needs_revision">Needs Revision</option>
                    </select>
                  </div>
                </div>

                {!activeTopic.studyMaterial ? (
                  <div className="py-10 text-center space-y-4">
                    <Sparkles className="mx-auto h-9 w-9 text-violet-600 dark:text-violet-400" />
                    <div className="space-y-1">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                        Generate AI Study Notes & Exam Answers
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                        Builds simple & detailed explanations, definitions, examples, formulas, diagrams, and tailored 2, 5, and 10-mark answers.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={generateNotesMutation.isPending}
                      onClick={() =>
                        generateNotesMutation.mutate({
                          topicId: activeTopic.id,
                          mode: 'standard',
                        })
                      }
                      className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
                    >
                      {generateNotesMutation.isPending ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Generating Study Material...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" />
                          <span>Generate Study Material</span>
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#070B14]">
                        {[
                          { id: 'notes', label: 'Full Notes' },
                          { id: '2m', label: '2-Mark Answer' },
                          { id: '5m', label: '5-Mark Answer' },
                          { id: '10m', label: '10-Mark Answer' },
                        ].map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() =>
                              setAnswerMarksTab(tab.id as 'notes' | '2m' | '5m' | '10m')
                            }
                            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                              answerMarksTab === tab.id
                                ? 'bg-white text-slate-900 shadow-xs dark:bg-violet-600 dark:text-white'
                                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={generateNotesMutation.isPending}
                          onClick={() =>
                            generateNotesMutation.mutate({
                              topicId: activeTopic.id,
                              mode: 'simplify',
                            })
                          }
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          Simplify
                        </button>
                        <button
                          type="button"
                          disabled={generateNotesMutation.isPending}
                          onClick={() =>
                            generateNotesMutation.mutate({
                              topicId: activeTopic.id,
                              mode: 'expand',
                            })
                          }
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          Expand
                        </button>
                        <button
                          type="button"
                          disabled={generateNotesMutation.isPending}
                          onClick={() =>
                            generateNotesMutation.mutate({
                              topicId: activeTopic.id,
                              mode: 'standard',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              generateNotesMutation.isPending ? 'animate-spin' : ''
                            }`}
                          />
                          <span>Regenerate</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingMaterial({
                              id: activeTopic.studyMaterial!.id,
                              simpleExplanation: activeTopic.studyMaterial!.simpleExplanation,
                              detailedExplanation: activeTopic.studyMaterial!.detailedExplanation,
                              revisionSummary: activeTopic.studyMaterial!.revisionSummary,
                              answer2Marks: activeTopic.studyMaterial!.answer2Marks,
                              answer5Marks: activeTopic.studyMaterial!.answer5Marks,
                              answer10Marks: activeTopic.studyMaterial!.answer10Marks,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            toggleSaveMutation.mutate(activeTopic.studyMaterial!.id)
                          }
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                            activeTopic.studyMaterial.isSaved
                              ? 'border-violet-500 bg-violet-500/10 text-violet-600 dark:text-violet-300'
                              : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <Bookmark className="h-3.5 w-3.5" />
                          <span>{activeTopic.studyMaterial.isSaved ? 'Saved' : 'Save'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={generateFlashcardsMutation.isPending}
                          onClick={() => generateFlashcardsMutation.mutate(activeTopic.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          {generateFlashcardsMutation.isPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Layers className="h-3.5 w-3.5" />
                          )}
                          <span>Flashcards</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadNotes(activeTopic)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Export</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({
                              type: 'material',
                              id: activeTopic.studyMaterial!.id,
                              label: activeTopic.title,
                            })
                          }
                          aria-label="Delete study notes"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-500 hover:text-red-500 dark:border-slate-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {answerMarksTab === 'notes' && (
                      <div className="space-y-6 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1.5">
                            Simple Explanation
                          </h3>
                          <RichAcademicContent content={activeTopic.studyMaterial.simpleExplanation} />
                        </div>

                        <div>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1.5">
                            Detailed Academic Explanation
                          </h3>
                          <RichAcademicContent content={activeTopic.studyMaterial.detailedExplanation} />
                        </div>

                        {activeTopic.studyMaterial.definitions.length > 0 && (
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-2">
                              Important Definitions
                            </h3>
                            <dl className="space-y-2">
                              {activeTopic.studyMaterial.definitions.map((d, idx) => (
                                <div key={idx} className="rounded-lg bg-slate-50 p-3 dark:bg-[#070B14]">
                                  <dt className="font-semibold text-slate-900 dark:text-white">
                                    {d.term}
                                  </dt>
                                  <dd className="mt-0.5 text-slate-600 dark:text-slate-300">
                                    {d.definition}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        )}

                        {activeTopic.studyMaterial.keyConcepts.length > 0 && (
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1.5">
                              Key Concepts
                            </h3>
                            <ul className="list-disc pl-5 space-y-1">
                              {activeTopic.studyMaterial.keyConcepts.map((k, i) => (
                                <li key={i}>{k}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {activeTopic.studyMaterial.stepByStep.length > 0 && (
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1.5">
                              Step-by-Step Breakdown
                            </h3>
                            <ol className="list-decimal pl-5 space-y-1">
                              {activeTopic.studyMaterial.stepByStep.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {activeTopic.studyMaterial.formulas.length > 0 && (
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1.5">
                              Relevant Formulas / Syntax
                            </h3>
                            <div className="space-y-1.5">
                              {activeTopic.studyMaterial.formulas.map((f, i) => (
                                <pre
                                  key={i}
                                  className="rounded-lg bg-slate-100 px-3 py-2 font-mono text-xs text-slate-900 dark:bg-[#070B14] dark:text-violet-200 overflow-x-auto"
                                >
                                  {f}
                                </pre>
                              ))}
                            </div>
                          </div>
                        )}

                        {activeTopic.studyMaterial.realWorldExamples.length > 0 && (
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1.5">
                              Real-World Examples
                            </h3>
                            <ul className="list-disc pl-5 space-y-1">
                              {activeTopic.studyMaterial.realWorldExamples.map((ex, i) => (
                                <li key={i}>{ex}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {activeTopic.studyMaterial.diagramDescription && (
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1.5">
                              Diagram & Visual Guide
                            </h3>
                            <p className="rounded-lg bg-slate-50 p-3 dark:bg-[#070B14]">
                              {activeTopic.studyMaterial.diagramDescription}
                            </p>
                          </div>
                        )}

                        {(activeTopic.studyMaterial.advantages.length > 0 ||
                          activeTopic.studyMaterial.disadvantages.length > 0) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {activeTopic.studyMaterial.advantages.length > 0 && (
                              <div className="rounded-lg bg-slate-50 p-3 dark:bg-[#070B14]">
                                <h4 className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mb-1.5">
                                  Advantages
                                </h4>
                                <ul className="list-disc pl-4 space-y-1 text-xs">
                                  {activeTopic.studyMaterial.advantages.map((a, i) => (
                                    <li key={i}>{a}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {activeTopic.studyMaterial.disadvantages.length > 0 && (
                              <div className="rounded-lg bg-slate-50 p-3 dark:bg-[#070B14]">
                                <h4 className="text-xs font-semibold text-amber-600 dark:text-amber-400 mb-1.5">
                                  Limitations / Disadvantages
                                </h4>
                                <ul className="list-disc pl-4 space-y-1 text-xs">
                                  {activeTopic.studyMaterial.disadvantages.map((d, i) => (
                                    <li key={i}>{d}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-[#070B14]">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                            Quick Revision Summary
                          </h3>
                          <RichAcademicContent content={activeTopic.studyMaterial.revisionSummary} />
                        </div>
                      </div>
                    )}

                    {answerMarksTab === '2m' && (
                      <div className="rounded-xl bg-slate-50 p-5 dark:bg-[#070B14] space-y-2">
                        <p className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                          2-Mark Examination Answer (Concise & Keyword-Focused)
                        </p>
                        <RichAcademicContent content={activeTopic.studyMaterial.answer2Marks} />
                      </div>
                    )}

                    {answerMarksTab === '5m' && (
                      <div className="rounded-xl bg-slate-50 p-5 dark:bg-[#070B14] space-y-2">
                        <p className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                          5-Mark Examination Answer (Definition · Core Points · Example)
                        </p>
                        <RichAcademicContent content={activeTopic.studyMaterial.answer5Marks} />
                      </div>
                    )}

                    {answerMarksTab === '10m' && (
                      <div className="rounded-xl bg-slate-50 p-5 dark:bg-[#070B14] space-y-2">
                        <p className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                          10-Mark Comprehensive Examination Answer
                        </p>
                        <RichAcademicContent content={activeTopic.studyMaterial.answer10Marks} />
                      </div>
                    )}

                    <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/tutor?subjectId=${data.subject.id}&q=${encodeURIComponent(
                              `Explain "${activeTopic.title}" further and give an exam question example.`
                            )}`
                          )
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 hover:text-violet-500 dark:text-violet-400"
                      >
                        <MessageSquareText className="h-3.5 w-3.5" />
                        <span>Ask follow-up doubt about this topic</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0E1525]">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Select a topic on the left to study or generate notes.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.type === 'unit'
            ? 'Delete syllabus unit?'
            : pendingDelete?.type === 'topic'
              ? 'Delete topic?'
              : 'Delete study notes?'
        }
        description={
          pendingDelete
            ? pendingDelete.type === 'unit'
              ? `Remove "${pendingDelete.label}" and all of its topics and generated notes?`
              : pendingDelete.type === 'topic'
                ? `Remove "${pendingDelete.label}" and its generated study material?`
                : `Delete generated study notes for "${pendingDelete.label}"? You can regenerate them anytime.`
            : ''
        }
        confirmLabel="Delete"
        loading={
          deleteUnitMutation.isPending ||
          deleteTopicMutation.isPending ||
          deleteMaterialMutation.isPending
        }
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          if (pendingDelete.type === 'unit') deleteUnitMutation.mutate(pendingDelete.id);
          else if (pendingDelete.type === 'topic') deleteTopicMutation.mutate(pendingDelete.id);
          else deleteMaterialMutation.mutate(pendingDelete.id);
        }}
      />

      <TopicWorkspaceDrawer
        topicId={drawerTopicId}
        onClose={() => setDrawerTopicId(null)}
        onSelectTopic={(tid) => setDrawerTopicId(tid)}
      />
    </div>
  );
}

