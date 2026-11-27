import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  CalendarClock,
  Check,
  Clock,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface StudyTask {
  id: number;
  subjectId: number | null;
  topicId?: number | null;
  title: string;
  taskType: string;
  scheduledDate: string;
  durationMinutes: number;
  priority: string;
  priorityScore?: number;
  priorityReason?: string;
  completed: boolean;
}

interface PreviewTask {
  subjectId: number | null;
  topicId: number | null;
  title: string;
  taskType: 'study' | 'revision' | 'practice' | 'break';
  scheduledDate: string;
  durationMinutes: number;
  priority: 'high' | 'medium' | 'low';
  priorityScore: number;
  priorityReason: string;
}

interface ExamScheduleEvent {
  id: number;
  subjectId: number | null;
  title: string;
  examType: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  location: string;
  syllabusScope: string;
}

interface AvailabilityDay {
  day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  availableMinutes: number;
  preferredSlot: 'morning' | 'afternoon' | 'evening' | 'night' | 'flexible';
}

function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function PlannerPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [activeView, setActiveView] = useState<'schedule' | 'calendar' | 'availability'>('schedule');
  const [calendarMode, setCalendarMode] = useState<'upcoming' | 'month' | 'week' | 'day'>('upcoming');

  // Smart weighted plan preview wizard
  const [daysCount, setDaysCount] = useState(7);
  const [includeRevision, setIncludeRevision] = useState(true);
  const [includePractice, setIncludePractice] = useState(true);
  const [replaceFutureIncomplete, setReplaceFutureIncomplete] = useState(false);
  const [previewTasks, setPreviewTasks] = useState<PreviewTask[] | null>(null);
  const [existingFutureCount, setExistingFutureCount] = useState(0);

  // Manual task creation
  const [newTitle, setNewTitle] = useState('');
  const [newSubjectId, setNewSubjectId] = useState('');
  const [newDate, setNewDate] = useState(getTodayLocalIso);
  const [newMinutes, setNewMinutes] = useState(45);
  const [newType, setNewType] = useState<'study' | 'revision' | 'practice' | 'break'>('study');
  const [pendingDeleteTask, setPendingDeleteTask] = useState<{ id: number; title: string } | null>(null);

  // Active Study Session Timer (tracks active running time excluding paused intervals)
  const [activeTask, setActiveTask] = useState<StudyTask | null>(null);
  const [sessionElapsedSec, setSessionElapsedSec] = useState(0);
  const [sessionRunning, setSessionRunning] = useState(false);

  // Exam Calendar creation form
  const [calTitle, setCalTitle] = useState('');
  const [calSubjectId, setCalSubjectId] = useState('');
  const [calType, setCalType] = useState('internal_exam');
  const [calDate, setCalDate] = useState(getTodayLocalIso);
  const [calTime, setCalTime] = useState('09:30');
  const [calDuration, setCalDuration] = useState(90);
  const [calScope, setCalScope] = useState('');

  // Availability draft
  const [weeklyDays, setWeeklyDays] = useState<AvailabilityDay[]>([]);
  const [prefSessionMin, setPrefSessionMin] = useState(45);
  const [breakMin, setBreakMin] = useState(10);

  const { data, isLoading, error: plannerError, refetch } = useQuery({
    queryKey: ['planner'],
    queryFn: () => apiFetch<{ tasks: StudyTask[] }>('/api/planner'),
  });

  const { data: subjectsData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: Array<{ id: number; name: string }> }>('/api/subjects'),
  });

  const { data: calendarData } = useQuery({
    queryKey: ['exam-calendar'],
    queryFn: () =>
      apiFetch<{ schedules: ExamScheduleEvent[]; subjects: Array<{ id: number; name: string }> }>(
        '/api/calendar/exams'
      ),
  });

  const { data: availData } = useQuery({
    queryKey: ['availability'],
    queryFn: () =>
      apiFetch<{
        availability: {
          weeklyDaysJson: AvailabilityDay[];
          preferredSessionMinutes: number;
          breakMinutes: number;
        };
      }>('/api/availability'),
  });

  useEffect(() => {
    if (availData?.availability && weeklyDays.length === 0) {
      setWeeklyDays(availData.availability.weeklyDaysJson || []);
      setPrefSessionMin(availData.availability.preferredSessionMinutes || 45);
      setBreakMin(availData.availability.breakMinutes || 10);
    }
  }, [availData, weeklyDays.length]);

  useEffect(() => {
    if (!sessionRunning || !activeTask) return;
    const id = setInterval(() => {
      setSessionElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [sessionRunning, activeTask]);

  const invalidatePlanner = () => {
    queryClient.invalidateQueries({ queryKey: ['planner'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['analytics'] });
  };

  const smartPreviewMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ previewTasks: PreviewTask[]; existingFutureIncomplete: number }>(
        '/api/planner/smart-preview',
        {
          method: 'POST',
          body: JSON.stringify({ daysCount, includeRevision, includePractice }),
        }
      ),
    onSuccess: (res) => {
      setPreviewTasks(res.previewTasks);
      setExistingFutureCount(res.existingFutureIncomplete);
    },
    onError: (err) => {
      showToast('Unable to preview smart plan', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const smartApplyMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/planner/smart-apply', {
        method: 'POST',
        body: JSON.stringify({
          replaceFutureIncomplete,
          tasks: previewTasks || [],
        }),
      }),
    onSuccess: () => {
      setPreviewTasks(null);
      invalidatePlanner();
      showToast('Weighted study schedule applied', { variant: 'success' });
    },
    onError: (err) => {
      showToast('Failed to save smart schedule', {
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });

  const replanMissedMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ rescheduledCount: number }>('/api/planner/replan-missed', { method: 'POST' }),
    onSuccess: (res) => {
      invalidatePlanner();
      showToast(
        res.rescheduledCount > 0
          ? `Rescheduled ${res.rescheduledCount} overdue task${res.rescheduledCount === 1 ? '' : 's'}`
          : 'No overdue incomplete tasks found',
        { variant: res.rescheduledCount > 0 ? 'success' : 'info' }
      );
    },
  });

  const completeSessionMutation = useMutation({
    mutationFn: (markDone: boolean) => {
      const mins = Math.max(1, Math.round(sessionElapsedSec / 60));
      return apiFetch('/api/study-sessions/complete', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: activeTask?.subjectId ?? null,
          topicId: activeTask?.topicId ?? null,
          taskId: activeTask?.id ?? null,
          title: activeTask?.title || 'Study Session',
          durationMinutes: mins,
          markTaskCompleted: markDone,
        }),
      });
    },
    onSuccess: () => {
      setSessionRunning(false);
      setActiveTask(null);
      setSessionElapsedSec(0);
      invalidatePlanner();
      showToast('Logged study session', { variant: 'success' });
    },
  });

  const createTaskMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/planner/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          subjectId: newSubjectId ? Number(newSubjectId) : null,
          scheduledDate: newDate,
          durationMinutes: newMinutes,
          taskType: newType,
        }),
      }),
    onSuccess: () => {
      setNewTitle('');
      invalidatePlanner();
      showToast('Study session added', { variant: 'success' });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (task: StudyTask) =>
      apiFetch(`/api/planner/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed: !task.completed }),
      }),
    onSuccess: invalidatePlanner,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/planner/tasks/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setPendingDeleteTask(null);
      invalidatePlanner();
      showToast('Study task deleted', { variant: 'success' });
    },
  });

  const saveAvailabilityMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/availability', {
        method: 'PUT',
        body: JSON.stringify({
          weeklyDaysJson: weeklyDays,
          preferredSessionMinutes: prefSessionMin,
          breakMinutes: breakMin,
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['availability'] });
      showToast('Weekly availability saved', { variant: 'success' });
    },
  });

  const createExamEventMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/calendar/exams', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: calSubjectId ? Number(calSubjectId) : null,
          title: calTitle.trim(),
          examType: calType,
          examDate: calDate,
          startTime: calTime,
          durationMinutes: calDuration,
          syllabusScope: calScope.trim(),
        }),
      }),
    onSuccess: () => {
      setCalTitle('');
      setCalScope('');
      queryClient.invalidateQueries({ queryKey: ['exam-calendar'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      showToast('Exam event added to calendar', { variant: 'success' });
    },
  });

  const deleteExamEventMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/calendar/exams/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['exam-calendar'] });
      showToast('Exam event removed', { variant: 'success' });
    },
  });

  const tasks = data?.tasks || [];
  const todayIso = getTodayLocalIso();
  const overdueCount = tasks.filter((t) => !t.completed && t.scheduledDate < todayIso).length;

  const grouped = useMemo(
    () =>
      tasks.reduce<Record<string, StudyTask[]>>((acc, t) => {
        acc[t.scheduledDate] = acc[t.scheduledDate] || [];
        acc[t.scheduledDate].push(t);
        return acc;
      }, {}),
    [tasks]
  );

  const schedules = calendarData?.schedules || [];
  const filteredSchedules = useMemo(() => {
    if (calendarMode === 'day') return schedules.filter((s) => s.examDate === todayIso);
    if (calendarMode === 'week') {
      const endWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      return schedules.filter((s) => s.examDate >= todayIso && s.examDate <= endWeek);
    }
    return schedules;
  }, [schedules, calendarMode, todayIso]);

  const elapsedLabel = `${String(Math.floor(sessionElapsedSec / 60)).padStart(2, '0')}:${String(
    sessionElapsedSec % 60
  ).padStart(2, '0')}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
            Smart Study Planner &amp; Exam Calendar
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Generate weighted schedules from your weekly availability, exam countdowns, weak topics, and open mistakes.
          </p>
        </div>

        <div className="flex items-center gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-[#0D1629]">
          {[
            { id: 'schedule', label: 'Study Plan', icon: CalendarClock },
            { id: 'calendar', label: 'Exam Calendar', icon: Calendar },
            { id: 'availability', label: 'Availability', icon: SlidersHorizontal },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveView(tab.id as typeof activeView)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeView === tab.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-cyan-500/20 dark:text-cyan-300'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Study Session Bar */}
      {activeTask && (
        <div className="holo-surface flex flex-wrap items-center justify-between gap-4 p-4 border-cyan-500/40">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-cyan-700 dark:text-cyan-400">
              Active Study Session
            </p>
            <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {activeTask.title}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-lg font-bold text-cyan-700 dark:text-cyan-300 tabular-nums">
              {elapsedLabel}
            </span>
            <button
              type="button"
              onClick={() => setSessionRunning((r) => !r)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 text-xs font-semibold text-white hover:bg-cyan-500"
            >
              {sessionRunning ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{sessionRunning ? 'Pause' : 'Resume'}</span>
            </button>
            <button
              type="button"
              disabled={completeSessionMutation.isPending}
              onClick={() => completeSessionMutation.mutate(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Log &amp; Complete</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSessionRunning(false);
                setActiveTask(null);
              }}
              className="min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {activeView === 'schedule' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-6">
            {/* Smart Weighted Plan Wizard */}
            <div className="holo-surface p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Weighted Plan Generator
                </h2>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Plan Horizon (days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={14}
                  value={daysCount}
                  onChange={(e) => setDaysCount(Number(e.target.value))}
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 tabular-nums dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={includeRevision}
                  onChange={(e) => setIncludeRevision(e.target.checked)}
                />
                <span>Prioritize weak &amp; due revision topics</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={includePractice}
                  onChange={(e) => setIncludePractice(e.target.checked)}
                />
                <span>Schedule practice for studied topics</span>
              </label>

              <button
                type="button"
                disabled={smartPreviewMutation.isPending}
                onClick={() => smartPreviewMutation.mutate()}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
              >
                {smartPreviewMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CalendarClock className="h-4 w-4" />
                )}
                <span>Preview Weighted Plan</span>
              </button>

              {overdueCount > 0 && (
                <button
                  type="button"
                  disabled={replanMissedMutation.isPending}
                  onClick={() => replanMissedMutation.mutate()}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/10 px-4 text-xs font-semibold text-amber-700 dark:text-amber-300"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Reschedule {overdueCount} Overdue Task{overdueCount === 1 ? '' : 's'}</span>
                </button>
              )}
            </div>

            {/* Manual Add Task */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newTitle.trim()) createTaskMutation.mutate();
              }}
              className="holo-surface p-5 space-y-3"
            >
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Add Custom Study Session
              </h2>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Session title"
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
              />
              <select
                value={newSubjectId}
                aria-label="Subject for study session"
                onChange={(e) => setNewSubjectId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
              >
                <option value="">General (No specific subject)</option>
                {(subjectsData?.subjects || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
                />
                <input
                  type="number"
                  min={10}
                  max={240}
                  value={newMinutes}
                  onChange={(e) => setNewMinutes(Number(e.target.value))}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 tabular-nums dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
                />
              </div>
              <select
                value={newType}
                onChange={(e) =>
                  setNewType(e.target.value as 'study' | 'revision' | 'practice' | 'break')
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-800 dark:bg-[#070E1D] dark:text-white"
              >
                <option value="study">Study</option>
                <option value="revision">Revision</option>
                <option value="practice">Practice</option>
                <option value="break">Break</option>
              </select>
              <button
                type="submit"
                disabled={createTaskMutation.isPending}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Task</span>
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 space-y-4">
            {/* Smart Plan Preview Card */}
            {previewTasks && (
              <div className="holo-surface p-5 border-cyan-500/40 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Smart Plan Preview ({previewTasks.length} recommended sessions)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Calculated using exam proximity, topic mastery, open mistakes, and your weekly availability.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewTasks(null)}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    Dismiss
                  </button>
                </div>

                <div className="max-h-72 overflow-y-auto space-y-2">
                  {previewTasks.map((pt, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {pt.title}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400">
                          {pt.scheduledDate} · {pt.durationMinutes}m · {pt.priorityReason}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-cyan-700 dark:text-cyan-300 tabular-nums shrink-0">
                        P{pt.priorityScore}
                      </span>
                    </div>
                  ))}
                </div>

                {existingFutureCount > 0 && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={replaceFutureIncomplete}
                      onChange={(e) => setReplaceFutureIncomplete(e.target.checked)}
                    />
                    <span>
                      Replace {existingFutureCount} uncompleted future task
                      {existingFutureCount === 1 ? '' : 's'} (completed tasks are never deleted)
                    </span>
                  </label>
                )}

                <button
                  type="button"
                  disabled={smartApplyMutation.isPending || previewTasks.length === 0}
                  onClick={() => smartApplyMutation.mutate()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  <span>Confirm &amp; Apply Plan</span>
                </button>
              </div>
            )}

            {isLoading ? (
              <div className="h-64 holo-surface animate-pulse" />
            ) : plannerError ? (
              <div className="holo-surface p-6 flex items-center justify-between gap-4">
                <p className="text-sm text-red-700 dark:text-red-300">Unable to load study planner.</p>
                <button type="button" onClick={() => refetch()} className="text-xs font-semibold underline">
                  Retry
                </button>
              </div>
            ) : Object.keys(grouped).length === 0 ? (
              <div className="holo-surface p-10 text-center space-y-2">
                <CalendarClock className="mx-auto h-9 w-9 text-cyan-600 dark:text-cyan-400" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  No study sessions scheduled
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Preview a Weighted Plan on the left or add custom sessions to organize your week.
                </p>
              </div>
            ) : (
              Object.entries(grouped).map(([date, dayTasks]) => (
                <div key={date} className="holo-surface p-5">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white font-mono">
                      {date}
                    </h3>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {dayTasks.filter((t) => t.completed).length}/{dayTasks.length} completed ·{' '}
                      {dayTasks.reduce((a, b) => a + b.durationMinutes, 0)} min
                    </span>
                  </div>
                  <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                    {dayTasks.map((t) => (
                      <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => toggleMutation.mutate(t)}
                          className="flex items-center gap-3 text-left min-w-0 flex-1"
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              t.completed
                                ? 'border-cyan-600 bg-cyan-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {t.completed && <Check className="h-3 w-3" />}
                          </span>
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-medium truncate ${
                                t.completed
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-white'
                              }`}
                            >
                              {t.title}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              {t.taskType} · {t.durationMinutes} min · {t.priority} priority
                              {t.priorityReason ? ` · ${t.priorityReason}` : ''}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!t.completed && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTask(t);
                                setSessionElapsedSec(0);
                                setSessionRunning(true);
                              }}
                              title="Start focus session for this task"
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-cyan-500/30 px-2.5 text-xs font-semibold text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300"
                            >
                              <Clock className="h-3.5 w-3.5" />
                              <span>Start</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPendingDeleteTask({ id: t.id, title: t.title })}
                            aria-label={`Delete ${t.title}`}
                            className="text-slate-400 hover:text-red-500 p-1.5"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {activeView === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (calTitle.trim()) createExamEventMutation.mutate();
            }}
            className="lg:col-span-4 holo-surface p-5 space-y-3"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Add Exam / Assessment Event
            </h2>
            <input
              type="text"
              required
              value={calTitle}
              onChange={(e) => setCalTitle(e.target.value)}
              placeholder="e.g. DBMS Mid-Semester Internal"
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <select
              value={calSubjectId}
              onChange={(e) => setCalSubjectId(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="">Select Subject (Optional)</option>
              {(subjectsData?.subjects || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={calType}
              onChange={(e) => setCalType(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="internal_exam">Internal Exam</option>
              <option value="midterm">Midterm</option>
              <option value="semester_final">Semester Final</option>
              <option value="unit_test">Unit Test</option>
              <option value="practical">Practical</option>
              <option value="viva">Viva</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={calDate}
                onChange={(e) => setCalDate(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
              <input
                type="time"
                value={calTime}
                onChange={(e) => setCalTime(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <input
              type="number"
              min={15}
              max={360}
              value={calDuration}
              onChange={(e) => setCalDuration(Number(e.target.value))}
              aria-label="Duration minutes"
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <input
              type="text"
              value={calScope}
              onChange={(e) => setCalScope(e.target.value)}
              placeholder="Syllabus scope (e.g. Units 1–3)"
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={createExamEventMutation.isPending}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500"
            >
              <Plus className="h-4 w-4" />
              <span>Add Exam Date</span>
            </button>
          </form>

          <div className="lg:col-span-8 holo-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Scheduled Assessments
              </h2>
              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
                {(['upcoming', 'month', 'week', 'day'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCalendarMode(m)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize ${
                      calendarMode === m
                        ? 'bg-white text-slate-900 dark:bg-cyan-500/20 dark:text-cyan-300'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {filteredSchedules.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                No exam schedule entries in this view. Add upcoming tests to synchronize countdowns and weighted plans.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredSchedules.map((ev) => (
                  <div key={ev.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {ev.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {ev.examDate} · {ev.startTime} · {ev.durationMinutes}m ·{' '}
                        {ev.examType.replace('_', ' ')}
                        {ev.syllabusScope ? ` · Scope: ${ev.syllabusScope}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteExamEventMutation.mutate(ev.id)}
                      aria-label="Delete exam event"
                      className="text-slate-400 hover:text-red-500 p-1.5"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeView === 'availability' && (
        <div className="holo-surface p-6 space-y-5 max-w-3xl">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Weekly Study Availability
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Set how many minutes you can study each day so the Weighted Plan Generator fits sessions realistically.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Preferred Session Length (min)
              </label>
              <input
                type="number"
                min={15}
                max={180}
                value={prefSessionMin}
                onChange={(e) => setPrefSessionMin(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Break Between Sessions (min)
              </label>
              <input
                type="number"
                min={5}
                max={45}
                value={breakMin}
                onChange={(e) => setBreakMin(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="space-y-2">
            {weeklyDays.map((item, idx) => (
              <div
                key={item.day}
                className="grid grid-cols-3 items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
              >
                <span className="text-xs font-bold uppercase text-slate-700 dark:text-slate-200">
                  {item.day}
                </span>
                <input
                  type="number"
                  min={0}
                  max={720}
                  step={15}
                  value={item.availableMinutes}
                  onChange={(e) =>
                    setWeeklyDays((prev) =>
                      prev.map((d, i) =>
                        i === idx ? { ...d, availableMinutes: Number(e.target.value) || 0 } : d
                      )
                    )
                  }
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <select
                  value={item.preferredSlot}
                  onChange={(e) =>
                    setWeeklyDays((prev) =>
                      prev.map((d, i) =>
                        i === idx
                          ? {
                              ...d,
                              preferredSlot: e.target.value as AvailabilityDay['preferredSlot'],
                            }
                          : d
                      )
                    )
                  }
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="morning">Morning</option>
                  <option value="afternoon">Afternoon</option>
                  <option value="evening">Evening</option>
                  <option value="night">Night</option>
                  <option value="flexible">Flexible</option>
                </select>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={saveAvailabilityMutation.isPending}
            onClick={() => saveAvailabilityMutation.mutate()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-cyan-600 px-5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {saveAvailabilityMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            <span>Save Weekly Availability</span>
          </button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteTask)}
        title="Delete study task?"
        description={
          pendingDeleteTask ? `Remove "${pendingDeleteTask.title}" from your study planner?` : ''
        }
        confirmLabel="Delete"
        loading={deleteMutation.isPending}
        onCancel={() => setPendingDeleteTask(null)}
        onConfirm={() => {
          if (pendingDeleteTask) deleteMutation.mutate(pendingDeleteTask.id);
        }}
      />
    </div>
  );
}
