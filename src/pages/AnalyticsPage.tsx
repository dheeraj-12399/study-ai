import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Info, RotateCcw } from 'lucide-react';
import { motion } from 'motion/react';
import { apiFetch } from '../lib/api';

interface ReadinessFactor {
  key: string;
  label: string;
  score: number;
  weightPct: number;
  detail: string;
}

interface AnalyticsPayload {
  readinessBreakdown?: {
    overallScore: number;
    hasSufficientData: boolean;
    disclaimer: string;
    factors: ReadinessFactor[];
  };
  topicMasterySummary?: {
    total: number;
    mastered: number;
    developing: number;
    studied: number;
    needsRevision: number;
    notStarted: number;
  };
  subjectBreakdown: Array<{
    id: number;
    name: string;
    code: string;
    totalTopics: number;
    completedTopics: number;
    needsRevision: number;
    openMistakes?: number;
    avgMasteryScore?: number;
    completionPercentage: number;
    readinessPercentage?: number;
  }>;
  weeklyActivity: Array<{
    date: string;
    label: string;
    minutes: number;
    tasksCompleted: number;
    focusCount?: number;
  }>;
  examHistory: Array<{
    id: number;
    title: string;
    scoreMarks: number;
    totalMarks: number;
    percentage: number;
    submittedAt: string;
  }>;
  revisionTopics: Array<{
    id: number;
    subjectId: number;
    title: string;
  }>;
  totalStudyMinutesCompleted: number;
  focusMinutesTotal?: number;
  flashcardStats?: {
    total: number;
    mastered: number;
    dueToday: number;
  };
  mistakeStats?: {
    total: number;
    open: number;
    resolved: number;
  };
}

