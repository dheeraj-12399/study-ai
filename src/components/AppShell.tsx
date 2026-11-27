import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  BarChart3,
  Bell,
  BookMarked,
  BookOpen,
  BookX,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Download,
  FileArchive,
  FileText,
  GraduationCap,
  HelpCircle,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Mic,
  Moon,
  NotebookPen,
  Pause,
  Play,
  RotateCcw,
  Search,
  Settings,
  Sun,
  Timer,
  Trash2,
  Upload,
  UserCircle,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { apiFetch } from '../lib/api';
import { UniversalSearchModal } from './UniversalSearchModal';

interface NavSection {
  title: string;
  items: Array<{
    label: string;
    to: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Learn',
    items: [
      { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
      { label: 'Academic Roadmap', to: '/roadmap', icon: Compass },
      { label: 'My Subjects', to: '/subjects', icon: BookOpen },
      { label: 'AI Tutor', to: '/tutor', icon: MessageSquareText },
      { label: 'Study Planner', to: '/planner', icon: CalendarClock },
    ],
  },
  {
    title: 'Practice',
    items: [
      { label: 'Question Bank', to: '/questions', icon: HelpCircle },
      { label: 'Mock Exams', to: '/exams', icon: ClipboardCheck },
      { label: 'Viva Preparation', to: '/viva', icon: Mic },
      { label: 'Flashcards', to: '/flashcards', icon: Layers },
      { label: 'Mistake Notebook', to: '/mistakes', icon: BookX },
    ],
  },
  {
    title: 'Resources',
    items: [
      { label: 'Notes Library', to: '/notes', icon: BookMarked },
      { label: 'Personal Notebook', to: '/notebook', icon: NotebookPen },
      { label: 'Previous Papers', to: '/papers', icon: FileArchive },
      { label: 'Uploaded Documents', to: '/syllabus-upload', icon: FileText },
      { label: 'Export Center', to: '/exports', icon: Download },
    ],
  },
  {
    title: 'Analytics',
    items: [
      { label: 'Progress & Performance', to: '/analytics', icon: BarChart3 },
    ],
  },
  {
    title: 'Account',
    items: [
      { label: 'Profile', to: '/profile', icon: UserCircle },
      { label: 'Settings', to: '/settings', icon: Settings },
      { label: 'Help & Support', to: '/support', icon: GraduationCap },
    ],
  },
];

interface SearchSubject {
  id: number;
  name: string;
  code: string;
}

interface NotificationItem {
  id: number;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { profile, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [timerOpen, setTimerOpen] = useState(false);
  const [focusPresetMin, setFocusPresetMin] = useState(25);
  const [focusSeconds, setFocusSeconds] = useState(25 * 60);
  const [focusRunning, setFocusRunning] = useState(false);
  const [focusSubjectId, setFocusSubjectId] = useState<string>('');
  const [savingFocus, setSavingFocus] = useState(false);

  const location = useLocation();
  const queryClient = useQueryClient();
  const notifContainerRef = useRef<HTMLDivElement>(null);
  const timerContainerRef = useRef<HTMLDivElement>(null);

  const { data: subjectsData } = useQuery({
    queryKey: ['subjects'],
    queryFn: () => apiFetch<{ subjects: SearchSubject[] }>('/api/subjects'),
  });

  const { data: notifData } = useQuery({
    queryKey: ['notifications'],
    queryFn: () =>
      apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
  });

  const notifications = notifData?.notifications || [];
  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const subjectsList = subjectsData?.subjects || [];

  const logFocusSession = useCallback(
    async (minutes: number, isAuto = false) => {
      if (minutes < 1 || savingFocus) return;
      setSavingFocus(true);
      try {
        const subjectObj = subjectsList.find((s) => s.id === Number(focusSubjectId));
        await apiFetch('/api/focus-sessions', {
          method: 'POST',
          body: JSON.stringify({
            subjectId: focusSubjectId ? Number(focusSubjectId) : null,
            title: subjectObj ? `${subjectObj.name} Focus` : 'Focused Study Session',
            durationMinutes: minutes,
          }),
        });
        queryClient.invalidateQueries({ queryKey: ['dashboard'] });
        queryClient.invalidateQueries({ queryKey: ['analytics'] });
        showToast(
          isAuto ? `Focus session complete (${minutes}m logged)` : `Logged ${minutes}m focus session`,
          { variant: 'success' }
        );
      } catch (err) {
        showToast('Could not save focus session', {
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      } finally {
        setSavingFocus(false);
      }
    },
    [focusSubjectId, subjectsList, queryClient, showToast, savingFocus]
  );

  const logFocusRef = useRef(logFocusSession);
  logFocusRef.current = logFocusSession;

  useEffect(() => {
    if (!focusRunning) return;
    const id = setInterval(() => {
      setFocusSeconds((prev) => {
        if (prev <= 1) {
          setFocusRunning(false);
          void logFocusRef.current(focusPresetMin, true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [focusRunning, focusPresetMin]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setTimerOpen(false);
        setMobileOpen(false);
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (notifContainerRef.current && !notifContainerRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (timerContainerRef.current && !timerContainerRef.current.contains(target)) {
        setTimerOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const firstName =
    profile?.fullName?.split(' ')[0] || profile?.email?.split('@')[0] || 'Student';

  const handleMarkRead = async (id: number) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      showToast('Failed to mark notification as read', { variant: 'error' });
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      showToast('Failed to mark notifications read', { variant: 'error' });
    }
  };

  const handleDeleteNotification = async (id: number) => {
    try {
      await apiFetch(`/api/notifications/${id}`, { method: 'DELETE' });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      showToast('Failed to delete notification', { variant: 'error' });
    }
  };

  const handleThemeToggle = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    toggleTheme();
    try {
      await apiFetch('/api/me', {
        method: 'PUT',
        body: JSON.stringify({ themePreference: next }),
      });
    } catch {
      // Theme remains updated locally even if server sync fails
    }
  };

  const focusMins = Math.floor(focusSeconds / 60);
  const focusSecs = focusSeconds % 60;
  const focusLabel = `${String(focusMins).padStart(2, '0')}:${String(focusSecs).padStart(2, '0')}`;
  const elapsedMinutes = Math.floor((focusPresetMin * 60 - focusSeconds) / 60);

  const selectFocusPreset = (minutes: number) => {
    setFocusRunning(false);
    setFocusPresetMin(minutes);
    setFocusSeconds(minutes * 60);
  };

  const renderNavContent = (isMobile = false) => (
    <div className="flex h-full flex-col">
      <div
        className={`flex h-16 items-center border-b border-slate-200 dark:border-slate-800/80 px-4 ${
          collapsed && !isMobile ? 'justify-center' : 'justify-between'
        }`}
      >
        <Link
          to="/dashboard"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-500 rounded-md"
        >
          <img
            src="/src/assets/images/ai_tutor_emblem_1795516889728.jpg"
            alt="StudyAI mark"
            className="h-7 w-7 rounded-lg object-cover shrink-0"
          />
          {(!collapsed || isMobile) && <span>StudyAI</span>}
        </Link>

        {!isMobile && (
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-cyan-500"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        )}

        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_SECTIONS.map((section) => (
          <div key={section.title}>
            {(!collapsed || isMobile) && (
              <div className="px-3 pb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                {section.title}
              </div>
            )}
            <nav aria-label={section.title} className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active =
                  location.pathname === item.to ||
                  (item.to === '/subjects' &&
                    location.pathname.startsWith('/subjects/'));
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    title={collapsed && !isMobile ? item.label : undefined}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-500 ${
                      active
                        ? 'bg-cyan-600 text-white dark:bg-cyan-500/15 dark:text-cyan-300 dark:border dark:border-cyan-500/30'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
                    } ${collapsed && !isMobile ? 'justify-center px-2' : ''}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {(!collapsed || isMobile) && (
                      <span className="truncate">{item.label}</span>
                    )}
                  </NavLink>
                );
              })}
            </nav>
          </div>
        ))}
      </div>

      <div className="border-t border-slate-200 dark:border-slate-800/80 p-3">
        <button
          type="button"
          onClick={logout}
          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-red-50 hover:text-red-700 dark:text-slate-300 dark:hover:bg-red-950/40 dark:hover:text-red-300 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-500 ${
            collapsed && !isMobile ? 'justify-center px-2' : ''
          }`}
        >
          <LogOut className="h-4 w-4 shrink-0" />
          {(!collapsed || isMobile) && <span>Logout</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 transition-colors duration-200 dark:bg-[#060B16] dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r border-slate-200 bg-white dark:border-cyan-500/15 dark:bg-[#0B1120] transition-[width] duration-200 ${
          collapsed ? 'w-[76px]' : 'w-[256px]'
        }`}
      >
        {renderNavContent(false)}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white dark:bg-[#0B1120] border-r border-slate-200 dark:border-slate-800"
            >
              {renderNavContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0 workspace-grid-bg">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 sm:px-6 backdrop-blur-md dark:border-cyan-500/15 dark:bg-[#0B1120]/90">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex lg:hidden h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="hidden sm:block truncate">
              <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {greeting}, {firstName}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {[profile?.degree, profile?.department, profile?.semester]
                  .filter(Boolean)
                  .join(' · ') || 'Internal Examination Workspace'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Open universal search (Ctrl+K)"
            className="hidden md:flex flex-1 max-w-md items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500 hover:border-cyan-500/40 hover:text-slate-900 dark:border-slate-800 dark:bg-[#0E1525] dark:text-slate-400 dark:hover:text-white transition-colors"
          >
            <span className="inline-flex items-center gap-2 truncate">
              <Search className="h-4 w-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">Search topics, notes, papers, exams...</span>
            </span>
            <kbd className="hidden lg:inline-block rounded border border-slate-300 px-1.5 py-0.5 text-[11px] font-mono text-slate-500 dark:border-slate-700 dark:text-slate-400 shrink-0">
              Ctrl K
            </kbd>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search workspace"
              className="inline-flex md:hidden h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Search className="h-4 w-4" />
            </button>

            {profile?.gamificationEnabled !== false && (
              <span
                title="Optional Study Momentum XP (toggleable in Settings)"
                className="hidden xl:inline-flex items-center px-2 text-xs font-semibold font-mono text-cyan-700 dark:text-cyan-300 tabular-nums whitespace-nowrap"
              >
                {profile?.xpPoints ?? 0} XP
              </span>
            )}

            <Link
              to="/syllabus-upload"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload Syllabus</span>
            </Link>

            {/* Study Focus Timer */}
            <div ref={timerContainerRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setTimerOpen((o) => !o);
                  setNotifOpen(false);
                }}
                aria-expanded={timerOpen}
                aria-label="Study focus timer"
                className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold tabular-nums transition-colors whitespace-nowrap ${
                  focusRunning
                    ? 'border-cyan-500 bg-cyan-600/10 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Timer className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline font-mono">{focusLabel}</span>
              </button>

              <AnimatePresence>
                {timerOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.15 }}
                    className="absolute right-0 top-full mt-2 w-72 rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-800 dark:bg-[#0E1525] z-40 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        Study Focus Timer
                      </span>
                      <span className="font-mono text-base font-bold text-cyan-600 dark:text-cyan-400 tabular-nums">
                        {focusLabel}
                      </span>
                    </div>

                    {focusSeconds === 0 && (
                      <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        Focus session complete and saved to your study analytics.
                      </p>
                    )}

                    {subjectsList.length > 0 && (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
                          Link to Subject (Optional)
                        </label>
                        <select
                          value={focusSubjectId}
                          onChange={(e) => setFocusSubjectId(e.target.value)}
                          className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="">General study session</option>
                          {subjectsList.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-1.5">
                      {[15, 25, 45].map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => selectFocusPreset(mins)}
                          className={`rounded-lg py-2 text-xs font-semibold tabular-nums transition-colors ${
                            focusPresetMin === mins
                              ? 'bg-cyan-600 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (focusSeconds === 0) setFocusSeconds(focusPresetMin * 60);
                          setFocusRunning((r) => !r);
                        }}
                        className="flex-1 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500"
                      >
                        {focusRunning ? (
                          <>
                            <Pause className="h-3.5 w-3.5" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5" />
                            <span>Start</span>
                          </>
                        )}
                      </button>
                      {elapsedMinutes >= 1 && focusSeconds > 0 && (
                        <button
                          type="button"
                          disabled={savingFocus}
                          onClick={async () => {
                            setFocusRunning(false);
                            await logFocusSession(elapsedMinutes, false);
                            setFocusSeconds(focusPresetMin * 60);
                          }}
                          title={`Log ${elapsedMinutes}m elapsed`}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Log {elapsedMinutes}m</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => selectFocusPreset(focusPresetMin)}
                        aria-label="Reset focus timer"
                        className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Notifications */}
            <div ref={notifContainerRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setTimerOpen(false);
                }}
                aria-expanded={notifOpen}
                aria-label="Notifications"
                className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-600 px-1 text-[10px] font-semibold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.15 }}
                    className="absolute right-0 top-full mt-2 w-80 max-w-[90vw] rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-800 dark:bg-[#0E1525] z-40"
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        Notifications
                      </span>
                      <div className="flex items-center gap-2">
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={handleMarkAllRead}
                            className="text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
                          >
                            Mark all read
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setNotifOpen(false)}
                          className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 max-h-64 overflow-y-auto space-y-1.5">
                      {notifications.length === 0 ? (
                        <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                          No notifications yet.
                        </p>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            className={`flex items-start gap-2 rounded-lg p-2.5 transition-colors ${
                              n.isRead
                                ? 'opacity-70 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                : 'bg-cyan-50/70 dark:bg-cyan-950/30 hover:bg-cyan-50 dark:hover:bg-cyan-950/50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => !n.isRead && handleMarkRead(n.id)}
                              className="flex-1 text-left min-w-0"
                            >
                              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                {n.title}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                                {n.body}
                              </p>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteNotification(n.id)}
                              aria-label="Delete notification"
                              className="text-slate-400 hover:text-red-500 p-1 shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={handleThemeToggle}
              aria-label="Toggle theme"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={theme}
                  initial={{ opacity: 0, rotate: -20, scale: 0.85 }}
                  animate={{ opacity: 1, rotate: 0, scale: 1 }}
                  exit={{ opacity: 0, rotate: 20, scale: 0.85 }}
                  transition={{ duration: 0.14 }}
                  className="inline-flex"
                >
                  {theme === 'dark' ? (
                    <Sun className="h-4 w-4" />
                  ) : (
                    <Moon className="h-4 w-4" />
                  )}
                </motion.span>
              </AnimatePresence>
            </button>

            <Link
              to="/profile"
              className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-cyan-500/20 dark:text-cyan-200 border border-slate-200 dark:border-cyan-500/30"
              title="Student Profile"
            >
              {firstName.slice(0, 2).toUpperCase()}
            </Link>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-[1440px] w-full mx-auto">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            {children}
          </motion.div>
        </main>
      </div>

      <UniversalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}

