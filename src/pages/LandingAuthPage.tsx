import React, { useState } from 'react';
import { ArrowRight, BookOpen, CalendarClock, ClipboardCheck, MessageSquareText, Moon, Sun } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';

export function LandingAuthPage() {
  const { signInWithGoogle, authError } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [signingIn, setSigningIn] = useState(false);

  const handleLogin = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch {
      // Error surfaced via authError
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070B14] dark:text-slate-100 flex flex-col">
      <header className="flex items-center justify-between gap-8 px-6 py-4 border-b border-slate-200 dark:border-slate-800/80 max-w-7xl w-full mx-auto">
        <div className="flex items-center gap-2.5 text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          <img
            src="/src/assets/images/ai_tutor_emblem_1795516889728.jpg"
            alt="StudyAI logo"
            className="h-7 w-7 rounded-lg object-cover"
          />
          <span>StudyAI</span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <a href="#workflow" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Workflow
          </a>
          <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Capabilities
          </a>
          <a href="#disciplines" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Disciplines
          </a>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={handleLogin}
            disabled={signingIn}
            className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {signingIn ? 'Signing in...' : 'Sign in with Google'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-12 lg:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-xs font-medium text-violet-600 dark:text-violet-400">
              Internal Examination Preparation · All Academic Disciplines
            </p>
            <h1 className="text-4xl sm:text-5xl font-bold tracking-tight leading-[1.1] text-slate-900 dark:text-white text-balance">
              Turn any academic syllabus into a complete exam workspace.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Upload your PDF, DOCX, or syllabus photo. StudyAI extracts units, chapters, and topics, builds structured 2-mark, 5-mark, and 10-mark notes, powers an academic doubt tutor, and runs timed mock examinations.
            </p>

            {authError && (
              <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={handleLogin}
                disabled={signingIn}
                className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-6 py-3 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60 transition-colors"
              >
                <span>{signingIn ? 'Connecting Account...' : 'Continue with Google'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Private workspace · Synced to Cloud SQL
              </span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[320px] overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 dark:border-slate-800">
              <img
                src="/src/assets/images/hero_study_workspace_1795516889566.jpg"
                alt="StudyAI structured academic workspace illustration"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
          </div>
        </div>

        <section id="capabilities" className="mt-16 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            {
              icon: BookOpen,
              title: 'Syllabus Parsing & Review',
              desc: 'Extracts units, chapters, topics, and marks from PDF, DOCX, and images before confirmation.',
            },
            {
              icon: MessageSquareText,
              title: 'Universal AI Doubt Solver',
              desc: 'Ask questions across STEM, commerce, humanities, or code with file and image support.',
            },
            {
              icon: ClipboardCheck,
              title: 'Timed Mock Examinations',
              desc: 'Practice MCQs and descriptive answers with objective grading and rubric estimates.',
            },
            {
              icon: CalendarClock,
              title: 'Smart Study Scheduler',
              desc: 'Generates day-by-day preparation blocks aligned with internal examination dates.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0E1525]"
              >
                <Icon className="h-5 w-5 text-violet-600 dark:text-violet-400" />
                <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                  {item.title}
                </h2>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {item.desc}
                </p>
              </div>
            );
          })}
        </section>

        <section
          id="workflow"
          className="mt-14 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800/80 dark:bg-[#0E1525]"
        >
          <div id="disciplines" className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                01. Structured Extraction
              </p>
              <h3 className="mt-1.5 text-base font-semibold text-slate-900 dark:text-white">
                Review before generating
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Rename subjects, edit units, rearrange topics, and confirm your official curriculum structure first.
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                02. Marks-Aware Notes
              </p>
              <h3 className="mt-1.5 text-base font-semibold text-slate-900 dark:text-white">
                2, 5, and 10-mark formats
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Switch between concise keyword answers, structured summaries, and full essay or derivation walkthroughs.
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                03. Viva & Progress Tracking
              </p>
              <h3 className="mt-1.5 text-base font-semibold text-slate-900 dark:text-white">
                Topic-level readiness
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Track unit mastery, oral viva questions, and mock test weak topics directly from your academic data.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