export function AnalyticsPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['analytics'],
    queryFn: () => apiFetch<AnalyticsPayload>('/api/analytics'),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-24 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525] animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525] animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-red-300 bg-red-50 p-6 dark:border-red-900/60 dark:bg-red-950/30 flex items-center justify-between gap-4">
        <p className="text-sm text-red-700 dark:text-red-300">
          {error instanceof Error ? error.message : 'Unable to load analytics right now.'}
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
    );
  }

  const maxMinutes = Math.max(60, ...data.weeklyActivity.map((d) => d.minutes));
  const avgReadiness =
    data.readinessBreakdown?.overallScore ??
    (data.subjectBreakdown.length > 0
      ? Math.round(
          data.subjectBreakdown.reduce(
            (sum, s) => sum + (s.readinessPercentage ?? s.completionPercentage),
            0
          ) / data.subjectBreakdown.length
        )
      : 0);

  const mastery = data.topicMasterySummary;
  const masteryBuckets = mastery
    ? [
        { label: 'Mastered', count: mastery.mastered, color: 'bg-emerald-500' },
        { label: 'Developing Mastery', count: mastery.developing, color: 'bg-cyan-500' },
        { label: 'Studied (Quiz Pending)', count: mastery.studied, color: 'bg-violet-500' },
        { label: 'Needs Revision', count: mastery.needsRevision, color: 'bg-amber-500' },
        { label: 'Not Started', count: mastery.notStarted, color: 'bg-slate-400 dark:bg-slate-600' },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Progress &amp; Performance
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Metrics computed directly from verified topic mastery, planner tasks, focus sessions, flashcards, mistakes, and mock exams.
        </p>
      </div>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="holo-surface rounded-2xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Estimated Exam Readiness
          </p>
          <p className="mt-2 text-2xl font-bold text-cyan-600 dark:text-cyan-400 tabular-nums">
            {avgReadiness}%
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Across {data.subjectBreakdown.length} subjects
          </p>
        </div>

        <div className="holo-surface rounded-2xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Logged Study Time
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {data.totalStudyMinutesCompleted} min
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.focusMinutesTotal || 0} min from focus timer
          </p>
        </div>

        <div className="holo-surface rounded-2xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active Recall Flashcards
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {data.flashcardStats?.mastered || 0}/{data.flashcardStats?.total || 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.flashcardStats?.dueToday || 0} due for review today
          </p>
        </div>

        <div className="holo-surface rounded-2xl p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Mistake Resolution
          </p>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {data.mistakeStats?.resolved || 0}/{data.mistakeStats?.total || 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.mistakeStats?.open || 0} open mistakes to review
          </p>
        </div>
      </div>

      {/* Transparent Readiness Breakdown + Topic Mastery Distribution */}
      {(data.readinessBreakdown || mastery) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {data.readinessBreakdown && (
            <div className="lg:col-span-7 holo-surface rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Exam Readiness Breakdown
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Weighted preparation factors
                  </p>
                </div>
                <span className="text-lg font-bold text-cyan-600 dark:text-cyan-400 tabular-nums">
                  {data.readinessBreakdown.overallScore}%
                </span>
              </div>

              <div className="space-y-3">
                {data.readinessBreakdown.factors.map((factor) => (
                  <div key={factor.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {factor.label}{' '}
                        <span className="text-slate-400 font-normal">
                          ({factor.weightPct}% weight)
                        </span>
                      </span>
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                        {factor.score}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${factor.score}%` }}
                        transition={{ duration: 0.45, ease: 'easeOut' }}
                        className="h-full rounded-full bg-cyan-500"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {factor.detail}
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#070B14] dark:text-slate-400">
                <Info className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400 mt-0.5" />
                <span>{data.readinessBreakdown.disclaimer}</span>
              </div>
            </div>
          )}

          {mastery && (
            <div className="lg:col-span-5 holo-surface rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Topic Mastery Distribution
                </h2>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {mastery.total} topics
                </span>
              </div>

              {mastery.total === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Add syllabus topics to track verified mastery states.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    {masteryBuckets.map((b) =>
                      b.count > 0 ? (
                        <div
                          key={b.label}
                          style={{ width: `${(b.count / mastery.total) * 100}%` }}
                          className={b.color}
                          title={`${b.label}: ${b.count}`}
                        />
                      ) : null
                    )}
                  </div>

                  <div className="space-y-2 pt-1">
                    {masteryBuckets.map((b) => (
                      <div
                        key={b.label}
                        className="flex items-center justify-between text-xs"
                      >
                        <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                          <span className={`h-2.5 w-2.5 rounded-xs ${b.color}`} />
                          <span>{b.label}</span>
                        </span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                          {b.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 holo-surface rounded-2xl p-6">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white pb-3 border-b border-slate-200 dark:border-slate-800">
            Subject-Wise Preparation &amp; Readiness
          </h2>
          {data.subjectBreakdown.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
              No subjects recorded yet.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              {data.subjectBreakdown.map((s) => {
                const readiness = s.readinessPercentage ?? s.completionPercentage;
                return (
                  <div key={s.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <Link
                        to={`/subjects/${s.id}`}
                        className="font-semibold text-slate-900 dark:text-white hover:text-cyan-600 dark:hover:text-cyan-400 truncate"
                      >
                        {s.name}
                      </Link>
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {s.completedTopics}/{s.totalTopics} topics · {readiness}% ready
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${readiness}%` }}
                        transition={{ duration: 0.55, ease: 'easeOut' }}
                        className="h-full rounded-full bg-violet-600"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 holo-surface rounded-2xl p-6">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white pb-3 border-b border-slate-200 dark:border-slate-800">
            7-Day Study Activity (Minutes)
          </h2>
          <div className="mt-4 flex items-end justify-between gap-2 h-44">
            {data.weeklyActivity.map((day) => {
              const pct = Math.round((day.minutes / maxMinutes) * 100);
              return (
                <div
                  key={day.date}
                  className="flex-1 flex flex-col items-center justify-end h-full gap-1.5"
                >
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {day.minutes}
                  </span>
                  <div className="w-full max-w-[30px] flex-1 flex items-end rounded-md bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <motion.div
                      initial={{ height: 0 }}
                      animate={{ height: `${Math.max(4, pct)}%` }}
                      transition={{ duration: 0.45, ease: 'easeOut' }}
                      className="w-full bg-cyan-500 rounded-t-md"
                    />
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="holo-surface rounded-2xl p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Mock Examination Score History
            </h2>
            <Link
              to="/exams"
              className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline"
            >
              Take Mock Test
            </Link>
          </div>
          {data.examHistory.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
              Complete a mock exam to track performance trends.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
              {data.examHistory.map((ex) => (
                <div
                  key={ex.id}
                  className="py-3 flex items-center justify-between gap-2 text-sm"
                >
                  <span className="font-medium text-slate-900 dark:text-white truncate">
                    {ex.title}
                  </span>
                  <span className="font-mono text-xs font-semibold text-cyan-600 dark:text-cyan-400 tabular-nums shrink-0">
                    {ex.scoreMarks}/{ex.totalMarks} ({ex.percentage}%)
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="holo-surface rounded-2xl p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Revision Queue ({data.revisionTopics.length})
            </h2>
            <Link
              to="/mistakes"
              className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline"
            >
              Mistake Notebook
            </Link>
          </div>
          {data.revisionTopics.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
              No topics currently flagged for revision.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {data.revisionTopics.map((t) => (
                <li key={t.id} className="flex justify-between gap-2 text-sm">
                  <Link
                    to={`/subjects/${t.subjectId}?topicId=${t.id}`}
                    className="text-slate-800 dark:text-slate-200 hover:text-cyan-600 dark:hover:text-cyan-400 truncate"
                  >
                    {t.title}
                  </Link>
                  <span className="text-xs text-amber-600 dark:text-amber-400 shrink-0">
                    Review
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
