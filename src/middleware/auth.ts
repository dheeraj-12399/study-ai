import { NextFunction, Request, Response } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { classifyDatabaseError } from '../db/index.ts';
import { getOrCreateUser } from '../db/users.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface DbUser {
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
  lastActiveDate: string | null;
  onboardingCompleted: boolean;
  themePreference: string;
  gamificationEnabled: boolean;
  xpPoints: number;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const isSyncRoute = req.path === '/api/me' || req.path === '/api/dashboard';
  if (isSyncRoute) {
    console.log(`[workspace-sync] Request started (${req.method} ${req.path})`);
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    if (isSyncRoute) {
      console.warn('[auth] Missing Bearer authorization header');
    }
    return res.status(401).json({
      error: 'Authentication required. Please sign in.',
      errorCode: 'AUTH_REQUIRED',
      category: 'auth_required',
    });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({
      error: 'Authentication token is empty. Please sign in again.',
      errorCode: 'AUTH_REQUIRED',
      category: 'auth_required',
    });
  }

  let decodedToken: DecodedIdToken;
  try {
    decodedToken = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decodedToken;
    if (isSyncRoute) {
      console.log('[auth] Firebase ID token verified');
    }
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code: unknown }).code)
        : 'INVALID_TOKEN';
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[auth] Firebase ID token verification failed (code=${code}):`, message);

    if (code === 'app/invalid-credential' || code === 'auth/insufficient-permission') {
      return res.status(500).json({
        error: 'Server authentication configuration error. Check Firebase Admin settings.',
        errorCode: code,
        category: 'firebase_admin_config',
      });
    }

    return res.status(401).json({
      error: 'Invalid or expired session. Please sign in again.',
      errorCode: code,
      category: 'invalid_session',
    });
  }

  try {
    const dbUser = await getOrCreateUser(
      decodedToken.uid,
      decodedToken.email || '',
      decodedToken.name || ''
    );
    req.dbUser = dbUser;
    next();
  } catch (error) {
    const classified = classifyDatabaseError(error);
    console.error(
      `[workspace-sync] Database failure in requireAuth [category=${classified.category}, code=${classified.code}]:`,
      classified.technicalDetail
    );
    return res.status(classified.httpStatus).json({
      error: classified.publicMessage,
      errorCode: classified.code,
      category: classified.category,
    });
  }
};
