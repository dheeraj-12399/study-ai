import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  BookX,
  CalendarClock,
  Check,
  ClipboardCheck,
  Compass,
  FileArchive,
  Flame,
  Layers,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { apiFetch } from '../lib/api';
import { RichAcademicContent } from '../components/RichAcademicContent';

interface DashboardResponse {
  stats: {
    totalSubjects: number;
    overallCompletion: number;
    overallReadiness: number;
    streakDays: number;
    avgMockScore: number | null;
    submittedExamCount: number;
    totalTopics: number;
    completedTopics: number;
    masteredTopics?: number;
    focusMinutesToday: number;
    dueFlashcardsCount: number;
    openMistakesCount: number;
    needsRevisionCount: number;
    xpPoints?: number;
    gamificationEnabled?: boolean;
  };
  readiness?: {
    overallScore: number;
    label: string;
    disclaimer: string;
    factors: Array<{ name: string; score: number; weight: number; detail: string }>;
  };
  subjects: Array<{
    id: number;
    name: string;
    code: string;
    examDate: string | null;
    examName: string;
    daysLeft?: number | null;
    totalUnits: number;
    completedUnits: number;
    totalTopics: number;
    completedTopics: number;
    needsRevisionCount?: number;
    preparationPercentage: number;
    readinessPercentage?: number;
  }>;
  continueTopic: {
    id: number;
    subjectId: number;
    subjectName: string;
    title: string;
    status: string;
    mastery?: { score: number; stateLabel: string };
  } | null;
  todaysTasks: Array<{
    id: number;
    title: string;
    taskType: string;
    durationMinutes: number;
    completed: boolean;
  }>;
  recentExams: Array<{
    id: number;
    title: string;
    scoreMarks: number;
    totalMarks: number;
    percentage: number;
  }>;
  recentMessages: Array<{ id: number; role: string; content: string }>;
  weakTopics: Array<{
    id: number;
    subjectId: number;
    subjectName?: string;
    title: string;
    mastery?: { score: number; weakReason: string | null };
  }>;
  aiInsight?: {
    content: string;
    recommendedTopicId: number | null;
    recommendedSubjectId: number | null;
    recommendedPath: string;
    isAiGenerated: boolean;
    createdAt: string | null;
  };
  roadmapSummary?: {
    totalTopics: number;
    studiedTopics: number;
    masteredTopics: number;
    needsRevisionTopics: number;
  };
  activityFeed?: Array<{
    id: number;
    eventType: string;
    title: string;
    detail: string;
    createdAt: string;
  }>;
  recommendations: Array<{
    id: string;
    title: string;
    detail: string;
    to: string;
    cta: string;
    priority: 'high' | 'medium' | 'low';
  }>;
}

interface AnalyticsResponse {
  weeklyActivity: Array<{
    date: string;
    label: string;
    minutes: number;
    tasksCompleted: number;
  }>;
}

function getLocalDaysUntil(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (match) {
    const target = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
    return Math.round((target - todayMidnight) / 86_400_000);
  }
  return Math.ceil((new Date(dateStr).getTime() - Date.now()) / 86_400_000);
}

