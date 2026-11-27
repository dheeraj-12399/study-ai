import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  GitBranch,
  ListTree,
  Loader2,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { TopicWorkspaceDrawer } from '../components/TopicWorkspaceDrawer';

interface TopicMastery {
  score: number;
  state: 'not_started' | 'in_progress' | 'covered_unverified' | 'needs_revision' | 'mastered';
  stateLabel: string;
  hasSufficientData: boolean;
  evidenceSummary: string;
  isWeak: boolean;
  weakReason: string | null;
}

interface RoadmapTopic {
  id: number;
  subjectId: number;
  unitId: number;
  chapterTitle: string;
  title: string;
  subtopics: string[];
  status: string;
  studiedCompleted: boolean;
  estimatedMinutes: number;
  importanceScore: number;
  confidenceScore: number;
  prerequisitesJson: Array<{
    topicId: number | null;
    title: string;
    reason: string;
    isAiInferred?: boolean;
  }>;
  mastery: TopicMastery;
}

interface RoadmapUnit {
  id: number;
  unitNumber: string;
  title: string;
  topicsCount: number;
  studiedCount: number;
  masteredCount: number;
  avgMastery: number;
  checkpointUnlocked: boolean;
  topics: RoadmapTopic[];
}

interface RoadmapSubject {
  id: number;
  name: string;
  code: string;
  examDate: string | null;
  daysLeft: number | null;
  preparationPercentage: number;
  readinessPercentage: number;
  units: RoadmapUnit[];
}

interface RoadmapResponse {
  subjects: RoadmapSubject[];
  readiness: {
    globalScore: number;
    label: string;
    disclaimer: string;
  };
}

