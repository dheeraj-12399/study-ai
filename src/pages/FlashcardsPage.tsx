import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  Eye,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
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

interface TopicItem {
  id: number;
  title: string;
  unitId: number;
}

interface FlashcardItem {
  id: number;
  subjectId: number;
  topicId: number | null;
  front: string;
  back: string;
  hint: string;
  cardType?: string;
  intervalDays?: number;
  masteryLevel: 'new' | 'learning' | 'mastered';
  reviewCount: number;
  nextReviewDate: string;
  createdAt: string;
}

type SrsRating = 'again' | 'hard' | 'good' | 'easy' | 'mastered';

function getLocalIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatCardTypeLabel(cardType?: string): string {
  const map: Record<string, string> = {
    concept: 'Concept',
    definition: 'Definition',
    formula: 'Formula',
    comparison: 'Comparison',
    code: 'Code / Syntax',
    exam_cue: 'Exam Cue',
  };
  if (!cardType) return 'Concept';
  return map[cardType] || cardType.replace(/_/g, ' ');
}

export function FlashcardsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSubject = searchParams.get('subjectId') || 'all';
  const initialTopic = searchParams.get('topicId') || '';

  const [subjectFilter, setSubjectFilter] = useState<string>(initialSubject);
  const [viewFilter, setViewFilter] = useState<'due' | 'all'>('due');
  const [genSubjectId, setGenSubjectId] = useState<string>(
    initialSubject !== 'all' ? initialSubject : ''
  );
  const [genTopicId, setGenTopicId] = useState<string>(initialTopic);
  const [genCount, setGenCount] = useState<number>(6);

  const [showAddForm, setShowAddForm] = useState(false);
  const [manualSubjectId, setManualSubjectId] = useState<string>('');
  const [manualFront, setManualFront] = useState('');
  const [manualBack, setManualBack] = useState('');
  const [manualHint, setManualHint] = useState('');

  const [studyIndex, setStudyIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [pendingDeleteCard, setPendingDeleteCard] = useState<FlashcardItem | null>(null);

  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const today = getLocalIsoDate();

  const { data: subjectsData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: SubjectItem[] }>('/api/subjects'),
  });

  const {
    data: cardsData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['flashcards'],
    queryFn: () => apiFetch<{ flashcards: FlashcardItem[] }>('/api/flashcards'),
  });

  const activeGenSubjectId = Number(genSubjectId) || 0;
  const { data: subjectDetailData } = useQuery({
    queryKey: ['subject', String(activeGenSubjectId)],
    queryFn: () =>
      apiFetch<{ units: Array<{ topics: TopicItem[] }> }>(`/api/subjects/${activeGenSubjectId}`),
    enabled: activeGenSubjectId > 0,
  });

  const subjectTopics = useMemo(
    () => (subjectDetailData?.units || []).flatMap((u) => u.topics || []),
    [subjectDetailData]
  );

  const subjectsList = subjectsData?.subjects || [];
  const allCards = cardsData?.flashcards || [];

  useEffect(() => {
    if (subjectsList.length > 0) {
      if (!genSubjectId) setGenSubjectId(String(subjectsList[0].id));
      if (!manualSubjectId) setManualSubjectId(String(subjectsList[0].id));
    }
  }, [subjectsList, genSubjectId, manualSubjectId]);

  const subjectNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const s of subjectsList) {
      map.set(s.id, s.code ? `${s.code} · ${s.name}` : s.name);
    }
    return map;
  }, [subjectsList]);

  const filteredCards = useMemo(() => {
    return allCards.filter((card) => {
      if (subjectFilter !== 'all' && card.subjectId !== Number(subjectFilter)) {
        return false;
      }
      if (viewFilter === 'due' && card.nextReviewDate > today) {
        return false;
      }
      return true;
    });
  }, [allCards, subjectFilter, viewFilter, today]);

  useEffect(() => {
    setStudyIndex(0);
    setFlipped(false);
    setShowHint(false);
  }, [subjectFilter, viewFilter]);

  const safeStudyIndex =
    filteredCards.length > 0 ? Math.min(studyIndex, filteredCards.length - 1) : 0;
  const currentCard = filteredCards[safeStudyIndex] || null;

  const dueCount = useMemo(
    () =>
      allCards.filter(
        (c) =>
          (subjectFilter === 'all' || c.subjectId === Number(subjectFilter)) &&
          c.nextReviewDate <= today
      ).length,
    [allCards, subjectFilter, today]
  );

  const masteredCount = useMemo(
    () =>
      allCards.filter(
        (c) =>
          (subjectFilter === 'all' || c.subjectId === Number(subjectFilter)) &&
          c.masteryLevel === 'mastered'
      ).length,
    [allCards, subjectFilter]
  );

  const generateMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ flashcards: FlashcardItem[] }>('/api/flashcards/generate', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(genSubjectId),
          topicId: genTopicId ? Number(genTopicId) : null,
          count: genCount,
        }),
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['flashcards'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      setViewFilter('due');
      setSubjectFilter(genSubjectId);
      setStudyIndex(0);
      setFlipped(false);
      showToast(`Generated ${res.flashcards.length} flashcards`, { variant: 'success' });
    },
    onError: (err: Error) => {
      showToast('Flashcard generation failed', {
        description: err.message,
        variant: 'error',
      });
    },
  });

  const createManualMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ flashcard: FlashcardItem }>('/api/flashcards', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(manualSubjectId),
          front: manualFront.trim(),
          back: manualBack.trim(),
          hint: manualHint.trim(),
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['flashcards'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      setManualFront('');
      setManualBack('');
      setManualHint('');
      setShowAddForm(false);
      showToast('Flashcard added to your deck', { variant: 'success' });
    },
    onError: (err: Error) => {
      showToast('Could not add flashcard', {
        description: err.message,
        variant: 'error',
      });
    },
  });

  const reviewMutation = useMutation({
    mutationFn: ({ id, rating }: { id: number; rating: SrsRating }) =>
      apiFetch<{ flashcard: FlashcardItem }>(`/api/flashcards/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating }),
      }),
    onSuccess: (res, variables) => {
      queryClient.invalidateQueries({ queryKey: ['flashcards'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      queryClient.invalidateQueries({ queryKey: ['roadmap'] });
      setFlipped(false);
      setShowHint(false);
      const nextDays = res.flashcard.intervalDays ?? 1;
      showToast(`Scheduled next review in ${nextDays} day${nextDays === 1 ? '' : 's'}`, {
        variant: 'info',
      });
      if (variables.rating === 'again' && filteredCards.length > 1) {
        setStudyIndex((i) => (i + 1) % filteredCards.length);
      }
    },
    onError: (err: Error) => {
      showToast('Review update failed', { description: err.message, variant: 'error' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/flashcards/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['flashcards'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      setPendingDeleteCard(null);
      showToast('Flashcard removed', { variant: 'success' });
    },
    onError: (err: Error) => {
      showToast('Failed to delete flashcard', {
        description: err.message,
        variant: 'error',
      });
    },
  });

  const handleSubjectFilterChange = (val: string) => {
    setSubjectFilter(val);
    if (val === 'all') {
      searchParams.delete('subjectId');
    } else {
      searchParams.set('subjectId', val);
      setGenSubjectId(val);
    }
    setSearchParams(searchParams, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Active Recall Flashcards
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Generate syllabus-grounded recall cards and schedule adaptive spaced repetition reviews.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0E1525] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Card</span>
          </button>
        </div>
      </div>

      {/* Summary & Filter Controls */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="holo-surface rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Due Today</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {dueCount}
          </p>
        </div>
        <div className="holo-surface rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Mastered Cards</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {masteredCount}
          </p>
        </div>
        <div className="holo-surface rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total in Deck</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {
              allCards.filter(
                (c) => subjectFilter === 'all' || c.subjectId === Number(subjectFilter)
              ).length
            }
          </p>
        </div>
      </div>

      {/* AI Flashcard Generator */}
      <section className="holo-surface rounded-xl p-5 space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Generate Flashcards from Syllabus
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select a subject and optional topic to build focused exam revision cards.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Subject
            </label>
            <select
              value={genSubjectId}
              onChange={(e) => {
                setGenSubjectId(e.target.value);
                setGenTopicId('');
              }}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              {subjectsList.length === 0 && <option value="">No subjects available</option>}
              {subjectsList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Topic (Optional)
            </label>
            <select
              value={genTopicId}
              onChange={(e) => setGenTopicId(e.target.value)}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="">Entire subject syllabus</option>
              {subjectTopics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Deck Size
            </label>
            <select
              value={genCount}
              onChange={(e) => setGenCount(Number(e.target.value))}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value={5}>5 flashcards</option>
              <option value={6}>6 flashcards</option>
              <option value={8}>8 flashcards</option>
              <option value={12}>12 flashcards</option>
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="button"
              disabled={!genSubjectId || generateMutation.isPending}
              onClick={() => generateMutation.mutate()}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60 whitespace-nowrap"
            >
              {generateMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>
                {generateMutation.isPending ? 'Generating...' : 'Generate Cards'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Manual Card Form */}
      <AnimatePresence>
        {showAddForm && (
          <motion.form
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualSubjectId || !manualFront.trim() || !manualBack.trim()) return;
              createManualMutation.mutate();
            }}
            className="holo-surface rounded-xl p-5 space-y-4"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Create Custom Flashcard
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Subject
                </label>
                <select
                  required
                  value={manualSubjectId}
                  onChange={(e) => setManualSubjectId(e.target.value)}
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
                  Hint (Optional)
                </label>
                <input
                  type="text"
                  value={manualHint}
                  onChange={(e) => setManualHint(e.target.value)}
                  placeholder="Short memory cue..."
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Prompt / Question (Front)
                </label>
                <textarea
                  required
                  rows={3}
                  value={manualFront}
                  onChange={(e) => setManualFront(e.target.value)}
                  placeholder="What is Dijkstra's algorithm time complexity?"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Answer / Key Formula (Back)
                </label>
                <textarea
                  required
                  rows={3}
                  value={manualBack}
                  onChange={(e) => setManualBack(e.target.value)}
                  placeholder="O((V + E) log V) using a binary min-heap..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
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
                disabled={createManualMutation.isPending}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
              >
                {createManualMutation.isPending && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Save Flashcard</span>
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800/70">
          <button
            type="button"
            onClick={() => setViewFilter('due')}
            className={`min-h-[34px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              viewFilter === 'due'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#0E1525] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Due Queue ({dueCount})
          </button>
          <button
            type="button"
            onClick={() => setViewFilter('all')}
            className={`min-h-[34px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              viewFilter === 'all'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#0E1525] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            All Cards
          </button>
        </div>

        <select
          aria-label="Filter flashcards by subject"
          value={subjectFilter}
          onChange={(e) => handleSubjectFilterChange(e.target.value)}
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

      {/* Loading / Error / Study Stage */}
      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525]" />
      ) : isError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-5 dark:border-red-900/50 dark:bg-red-950/30 flex items-center justify-between gap-4">
          <p className="text-sm text-red-700 dark:text-red-300">
            {error instanceof Error ? error.message : 'Unable to load flashcards.'}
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
      ) : currentCard ? (
        <section className="holo-surface rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {subjectNameMap.get(currentCard.subjectId) || 'Subject'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatCardTypeLabel(currentCard.cardType)}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{currentCard.masteryLevel}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Reviews: {currentCard.reviewCount} · Next in {currentCard.intervalDays ?? 1}d
              </span>
            </div>
            <span className="font-mono tabular-nums">
              Card {safeStudyIndex + 1} / {filteredCards.length}
            </span>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={`${currentCard.id}-${flipped ? 'back' : 'front'}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              onClick={() => setFlipped((f) => !f)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault();
                  setFlipped((f) => !f);
                }
              }}
              className="min-h-[210px] cursor-pointer rounded-xl border border-slate-200 bg-slate-50/70 p-6 flex flex-col justify-between transition-colors hover:border-cyan-400 dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-cyan-500/60 focus-visible:outline-2 focus-visible:outline-cyan-500"
            >
              <div className="text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                {flipped ? 'Model Answer' : 'Active Recall Prompt'}
              </div>
              <div className="my-4">
                <RichAcademicContent
                  content={flipped ? currentCard.back : currentCard.front}
                  className="text-base sm:text-lg font-medium text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Click or press Space to {flipped ? 'view prompt' : 'reveal answer'}</span>
                <RotateCw className="h-3.5 w-3.5" />
              </div>
            </motion.div>
          </AnimatePresence>

          {!flipped && currentCard.hint && (
            <div className="flex items-center justify-between gap-3">
              {showHint ? (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Hint: {currentCard.hint}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowHint(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-600 hover:underline dark:text-cyan-400"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>Show Hint</span>
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {!flipped ? (
              <button
                type="button"
                onClick={() => setFlipped(true)}
                className="min-h-[40px] rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white hover:bg-violet-500"
              >
                Reveal Answer
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={reviewMutation.isPending}
                  onClick={() =>
                    reviewMutation.mutate({ id: currentCard.id, rating: 'again' })
                  }
                  className="min-h-[40px] rounded-xl border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200 dark:hover:bg-red-950/70"
                >
                  Again (1d)
                </button>
                <button
                  type="button"
                  disabled={reviewMutation.isPending}
                  onClick={() =>
                    reviewMutation.mutate({ id: currentCard.id, rating: 'hard' })
                  }
                  className="min-h-[40px] rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-60 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70"
                >
                  Hard
                </button>
                <button
                  type="button"
                  disabled={reviewMutation.isPending}
                  onClick={() =>
                    reviewMutation.mutate({ id: currentCard.id, rating: 'good' })
                  }
                  className="min-h-[40px] rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
                >
                  Good
                </button>
                <button
                  type="button"
                  disabled={reviewMutation.isPending}
                  onClick={() =>
                    reviewMutation.mutate({ id: currentCard.id, rating: 'easy' })
                  }
                  className="min-h-[40px] rounded-xl bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
                >
                  Easy
                </button>
                <button
                  type="button"
                  disabled={reviewMutation.isPending}
                  onClick={() =>
                    reviewMutation.mutate({ id: currentCard.id, rating: 'mastered' })
                  }
                  className="min-h-[40px] rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  Mastered
                </button>
              </div>
            )}

            {filteredCards.length > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFlipped(false);
                    setShowHint(false);
                    setStudyIndex(
                      (i) => (i - 1 + filteredCards.length) % filteredCards.length
                    );
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipped(false);
                    setShowHint(false);
                    setStudyIndex((i) => (i + 1) % filteredCards.length);
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <div className="holo-surface rounded-xl p-8 text-center space-y-3">
          {viewFilter === 'due' && allCards.length > 0 ? (
            <>
              <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Due review queue cleared
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                All matching flashcards are scheduled for future spaced review.
              </p>
              <button
                type="button"
                onClick={() => setViewFilter('all')}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Browse All Flashcards
              </button>
            </>
          ) : (
            <>
              <Layers className="mx-auto h-8 w-8 text-slate-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                No flashcards in this view yet
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Use the generator above to turn your syllabus topics into active recall cards.
              </p>
            </>
          )}
        </div>
      )}

      {/* Deck List */}
      {filteredCards.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Deck Overview ({filteredCards.length})
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {filteredCards.map((card, idx) => (
              <div
                key={card.id}
                className="holo-surface rounded-xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate">
                      {subjectNameMap.get(card.subjectId) || 'Subject'} ·{' '}
                      {formatCardTypeLabel(card.cardType)} ·{' '}
                      <span className="capitalize">{card.masteryLevel}</span> · Next in{' '}
                      <span className="tabular-nums">{card.intervalDays ?? 1}d</span> (
                      <span className="tabular-nums">{card.nextReviewDate}</span>)
                    </span>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteCard(card)}
                      aria-label="Delete flashcard"
                      className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {card.front}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3">
                    {card.back}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setStudyIndex(idx);
                      setFlipped(false);
                      setShowHint(false);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
                  >
                    Study this card
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteCard)}
        title="Delete flashcard?"
        description="This flashcard and its spaced review history will be permanently deleted."
        confirmLabel="Delete Flashcard"
        loading={deleteMutation.isPending}
        onCancel={() => setPendingDeleteCard(null)}
        onConfirm={() => {
          if (pendingDeleteCard) {
            deleteMutation.mutate(pendingDeleteCard.id);
          }
        }}
      />
    </div>
  );
}
