import React, { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { apiFetch } from '../lib/api';

export function ProfilePage() {
  const { profile, refreshProfile } = useAuth();
  const { showToast } = useToast();
  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [institution, setInstitution] = useState(profile?.institution || '');
  const [university, setUniversity] = useState(profile?.university || '');
  const [degree, setDegree] = useState(profile?.degree || '');
  const [department, setDepartment] = useState(profile?.department || '');
  const [academicYear, setAcademicYear] = useState(profile?.academicYear || '');
  const [semester, setSemester] = useState(profile?.semester || '');
  const [examType, setExamType] = useState(profile?.examType || 'Internal Examination');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.fullName || '');
    setInstitution(profile.institution || '');
    setUniversity(profile.university || '');
    setDegree(profile.degree || '');
    setDepartment(profile.department || '');
    setAcademicYear(profile.academicYear || '');
    setSemester(profile.semester || '');
    setExamType(profile.examType || 'Internal Examination');
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      await apiFetch('/api/me', {
        method: 'PUT',
        body: JSON.stringify({
          fullName,
          institution,
          university,
          degree,
          department,
          academicYear,
          semester,
          examType,
        }),
      });
      await refreshProfile();
      setSavedMsg('Profile updated.');
      showToast('Academic profile saved', { variant: 'success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save profile.';
      setErrorMsg(msg);
      showToast(msg, { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Academic Profile
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Keep your institution, course, semester, and exam format current so generated notes match your curriculum.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="holo-surface rounded-2xl p-6 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Full Name
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Email
            </label>
            <input
              type="text"
              disabled
              value={profile?.email || ''}
              className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-500 dark:border-slate-800 dark:bg-[#070B14]/60"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              College / Institution
            </label>
            <input
              type="text"
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              University / Board
            </label>
            <input
              type="text"
              value={university}
              onChange={(e) => setUniversity(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Degree / Course
            </label>
            <input
              type="text"
              value={degree}
              onChange={(e) => setDegree(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Department / Stream
            </label>
            <input
              type="text"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Academic Year
            </label>
            <input
              type="text"
              value={academicYear}
              onChange={(e) => setAcademicYear(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Semester
            </label>
            <input
              type="text"
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Examination Focus
            </label>
            <input
              type="text"
              value={examType}
              onChange={(e) => setExamType(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2">
          <span className="text-xs text-red-600 dark:text-red-400">
            {errorMsg || <span className="text-emerald-600 dark:text-emerald-400">{savedMsg}</span>}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function SettingsPage() {
  const { profile, refreshProfile } = useAuth();
  const { theme, setTheme } = useTheme();
  const { showToast } = useToast();
  const [dailyGoal, setDailyGoal] = useState(profile?.dailyGoalMinutes || 120);
  const [gamificationEnabled, setGamificationEnabled] = useState(
    profile?.gamificationEnabled !== false
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (profile?.dailyGoalMinutes) {
      setDailyGoal(profile.dailyGoalMinutes);
    }
    if (typeof profile?.gamificationEnabled === 'boolean') {
      setGamificationEnabled(profile.gamificationEnabled);
    }
  }, [profile?.dailyGoalMinutes, profile?.gamificationEnabled]);

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    setErrorMsg(null);
    try {
      await apiFetch('/api/me', {
        method: 'PUT',
        body: JSON.stringify({
          dailyGoalMinutes: Math.max(15, Math.min(720, Number(dailyGoal) || 120)),
          themePreference: theme,
          gamificationEnabled,
        }),
      });
      await refreshProfile();
      setSaved(true);
      showToast('Workspace preferences saved', { variant: 'success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save preferences.';
      setErrorMsg(msg);
      showToast(msg, { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Workspace Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Customize appearance, daily study targets, and XP / streak display preferences.
        </p>
      </div>

      <div className="holo-surface rounded-2xl p-6 space-y-5">
        <div>
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Color Theme
          </p>
          <div className="flex gap-2">
            {(['dark', 'light'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setTheme(mode)}
                className={`rounded-lg border px-4 py-2 text-xs font-semibold capitalize ${
                  theme === mode
                    ? 'border-cyan-600 bg-cyan-600 text-white'
                    : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {mode} Mode
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Daily Study Goal (minutes)
          </label>
          <input
            type="number"
            min={15}
            max={720}
            value={dailyGoal}
            onChange={(e) => setDailyGoal(Number(e.target.value))}
            className="w-40 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 tabular-nums dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
          />
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-[#070B14]">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={gamificationEnabled}
              onChange={(e) => setGamificationEnabled(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
            />
            <div className="space-y-0.5">
              <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                Show XP &amp; Study Streak Counters
              </span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                Displays earned academic XP and daily streaks in the workspace top bar. Turn off for a purely distraction-free academic mode.
              </span>
            </div>
          </label>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
          {saved && (
            <span className="text-xs text-emerald-600 dark:text-emerald-400">
              Preferences saved.
            </span>
          )}
          {errorMsg && (
            <span className="text-xs text-red-600 dark:text-red-400">
              {errorMsg}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function SupportPage() {
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Help &amp; Preparation Workflow
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          How to get the most out of StudyAI for your internal examinations.
        </p>
      </div>

      <div className="holo-surface rounded-2xl p-6 space-y-4 text-sm text-slate-700 dark:text-slate-300">
        <div>
          <h2 className="font-semibold text-slate-900 dark:text-white">
            01. Upload &amp; Confirm Your Syllabus
          </h2>
          <p className="mt-1">
            Upload a PDF, DOCX, photo, or plain text of your official syllabus under Uploaded Documents. Review and edit units or topics before confirming so every study note matches your course structure.
          </p>
        </div>
        <div>
          <h2 className="font-semibold text-slate-900 dark:text-white">
            02. Explore the Interactive Roadmap &amp; Topic Workspaces
          </h2>
          <p className="mt-1">
            Use the Academic Roadmap to inspect prerequisites, launch quick diagnostic quizzes, build concept maps, and track verified topic mastery rather than relying on manual checklists alone.
          </p>
        </div>
        <div>
          <h2 className="font-semibold text-slate-900 dark:text-white">
            03. Practice, Analyze Previous Papers &amp; Simulate Exams
          </h2>
          <p className="mt-1">
            Upload verified previous question papers for extraction and unit-weightage trends, build custom exam patterns in Mock Exams, and retry missed questions in the Mistake Notebook.
          </p>
        </div>
      </div>
    </div>
  );
}