export function DashboardPage() {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [quickDoubt, setQuickDoubt] = useState('');
  const [taskError, setTaskError] = useState<string | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiFetch<DashboardResponse>('/api/dashboard'),
  });

  const { data: analyticsData } = useQuery({
    queryKey: ['analytics'],
    queryFn: () => apiFetch<AnalyticsResponse>('/api/analytics'),
  });

  const toggleTaskMutation = useMutation({
    mutationFn: (task: { id: number; completed: boolean }) =>
      apiFetch(`/api/planner/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed: !task.completed }),
      }),
    onMutate: () => setTaskError(null),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['analytics'] });
      queryClient.invalidateQueries({ queryKey: ['planner'] });
    },
    onError: (err) => {
      setTaskError(err instanceof Error ? err.message : 'Unable to update task.');
    },
  });

  const refreshAdviceMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/dashboard/ai-recommendation', {
        method: 'POST',
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      showToast('Updated personalized next-step advice', { variant: 'success' });
    },
    onError: (err) => {
      showToast('Could not refresh advice', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const smartRevisionMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ createdCount: number }>('/api/planner/smart-revision', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['planner'] });
      showToast(
        res.createdCount > 0
          ? `Added ${res.createdCount} revision session${res.createdCount === 1 ? '' : 's'} to your planner`
          : 'Your smart revision sessions are already scheduled',
        { variant: res.createdCount > 0 ? 'success' : 'info' }
      );
    },
    onError: (err) => {
      showToast('Could not schedule smart revision', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const handleQuickDoubtSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickDoubt.trim();
    if (!q) {
      navigate('/tutor');
      return;
    }
    navigate(`/tutor?q=${encodeURIComponent(q)}`);
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="h-48 holo-surface animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 holo-surface animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-red-300 bg-red-50 p-6 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300 flex items-center justify-between gap-4">
        <span>
          {error instanceof Error ? error.message : 'Unable to load dashboard data.'}
        </span>
        <button
          type="button"
          onClick={() => refetch()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 shrink-0"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const upcomingExams = data.subjects
    .filter((s) => s.examDate)
    .map((s) => ({
      ...s,
      daysLeft: s.daysLeft ?? getLocalDaysUntil(s.examDate!),
    }))
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const continueSubject =
    data.subjects.find((s) => s.preparationPercentage < 100) || data.subjects[0] || null;
  const continueTopic = data.continueTopic;

  const dailyGoal = profile?.dailyGoalMinutes || 120;
  const focusTodayPct = Math.min(
    100,
    Math.round((data.stats.focusMinutesToday / Math.max(1, dailyGoal)) * 100)
  );
  const revisionQueueTotal =
    data.stats.dueFlashcardsCount +
    data.stats.openMistakesCount +
    data.stats.needsRevisionCount;

  const weekly = analyticsData?.weeklyActivity || [];
  const maxMinutes = Math.max(60, ...weekly.map((d) => d.minutes));

  return (
    <div className="space-y-7">
      {/* Command Center Hero */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="holo-surface grid grid-cols-1 lg:grid-cols-12 gap-6 p-6 sm:p-8 items-stretch"
      >
        <div className="lg:col-span-7 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <p className="text-xs font-medium text-cyan-700 dark:text-cyan-400">
              {profile?.institution || profile?.university || 'Personal Academic Workspace'} ·{' '}
              {profile?.examType || 'Internal Examination'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold font-display tracking-tight text-slate-900 dark:text-white text-balance">
              Academic Command Center, {profile?.fullName?.split(' ')[0] || 'Scholar'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              Track verified topic mastery across your syllabus roadmap, analyze past paper trends, and simulate timed internal assessments.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {continueTopic ? (
              <Link
                to={`/roadmap?subjectId=${continueTopic.subjectId}&topicId=${continueTopic.id}`}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-5 text-sm font-semibold text-white hover:bg-cyan-500 transition-colors whitespace-nowrap"
              >
                <Compass className="h-4 w-4 shrink-0" />
                <span className="truncate max-w-[260px] sm:max-w-sm">
                  Continue: {continueTopic.title}
                </span>
              </Link>
            ) : continueSubject ? (
              <Link
                to={`/roadmap?subjectId=${continueSubject.id}`}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-5 text-sm font-semibold text-white hover:bg-cyan-500 transition-colors whitespace-nowrap"
              >
                <Compass className="h-4 w-4 shrink-0" />
                <span>Open Roadmap: {continueSubject.name}</span>
              </Link>
            ) : (
              <Link
                to="/syllabus-upload"
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-5 text-sm font-semibold text-white hover:bg-cyan-500 transition-colors whitespace-nowrap"
              >
                <Upload className="h-4 w-4 shrink-0" />
                <span>Upload Your Syllabus</span>
              </Link>
            )}
            <Link
              to="/tutor"
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-5 text-sm font-semibold text-slate-800 hover:bg-slate-100 dark:border-cyan-500/25 dark:bg-[#070E1D] dark:text-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <MessageSquareText className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <span>Open AI Tutor</span>
            </Link>
          </div>
        </div>

        <div className="lg:col-span-5 overflow-hidden rounded-xl border border-slate-200 dark:border-cyan-500/20 bg-slate-950 min-h-[190px]">
          <img
            src="/src/assets/images/hero_study_workspace_1795516889566.jpg"
            alt="StudyAI academic preparation workspace"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        </div>
      </motion.section>

      {/* Key Database-Backed Metrics */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: 0.04, ease: [0.16, 1, 0.3, 1] }}
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <Link to="/analytics" className="holo-surface-interactive p-5 block">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Estimated Readiness
          </p>
          <p className="mt-2 text-3xl font-bold font-display text-slate-900 dark:text-white tabular-nums">
            {data.stats.overallReadiness}%
          </p>
          <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-cyan-500 transition-all duration-300"
              style={{ width: `${data.stats.overallReadiness}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.stats.completedTopics}/{data.stats.totalTopics} topics · {data.stats.totalSubjects} subjects
          </p>
        </Link>

        <Link to="/planner" className="holo-surface-interactive p-5 block">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Today's Study Focus
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-3xl font-bold font-display text-slate-900 dark:text-white tabular-nums">
              {data.stats.focusMinutesToday}m
            </p>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              / {dailyGoal}m goal
            </span>
          </div>
          <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${focusTodayPct}%` }}
            />
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <Flame className="h-3.5 w-3.5 text-amber-500" />
            <span>
              {data.stats.streakDays} {data.stats.streakDays === 1 ? 'day' : 'days'} streak
            </span>
          </p>
        </Link>

        <Link to="/flashcards" className="holo-surface-interactive p-5 block">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Revision Queue
          </p>
          <p className="mt-2 text-3xl font-bold font-display text-slate-900 dark:text-white tabular-nums">
            {revisionQueueTotal}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.stats.dueFlashcardsCount} due cards · {data.stats.openMistakesCount} open mistakes
          </p>
        </Link>

        <Link to="/exams" className="holo-surface-interactive p-5 block">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Mock Exam Average
          </p>
          <p className="mt-2 text-3xl font-bold font-display text-slate-900 dark:text-white tabular-nums">
            {data.stats.avgMockScore !== null ? `${data.stats.avgMockScore}%` : '—'}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.stats.submittedExamCount} submitted mock exams
          </p>
        </Link>
      </motion.section>

      {/* Quick Actions */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Learning Roadmap', to: '/roadmap', icon: Compass },
          { label: 'Previous Papers', to: '/papers', icon: FileArchive },
          { label: 'Active Flashcards', to: '/flashcards', icon: Layers },
          { label: 'Mistake Bank', to: '/mistakes', icon: BookX },
          { label: 'Mock Exam', to: '/exams', icon: ClipboardCheck },
          { label: 'Study Plan', to: '/planner', icon: CalendarClock },
        ].map((action) => {
          const Icon = action.icon;
          return (
            <Link
              key={action.label}
              to={action.to}
              className="holo-surface-interactive flex items-center gap-2.5 px-4 py-3 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-cyan-600 dark:hover:text-cyan-300 whitespace-nowrap"
            >
              <Icon className="h-4 w-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">{action.label}</span>
            </Link>
          );
        })}
      </section>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 8 Cols */}
        <div className="lg:col-span-8 space-y-6">
          {/* AI "What Should I Study Next?" Insight Card */}
          {data.aiInsight && (
            <section className="holo-surface p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                      What Should I Study Next?
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {data.aiInsight.isAiGenerated
                        ? 'AI Mentor Recommendation based on your syllabus & performance'
                        : 'Priority Plan from your deadlines, mistakes, and weak topics'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={refreshAdviceMutation.isPending}
                  onClick={() => refreshAdviceMutation.mutate()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-cyan-500/25 dark:text-cyan-300 dark:hover:bg-slate-800"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      refreshAdviceMutation.isPending ? 'animate-spin' : ''
                    }`}
                  />
                  <span>Refresh Advice</span>
                </button>
              </div>
              <RichAcademicContent content={data.aiInsight.content} />
              {data.aiInsight.recommendedPath && (
                <div className="pt-1">
                  <Link
                    to={data.aiInsight.recommendedPath}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:underline"
                  >
                    <span>Go to Recommended Workspace</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </section>
          )}

          {/* Roadmap & Subjects Progress */}
          <div className="holo-surface p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Subjects &amp; Roadmap Progress
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {data.roadmapSummary
                    ? `${data.roadmapSummary.masteredTopics} verified mastered · ${data.roadmapSummary.studiedTopics}/${data.roadmapSummary.totalTopics} topics studied`
                    : 'Syllabus mastery and exam readiness per subject'}
                </p>
              </div>
              <Link
                to="/roadmap"
                className="text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
              >
                Open Roadmap
              </Link>
            </div>

            {data.subjects.length === 0 ? (
              <div className="mt-5 grid grid-cols-1 md:grid-cols-12 gap-6 items-center py-4">
                <div className="md:col-span-5 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
                  <img
                    src="/src/assets/images/empty_syllabus_preview_1795516889008.jpg"
                    alt="Upload your syllabus to start"
                    referrerPolicy="no-referrer"
                    className="w-full h-44 object-cover"
                  />
                </div>
                <div className="md:col-span-7 space-y-3">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    No subjects structured yet
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Upload your course syllabus PDF, DOCX, photo, or paste curriculum text to unlock your constellation roadmap, notes, and mock tests.
                  </p>
                  <Link
                    to="/syllabus-upload"
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload First Syllabus</span>
                  </Link>
                </div>
              </div>
            ) : (
              <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
                {data.subjects.map((s) => {
                  const pct = s.readinessPercentage ?? s.preparationPercentage;
                  return (
                    <div
                      key={s.id}
                      className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <BookOpen className="h-4 w-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {s.name}
                          </h3>
                          {s.code && (
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              · {s.code}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {s.completedUnits}/{s.totalUnits} units · {s.completedTopics}/{s.totalTopics} topics studied
                        </p>
                        <div className="mt-2 h-1.5 max-w-sm rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-cyan-500 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-right tabular-nums">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white">
                            {pct}%
                          </span>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">readiness</p>
                        </div>
                        <Link
                          to={`/subjects/${s.id}`}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <span>Workspace</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Weekly Study Activity & Weak Topics / Revision Queue */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="holo-surface p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Weekly Study Activity
                </h2>
                <Link
                  to="/analytics"
                  className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline"
                >
                  Details
                </Link>
              </div>
              <div className="flex items-end justify-between gap-2 h-36 pt-2">
                {weekly.map((day) => {
                  const pct = Math.round((day.minutes / maxMinutes) * 100);
                  return (
                    <div
                      key={day.date}
                      className="flex-1 flex flex-col items-center justify-end h-full gap-1.5"
                    >
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {day.minutes > 0 ? `${day.minutes}m` : '0'}
                      </span>
                      <div className="w-full max-w-[28px] flex-1 flex items-end bg-slate-100 dark:bg-slate-800/70 rounded-md overflow-hidden">
                        <div
                          className="w-full bg-cyan-500 rounded-t-md transition-all duration-300"
                          style={{ height: `${Math.max(4, pct)}%` }}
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

            <div className="holo-surface p-6 flex flex-col justify-between space-y-4">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Weak Topics &amp; Revision Queue
                  </h2>
                  <Link
                    to="/analytics"
                    className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline"
                  >
                    Breakdown
                  </Link>
                </div>

                {data.weakTopics.length === 0 && revisionQueueTotal === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                    Topics flagged as "Needs Revision" or with missed quiz/exam items will appear here with exact reasons.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {data.stats.dueFlashcardsCount > 0 && (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <Link
                          to="/flashcards"
                          className="font-medium text-slate-800 hover:text-cyan-600 dark:text-slate-200 dark:hover:text-cyan-400"
                        >
                          Due Flashcards ({data.stats.dueFlashcardsCount})
                        </Link>
                        <span className="text-cyan-700 dark:text-cyan-300">Spaced Recall</span>
                      </div>
                    )}
                    {data.stats.openMistakesCount > 0 && (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <Link
                          to="/mistakes"
                          className="font-medium text-slate-800 hover:text-cyan-600 dark:text-slate-200 dark:hover:text-cyan-400"
                        >
                          Open Mistakes ({data.stats.openMistakesCount})
                        </Link>
                        <span className="text-amber-600 dark:text-amber-400">Error Drill</span>
                      </div>
                    )}
                    {data.weakTopics.slice(0, 4).map((t) => (
                      <div key={t.id} className="space-y-0.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <Link
                            to={`/roadmap?subjectId=${t.subjectId}&topicId=${t.id}`}
                            className="font-medium text-slate-800 dark:text-slate-200 hover:text-cyan-600 dark:hover:text-cyan-400 truncate"
                          >
                            {t.title}
                          </Link>
                          <span className="font-mono text-amber-600 dark:text-amber-400 shrink-0 tabular-nums">
                            {t.mastery?.score ?? 0}%
                          </span>
                        </div>
                        {t.mastery?.weakReason && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {t.mastery.weakReason}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {revisionQueueTotal > 0 && (
                <button
                  type="button"
                  disabled={smartRevisionMutation.isPending}
                  onClick={() => smartRevisionMutation.mutate()}
                  className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 dark:border-cyan-500/25 dark:bg-[#070E1D] dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {smartRevisionMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CalendarClock className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                  )}
                  <span>Schedule Revision in Planner</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right 4 Cols */}
        <div className="lg:col-span-4 space-y-6">
          {/* Upcoming Examinations */}
          <div className="holo-surface p-6">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white pb-3 border-b border-slate-200 dark:border-slate-800">
              Upcoming Examinations
            </h2>
            {upcomingExams.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                Set an exam date on any subject or in the Exam Calendar to track countdowns.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                {upcomingExams.slice(0, 4).map((ex) => (
                  <div key={ex.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {ex.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {ex.examName} · {ex.examDate}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-semibold text-cyan-700 dark:text-cyan-400 tabular-nums">
                        {ex.daysLeft >= 0 ? `${ex.daysLeft}d left` : 'Completed'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {ex.readinessPercentage ?? ex.preparationPercentage}% ready
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Today's Study Missions */}
          <div className="holo-surface p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Today's Study Missions
              </h2>
              <Link
                to="/planner"
                className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline"
              >
                Open planner
              </Link>
            </div>
            {taskError && (
              <p
                role="alert"
                className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                {taskError}
              </p>
            )}
            {data.todaysTasks.length === 0 ? (
              <div className="mt-4 space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No missions scheduled for today yet.
                </p>
                <Link
                  to="/planner"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline"
                >
                  <span>Build weighted study plan</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                {data.todaysTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => toggleTaskMutation.mutate(task)}
                    className="flex w-full items-start gap-3 rounded-lg p-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        task.completed
                          ? 'border-cyan-600 bg-cyan-600 text-white'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {task.completed && <Check className="h-3 w-3" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium truncate ${
                          task.completed
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {task.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {task.taskType} · {task.durationMinutes} min
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Recent Activity Feed */}
          {data.activityFeed && data.activityFeed.length > 0 && (
            <div className="holo-surface p-6">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <Activity className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Recent Activity
                </h2>
              </div>
              <div className="mt-3 space-y-3">
                {data.activityFeed.slice(0, 5).map((log) => (
                  <div key={log.id} className="text-xs space-y-0.5">
                    <p className="font-medium text-slate-800 dark:text-slate-200">
                      {log.title}
                    </p>
                    {log.detail && (
                      <p className="text-slate-500 dark:text-slate-400">{log.detail}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick AI Tutor Doubt */}
          <div className="holo-surface p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <MessageSquareText className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Quick Tutor Doubt
                </h2>
              </div>
              <Link
                to="/tutor"
                className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline"
              >
                Full chat
              </Link>
            </div>
            <form onSubmit={handleQuickDoubtSubmit} className="mt-4 flex gap-2">
              <input
                type="text"
                value={quickDoubt}
                onChange={(e) => setQuickDoubt(e.target.value)}
                placeholder="Ask any concept or problem..."
                className="min-h-[40px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
              />
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-cyan-600 px-3.5 text-xs font-semibold text-white hover:bg-cyan-500 whitespace-nowrap"
              >
                Ask
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
