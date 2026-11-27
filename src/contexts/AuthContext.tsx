import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { ApiError, apiFetch } from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';
import { useTheme } from './ThemeContext';
import { useToast } from './ToastContext';

export interface StudentProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: string;
  institution: string;
  university: string;
  degree: string;
  department: string;
  academicYear: string;
  semester: string;
  examType: string;
  dailyGoalMinutes: number;
  streakDays: number;
  onboardingCompleted: boolean;
  themePreference: string;
  gamificationEnabled?: boolean;
  xpPoints?: number;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: StudentProfile | null;
  loading: boolean;
  syncing: boolean;
  authError: string | null;
  syncCategory: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing authentication.';
    case 'auth/cancelled-popup-request':
      return 'Sign-in was cancelled because another sign-in request started.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google authentication. Check your connection and retry.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support for assistance.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Google Sign-In in Firebase settings.';
    default:
      return err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
  }
}

function isTransientSyncError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 502 || err.status === 503;
  }
  return false;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncCategory, setSyncCategory] = useState<string | null>(null);
  const inFlightSyncRef = useRef<Promise<void> | null>(null);
  const hadSyncErrorRef = useRef(false);
  const { setTheme } = useTheme();
  const { showToast } = useToast();

  const fetchProfile = useCallback(async () => {
    if (inFlightSyncRef.current) {
      return inFlightSyncRef.current;
    }

    const syncPromise = (async () => {
      setSyncing(true);
      const retryDelays = [800, 1500];
      let lastErr: unknown = null;

      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          if (!auth.currentUser) {
            setProfile(null);
            setAuthError(null);
            setSyncCategory(null);
            hadSyncErrorRef.current = false;
            return;
          }

          const data = await apiFetch<{ user: StudentProfile }>('/api/me');
          setProfile(data.user);
          if (data.user.themePreference === 'light' || data.user.themePreference === 'dark') {
            setTheme(data.user.themePreference);
          }
          if (hadSyncErrorRef.current) {
            showToast('Student workspace synced successfully.', { variant: 'success' });
          }
          hadSyncErrorRef.current = false;
          setAuthError(null);
          setSyncCategory(null);
          return;
        } catch (err) {
          lastErr = err;
          if (attempt < retryDelays.length && isTransientSyncError(err)) {
            await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
            continue;
          }
          break;
        }
      }

      const msg =
        lastErr instanceof Error ? lastErr.message : 'Unable to load student profile.';
      hadSyncErrorRef.current = true;
      setAuthError(msg);
      if (lastErr instanceof ApiError && lastErr.category) {
        setSyncCategory(lastErr.category);
      } else {
        setSyncCategory(null);
      }
    })();

    inFlightSyncRef.current = syncPromise;
    try {
      await syncPromise;
    } finally {
      inFlightSyncRef.current = null;
      setSyncing(false);
    }
  }, [setTheme, showToast]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      try {
        setFirebaseUser(user);
        if (user) {
          setSyncing(true);
          await fetchProfile();
        } else {
          setProfile(null);
          setAuthError(null);
          setSyncCategory(null);
          setSyncing(false);
        }
      } finally {
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, [fetchProfile]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    setSyncCategory(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw err;
    }
  };

  const logout = async () => {
    setAuthError(null);
    setSyncCategory(null);
    await signOut(auth);
    setProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        loading,
        syncing,
        authError,
        syncCategory,
        signInWithGoogle,
        logout,
        refreshProfile: fetchProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
