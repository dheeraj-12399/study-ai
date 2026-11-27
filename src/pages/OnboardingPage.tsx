import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../lib/api';

export function OnboardingPage() {
  const { profile, refreshProfile } = useAuth();
  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [institution, setInstitution] = useState(profile?.institution || '');
  const [university, setUniversity] = useState(profile?.university || '');
  const [degree, setDegree] = useState(profile?.degree || '');
  const [department, setDepartment] = useState(profile?.department || '');
  const [academicYear, setAcademicYear] = useState(profile?.academicYear || '1st Year');
  const [semester, setSemester] = useState(profile?.semester || 'Semester 1');
  const [examType, setExamType] = useState(profile?.examType || 'Internal Examination');
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState(profile?.dailyGoalMinutes || 120);
  const [initialSubjects, setInitialSubjects] = useState<Array<{ name: string; code: string }>>([]);
  const [subName, setSubName] = useState('');
  const [subCode, setSubCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addSubject = () => {
    if (!subName.trim()) return;
    setInitialSubjects((prev) => [...prev, { name: subName.trim(), code: subCode.trim() }]);
    setSubName('');
    setSubCode('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !degree.trim() || !department.trim()) {
      setError('Please enter your full name, degree/course, and academic stream/department.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/api/me', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: fullName.trim(),
          institution: institution.trim(),
          university: university.trim(),
          degree: degree.trim(),
          department: department.trim(),
          academicYear: academicYear.trim(),
          semester: semester.trim(),
          examType,
          dailyGoalMinutes: Number(dailyGoalMinutes) || 120,
          onboardingCompleted: true,
          initialSubjects,
        }),
      });
      await refreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save academic profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070B14] px-4 py-10 flex items-center justify-center">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-[#0E1525]">
        <div className="mb-6">
          <p className="text-xs font-medium text-violet-600 dark:text-violet-400">
            Academic Profile Setup
          </p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
            Personalize StudyAI for your curriculum
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Supports Sciences, Engineering, Commerce, Humanities, Management, Medicine, Law, and all university streams.
          </p>
        </div>

        {error && (
          <div className="mb-5 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Ananya Sharma"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Examination Type
              </label>
              <select
                value={examType}
                onChange={(e) => setExamType(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              >
                <option value="Internal Examination">Internal Examination</option>
                <option value="Mid-Semester Assessment">Mid-Semester Assessment</option>
                <option value="End-Semester Examination">End-Semester Examination</option>
                <option value="Practical & Viva">Practical & Viva</option>
                <option value="Competitive / Entrance">Competitive / Entrance</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                College or Institution
              </label>
              <input
                type="text"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder="e.g. St. Xavier's College"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                University / Board
              </label>
              <input
                type="text"
                value={university}
                onChange={(e) => setUniversity(e.target.value)}
                placeholder="e.g. University of Mumbai"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Degree or Course *
              </label>
              <input
                type="text"
                required
                value={degree}
                onChange={(e) => setDegree(e.target.value)}
                placeholder="e.g. B.Com, B.Sc, B.Tech, BA, MBA, MBBS"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Department / Stream *
              </label>
              <input
                type="text"
                required
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Economics, Computer Science, Finance"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Academic Year
              </label>
              <input
                type="text"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                placeholder="e.g. 2nd Year"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Current Semester / Term
              </label>
              <input
                type="text"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                placeholder="e.g. Semester 4"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Daily Goal (minutes)
              </label>
              <input
                type="number"
                min={15}
                max={720}
                value={dailyGoalMinutes}
                onChange={(e) => setDailyGoalMinutes(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
              Optional: Quick-add current subjects (you can also upload syllabi later)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={subName}
                onChange={(e) => setSubName(e.target.value)}
                placeholder="Subject name"
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
              <input
                type="text"
                value={subCode}
                onChange={(e) => setSubCode(e.target.value)}
                placeholder="Code (optional)"
                className="w-full sm:w-32 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none dark:border-slate-800 dark:bg-[#070B14] dark:text-white"
              />
              <button
                type="button"
                onClick={addSubject}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </div>

            {initialSubjects.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {initialSubjects.map((s, idx) => (
                  <div
                    key={`${s.name}-${idx}`}
                    className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-[#070B14]"
                  >
                    <span className="text-slate-800 dark:text-slate-200">
                      {s.name} {s.code ? `· ${s.code}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setInitialSubjects((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-violet-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60 transition-colors"
            >
              {saving ? 'Saving Profile...' : 'Enter StudyAI Workspace'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
