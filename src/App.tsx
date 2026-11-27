import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { Loader2, RefreshCw } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { AppShell } from './components/AppShell';

const LandingAuthPage = lazy(() =>
  import('./pages/LandingAuthPage').then((m) => ({ default: m.LandingAuthPage }))
);
const OnboardingPage = lazy(() =>
  import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const SyllabusUploadPage = lazy(() =>
  import('./pages/SyllabusUploadPage').then((m) => ({ default: m.SyllabusUploadPage }))
);
const SubjectsPage = lazy(() =>
  import('./pages/SubjectsPage').then((m) => ({ default: m.SubjectsPage }))
);
const SubjectWorkspacePage = lazy(() =>
  import('./pages/SubjectWorkspacePage').then((m) => ({ default: m.SubjectWorkspacePage }))
);
const TutorPage = lazy(() =>
  import('./pages/TutorPage').then((m) => ({ default: m.TutorPage }))
);
const PlannerPage = lazy(() =>
  import('./pages/PlannerPage').then((m) => ({ default: m.PlannerPage }))
);
const QuestionBankPage = lazy(() =>
  import('./pages/QuestionBankPage').then((m) => ({ default: m.QuestionBankPage }))
);
const MockExamsPage = lazy(() =>
  import('./pages/MockExamsPage').then((m) => ({ default: m.MockExamsPage }))
);
const VivaPage = lazy(() =>
  import('./pages/VivaPage').then((m) => ({ default: m.VivaPage }))
);
const FlashcardsPage = lazy(() =>
  import('./pages/FlashcardsPage').then((m) => ({ default: m.FlashcardsPage }))
);
const MistakeNotebookPage = lazy(() =>
  import('./pages/MistakeNotebookPage').then((m) => ({ default: m.MistakeNotebookPage }))
);
const NotesLibraryPage = lazy(() =>
  import('./pages/NotesLibraryPage').then((m) => ({ default: m.NotesLibraryPage }))
);
const PreviousPapersPage = lazy(() =>
  import('./pages/PreviousPapersPage').then((m) => ({ default: m.PreviousPapersPage }))
);
const RoadmapPage = lazy(() =>
  import('./pages/RoadmapPage').then((m) => ({ default: m.RoadmapPage }))
);
const NotebookPage = lazy(() =>
  import('./pages/NotebookPage').then((m) => ({ default: m.NotebookPage }))
);
const ExportCenterPage = lazy(() =>
  import('./pages/ExportCenterPage').then((m) => ({ default: m.ExportCenterPage }))
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
);
const ProfilePage = lazy(() =>
  import('./pages/AccountPages').then((m) => ({ default: m.ProfilePage }))
);
const SettingsPage = lazy(() =>
  import('./pages/AccountPages').then((m) => ({ default: m.SettingsPage }))
);
const SupportPage = lazy(() =>
  import('./pages/AccountPages').then((m) => ({ default: m.SupportPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 20_000,
      refetchOnWindowFocus: false,
    },
  },
});

function PageLoader() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center">
      <div className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300">
        <Loader2 className="h-4 w-4 animate-spin text-cyan-600 dark:text-cyan-400" />
        <span>Loading workspace view...</span>
      </div>
    </div>
  );
}

function AppRoutes() {
  const {
    firebaseUser,
    profile,
    loading,
    syncing,
    authError,
    syncCategory,
    refreshProfile,
    logout,
  } = useAuth();

  if (loading || (firebaseUser && !profile && syncing && !authError)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#060B16] flex items-center justify-center">
        <div className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-600 dark:text-slate-300">
          <Loader2 className="h-4 w-4 animate-spin text-cyan-600 dark:text-cyan-400" />
          <span>
            {firebaseUser ? 'Syncing your StudyAI workspace...' : 'Loading StudyAI workspace...'}
          </span>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <Suspense fallback={<PageLoader />}>
        <LandingAuthPage />
      </Suspense>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#060B16] flex items-center justify-center px-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0E1525] space-y-4">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            Unable to sync your student workspace
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {authError || 'We could not load your StudyAI profile from the server.'}
          </p>
          {syncCategory && (
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
              Diagnostic code: {syncCategory}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={syncing}
              onClick={() => refreshProfile()}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Retrying Sync...' : 'Retry Connection'}</span>
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => logout()}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!profile.onboardingCompleted) {
    return (
      <Suspense fallback={<PageLoader />}>
        <OnboardingPage />
      </Suspense>
    );
  }

  return (
    <AppShell>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/roadmap" element={<RoadmapPage />} />
          <Route path="/subjects" element={<SubjectsPage />} />
          <Route path="/subjects/:id" element={<SubjectWorkspacePage />} />
          <Route path="/syllabus-upload" element={<SyllabusUploadPage />} />
          <Route path="/tutor" element={<TutorPage />} />
          <Route path="/planner" element={<PlannerPage />} />
          <Route path="/questions" element={<QuestionBankPage />} />
          <Route path="/exams" element={<MockExamsPage />} />
          <Route path="/viva" element={<VivaPage />} />
          <Route path="/flashcards" element={<FlashcardsPage />} />
          <Route path="/mistakes" element={<MistakeNotebookPage />} />
          <Route path="/notes" element={<NotesLibraryPage />} />
          <Route path="/notebook" element={<NotebookPage />} />
          <Route path="/papers" element={<PreviousPapersPage />} />
          <Route path="/exports" element={<ExportCenterPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/support" element={<SupportPage />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <ToastProvider>
            <AuthProvider>
              <BrowserRouter>
                <AppRoutes />
              </BrowserRouter>
            </AuthProvider>
          </ToastProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </MotionConfig>
  );
}