export function RoadmapPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedSubjectId, setSelectedSubjectId] = useState<number | null>(null);
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<'constellation' | 'list'>('constellation');
  const [searchTerm, setSearchTerm] = useState('');
  const [stateFilter, setStateFilter] = useState<string>('all');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['roadmap'],
    queryFn: () => apiFetch<RoadmapResponse>('/api/roadmap'),
  });

  const subjects = data?.subjects || [];

  useEffect(() => {
    const qSub = Number(searchParams.get('subjectId'));
    const qTopic = Number(searchParams.get('topicId'));
    if (qSub && subjects.some((s) => s.id === qSub)) {
      setSelectedSubjectId(qSub);
    } else if (subjects.length > 0 && !selectedSubjectId) {
      setSelectedSubjectId(subjects[0].id);
    }
    if (qTopic && qTopic > 0) {
      setSelectedTopicId(qTopic);
    }
  }, [subjects, searchParams, selectedSubjectId]);

  const activeSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || subjects[0] || null,
    [subjects, selectedSubjectId]
  );

  const filteredUnits = useMemo(() => {
    if (!activeSubject) return [];
    const q = searchTerm.trim().toLowerCase();
    return activeSubject.units
      .map((u) => {
        const topics = u.topics.filter((t) => {
          const matchesQuery =
            !q ||
            t.title.toLowerCase().includes(q) ||
            t.subtopics.some((st) => st.toLowerCase().includes(q));
          const matchesState =
            stateFilter === 'all' ||
            (stateFilter === 'weak' ? t.mastery.isWeak : t.mastery.state === stateFilter);
          return matchesQuery && matchesState;
        });
        return { ...u, topics };
      })
      .filter((u) => u.topics.length > 0);
  }, [activeSubject, searchTerm, stateFilter]);

  // Flatten nodes for the orbital constellation path
  const constellationNodes = useMemo(() => {
    const items: Array<
      | { kind: 'unit'; unit: RoadmapUnit; x: number; y: number }
      | { kind: 'topic'; topic: RoadmapTopic; unit: RoadmapUnit; x: number; y: number; index: number }
    > = [];
    let y = 70;
    let topicIdx = 0;

    for (const unit of filteredUnits) {
      items.push({ kind: 'unit', unit, x: 420, y });
      y += 95;
      for (const topic of unit.topics) {
        const waveOffset = Math.sin(topicIdx * 0.95) * 210;
        items.push({
          kind: 'topic',
          topic,
          unit,
          x: Math.round(420 + waveOffset),
          y,
          index: topicIdx,
        });
        topicIdx += 1;
        y += 108;
      }
      y += 30;
    }
    return { items, totalHeight: Math.max(360, y + 40) };
  }, [filteredUnits]);

  const handleCloseDrawer = () => {
    setSelectedTopicId(null);
    if (searchParams.has('topicId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('topicId');
      setSearchParams(next, { replace: true });
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-cyan-500" />
        <span>Building your academic roadmap...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="holo-surface p-6 text-center space-y-3">
        <p className="text-sm font-medium text-red-600 dark:text-red-400">
          Unable to load learning roadmap.
        </p>
        <button
          type="button"
          onClick={() => refetch()}
          className="rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500"
        >
          Retry
        </button>
      </div>
    );
  }

  if (subjects.length === 0) {
    return (
      <div className="holo-surface p-10 text-center space-y-4 max-w-xl mx-auto mt-8">
        <Compass className="h-10 w-10 text-cyan-600 dark:text-cyan-400 mx-auto" />
        <h1 className="text-xl font-bold font-display text-slate-900 dark:text-white">
          Your Academic Roadmap Starts With a Syllabus
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Upload a course syllabus or create a subject to generate an interactive constellation roadmap of units, milestones, and topic mastery.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <Link
            to="/syllabus-upload"
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-5 text-xs font-semibold text-white hover:bg-cyan-500"
          >
            <Upload className="h-4 w-4" />
            <span>Upload Syllabus</span>
          </Link>
          <Link
            to="/subjects"
            className="inline-flex min-h-[42px] items-center rounded-xl border border-slate-200 px-5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Manage Subjects
          </Link>
        </div>
      </div>
    );
  }

  const totalTopics = activeSubject?.units.reduce((acc, u) => acc + u.topicsCount, 0) || 0;
  const masteredTopics = activeSubject?.units.reduce((acc, u) => acc + u.masteredCount, 0) || 0;
  const studiedTopics = activeSubject?.units.reduce((acc, u) => acc + u.studiedCount, 0) || 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Interactive Learning Roadmap
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Select any topic node to open its integrated study workspace, verified mastery check, notes, tutor, and concept map.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setViewMode('constellation')}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              viewMode === 'constellation'
                ? 'bg-cyan-600 text-white dark:bg-cyan-500 dark:text-slate-950'
                : 'border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            <span>Constellation Path</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              viewMode === 'list'
                ? 'bg-cyan-600 text-white dark:bg-cyan-500 dark:text-slate-950'
                : 'border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <ListTree className="h-3.5 w-3.5" />
            <span>Structured Units</span>
          </button>
        </div>
      </div>

      {/* Subject Switcher + Filters */}
      <div className="holo-surface p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {subjects.map((subj) => {
              const active = activeSubject?.id === subj.id;
              return (
                <button
                  key={subj.id}
                  type="button"
                  onClick={() => setSelectedSubjectId(subj.id)}
                  className={`min-h-[40px] rounded-xl px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-cyan-500/20 dark:text-cyan-300 dark:border dark:border-cyan-500/40'
                      : 'border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {subj.name}
                  {subj.code ? ` (${subj.code})` : ''}
                </button>
              );
            })}
          </div>

          {activeSubject && (
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span>{totalTopics} topics</span>
              <span aria-hidden="true">·</span>
              <span>{studiedTopics} studied</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-cyan-700 dark:text-cyan-300">
                {masteredTopics} verified mastered
              </span>
              {activeSubject.daysLeft !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeSubject.daysLeft === 0
                      ? 'Exam today'
                      : `${activeSubject.daysLeft}d to exam`}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter topics or subtopics..."
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            aria-label="Filter by mastery state"
            className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          >
            <option value="all">All Mastery States</option>
            <option value="not_started">Not Started</option>
            <option value="covered_unverified">Studied (Needs Quiz)</option>
            <option value="needs_revision">Needs Revision</option>
            <option value="weak">Weak / Attention Needed</option>
            <option value="mastered">Verified Mastered</option>
          </select>
        </div>
      </div>

      {/* Empty filter result */}
      {filteredUnits.length === 0 ? (
        <div className="holo-surface p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          No syllabus topics match your current filter. Clear search or add units inside{' '}
          <Link to={`/subjects/${activeSubject?.id}`} className="text-cyan-600 dark:text-cyan-400 font-semibold hover:underline">
            {activeSubject?.name}
          </Link>
          .
        </div>
      ) : viewMode === 'constellation' ? (
        <div className="holo-surface p-4 sm:p-6 overflow-x-auto">
          <div
            className="relative mx-auto min-w-[720px] max-w-[840px]"
            style={{ height: `${constellationNodes.totalHeight}px` }}
          >
            {/* SVG Orbit Connections */}
            <svg
              width={840}
              height={constellationNodes.totalHeight}
              viewBox={`0 0 840 ${constellationNodes.totalHeight}`}
              className="pointer-events-none absolute inset-0"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="roadmap-cyan-path" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.35" />
                </linearGradient>
              </defs>
              {constellationNodes.items.map((node, idx) => {
                if (idx === 0) return null;
                const prev = constellationNodes.items[idx - 1];
                const midY = (prev.y + node.y) / 2;
                const d = `M ${prev.x} ${prev.y} C ${prev.x} ${midY}, ${node.x} ${midY}, ${node.x} ${node.y}`;
                return (
                  <path
                    key={`edge-${idx}`}
                    d={d}
                    fill="none"
                    stroke="url(#roadmap-cyan-path)"
                    strokeWidth={node.kind === 'unit' || prev.kind === 'unit' ? 2.5 : 2}
                    strokeDasharray={node.kind === 'topic' && node.topic.mastery.state === 'not_started' ? '5 5' : undefined}
                  />
                );
              })}
            </svg>

            {/* Interactive Nodes */}
            {constellationNodes.items.map((item) => {
              if (item.kind === 'unit') {
                const { unit, x, y } = item;
                return (
                  <div
                    key={`unit-${unit.id}`}
                    style={{ left: `${x}px`, top: `${y}px` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 z-10 w-[340px] rounded-2xl border border-cyan-500/35 bg-white/95 px-4 py-3 shadow-sm dark:bg-[#0B1528]/95"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cyan-700 dark:text-cyan-400">
                        {unit.unitNumber} Milestone
                      </span>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {unit.avgMastery}% mastery
                      </span>
                    </div>
                    <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white truncate">
                      {unit.title}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        {unit.studiedCount}/{unit.topicsCount} studied
                      </span>
                      <span>
                        {unit.checkpointUnlocked ? 'Checkpoint ready' : 'In progress'}
                      </span>
                    </div>
                  </div>
                );
              }

              const { topic, x, y } = item;
              const score = topic.mastery.score;
              const radius = 17;
              const circ = 2 * Math.PI * radius;
              const dashOffset = circ - (score / 100) * circ;
              const isMastered = topic.mastery.state === 'mastered';
              const isWeak = topic.mastery.isWeak;

              return (
                <button
                  key={`topic-${topic.id}`}
                  type="button"
                  onClick={() => setSelectedTopicId(topic.id)}
                  style={{ left: `${x}px`, top: `${y}px` }}
                  className={`group absolute -translate-x-1/2 -translate-y-1/2 z-10 flex w-[290px] items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-transform duration-150 hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-cyan-500 ${
                    selectedTopicId === topic.id
                      ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/60'
                      : isWeak
                        ? 'border-amber-300 bg-white dark:border-amber-500/35 dark:bg-[#0D1629]'
                        : 'border-slate-200 bg-white dark:border-cyan-500/20 dark:bg-[#0D1629]'
                  }`}
                >
                  {/* Mastery Ring */}
                  <div className="relative flex h-11 w-11 shrink-0 items-center justify-center">
                    <svg className="h-11 w-11 -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
                      <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3.5"
                        className="text-slate-200 dark:text-slate-800"
                      />
                      <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3.5"
                        strokeDasharray={circ}
                        strokeDashoffset={dashOffset}
                        strokeLinecap="round"
                        className={
                          isMastered
                            ? 'text-emerald-500'
                            : isWeak
                              ? 'text-amber-500'
                              : 'text-cyan-500'
                        }
                      />
                    </svg>
                    <span className="absolute text-[11px] font-bold font-mono text-slate-800 dark:text-slate-100 tabular-nums">
                      {score}%
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate group-hover:text-cyan-600 dark:group-hover:text-cyan-300">
                      {topic.title}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {isMastered ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                      ) : isWeak ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-cyan-500 shrink-0" />
                      )}
                      <span className="truncate">{topic.mastery.stateLabel}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredUnits.map((unit) => (
            <section key={unit.id} className="holo-surface p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs font-semibold text-cyan-700 dark:text-cyan-400">
                    {unit.unitNumber}
                  </p>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {unit.title}
                  </h2>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {unit.studiedCount}/{unit.topicsCount} studied · {unit.avgMastery}% unit mastery
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {unit.topics.map((topic) => (
                  <button
                    key={topic.id}
                    type="button"
                    onClick={() => setSelectedTopicId(topic.id)}
                    className="holo-surface-interactive p-4 text-left space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2">
                        {topic.title}
                      </p>
                      <span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300 tabular-nums shrink-0">
                        {topic.mastery.score}%
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {topic.mastery.stateLabel} · {topic.estimatedMinutes}m est.
                    </p>
                    {topic.prerequisitesJson?.length > 0 && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Prereq: {topic.prerequisitesJson.map((p) => p.title).join(', ')}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <TopicWorkspaceDrawer
        topicId={selectedTopicId}
        onClose={handleCloseDrawer}
        onSelectTopic={(nextId) => setSelectedTopicId(nextId)}
      />
    </div>
  );
}
