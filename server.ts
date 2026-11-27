import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import mammoth from 'mammoth';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  checkDatabaseHealthDetails,
  closeDatabasePool,
  db,
  getDatabaseDiagnostics,
} from './src/db/index.ts';
import { ensureDatabaseSchema, isSchemaVerified, verifySchemaIntegrity } from './src/db/ensureSchema.ts';
import { getFirebaseAdminStatus } from './src/lib/firebase-admin.ts';
import {
  aiConversations,
  aiMessages,
  examPatterns,
  flashcards,
  focusSessions,
  mistakeEntries,
  mockExamAnswers,
  mockExams,
  notifications,
  ParsedSyllabusStructure,
  questions,
  studyMaterials,
  studyTasks,
  subjects,
  syllabusDocuments,
  syllabusTopics,
  syllabusUnits,
  users,
  vivaSessions,
} from './src/db/schema.ts';
import { AuthRequest, requireAuth } from './src/middleware/auth.ts';
import {
  AiQuotaExceededError,
  AiTimeoutError,
  evaluateDescriptiveAnswers,
  extractAndParseSyllabus,
  generateFlashcards,
  generatePracticeQuestions,
  generateSectionedExamQuestions,
  generateStudySchedule,
  generateTopicStudyMaterial,
  generateVivaQuestions,
  solveAcademicDoubt,
  SyllabusExtractionValidationError,
} from './src/services/ai.ts';
import {
  computeAdaptiveSrsUpdate,
  validateExamPatternSections,
} from './src/services/academicIntelligence.ts';
import {
  addDaysIso,
  buildUserAcademicSnapshot,
  checkAiRateLimit,
  DuplicateAiRequestError,
  getAiErrorHttpStatus,
  logUserActivity,
  parsePositiveIntId,
  runWithUserAiLock,
  sanitizeFileName,
  validateBinaryMagicBytes,
} from './src/server/sharedHelpers.ts';
import { createWorkspaceRouter } from './src/server/workspaceRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

// Baseline security headers (preserve iframe compatibility for AI Studio preview)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
});

const STATIC_ALLOWED_ORIGINS = new Set(
  [
    process.env.APP_URL,
    ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
    'https://ais-dev-ljqwo6axq5p26accuytx74-1048874962618.asia-southeast1.run.app',
    'https://ais-pre-ljqwo6axq5p26accuytx74-1048874962618.asia-southeast1.run.app',
    ...(process.env.NODE_ENV !== 'production'
      ? ['http://localhost:3000', 'http://127.0.0.1:3000']
      : []),
  ]
    .map((o) => (o || '').trim().replace(/\/+$/, ''))
    .filter(Boolean)
);

function isOriginAllowed(origin: string, req: express.Request): boolean {
  const normalized = origin.trim().replace(/\/+$/, '');
  if (STATIC_ALLOWED_ORIGINS.has(normalized)) {
    return true;
  }
  const forwardedHost = req.headers['x-forwarded-host'];
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) || req.headers.host;
  if (host) {
    try {
      const originHost = new URL(normalized).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

// Strict CORS allowlist for API routes
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    if (!isOriginAllowed(origin, req)) {
      return res.status(403).json({ error: 'Cross-origin request denied.' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

const optionalDateSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format.')
    .nullable()
    .optional()
);

function isObjectiveAnswerMatch(studentAnswer: string, correctAnswer: string): boolean {
  const normStudent = studentAnswer.trim().toLowerCase();
  const normCorrect = correctAnswer.trim().toLowerCase();
  if (!normStudent || !normCorrect) return false;
  if (normStudent === normCorrect) return true;
  const studentStripped = normStudent.replace(/^[a-d][).:\s]+/, '').trim();
  const correctStripped = normCorrect.replace(/^[a-d][).:\s]+/, '').trim();
  if (studentStripped && correctStripped && studentStripped === correctStripped) return true;
  if (normCorrect.length === 1 && (normStudent.startsWith(`${normCorrect})`) || normStudent.startsWith(`${normCorrect}.`))) {
    return true;
  }
  if (normStudent.length === 1 && (normCorrect.startsWith(`${normStudent})`) || normCorrect.startsWith(`${normStudent}.`))) {
    return true;
  }
  return false;
}

function sendSyllabusError(
  res: express.Response,
  status: number,
  detail: string,
  message = 'Unable to process the uploaded document'
) {
  return res.status(status).json({
    success: false,
    message,
    detail,
    error: detail,
  });
}

function redactQuestionsIfInProgress<T extends { correctAnswer: string; explanation: string; markingCriteria?: string }>(
  items: T[],
  examStatus: string
): T[] {
  if (examStatus === 'submitted') return items;
  return items.map((q) => ({
    ...q,
    correctAnswer: '',
    explanation: '',
    ...(typeof q.markingCriteria === 'string' ? { markingCriteria: '' } : {}),
  }));
}

const generalApiRateMap = new Map<string, number[]>();

function checkGeneralApiRateLimit(ipKey: string, maxPerMinute = 240): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const timestamps = (generalApiRateMap.get(ipKey) || []).filter((t) => t > windowStart);
  if (timestamps.length >= maxPerMinute) {
    generalApiRateMap.set(ipKey, timestamps);
    return false;
  }
  timestamps.push(now);
  generalApiRateMap.set(ipKey, timestamps);
  return true;
}

setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [k, list] of generalApiRateMap.entries()) {
    const fresh = list.filter((t) => t > cutoff);
    if (fresh.length === 0) generalApiRateMap.delete(k);
    else generalApiRateMap.set(k, fresh);
  }
}, 300_000).unref();

app.use('/api', (req, res, next) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkGeneralApiRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many requests. Please slow down briefly.' });
  }
  next();
});

app.get('/api/health', async (_req, res) => {
  const dbDetails = await checkDatabaseHealthDetails();
  let schemaStatus: 'ready' | 'incomplete' | 'unchecked' = 'unchecked';

  if (dbDetails.ok) {
    if (!isSchemaVerified()) {
      await ensureDatabaseSchema();
    }
    schemaStatus = isSchemaVerified() ? 'ready' : 'incomplete';
  }

  const healthy = dbDetails.ok && schemaStatus === 'ready';
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    service: 'StudyAI API',
    database: dbDetails.ok ? 'connected' : 'unavailable',
    schema: schemaStatus,
    ...(dbDetails.errorCategory ? { errorCategory: dbDetails.errorCategory } : {}),
  });
});

app.get('/api/diagnostics', async (_req, res) => {
  const dbMeta = getDatabaseDiagnostics();
  const dbDetails = await checkDatabaseHealthDetails();

  let schemaIntegrity: {
    ok: boolean;
    existingTableCount: number;
    missingTables: string[];
    missingColumnsCount?: number;
    schemaWarning?: string;
  } = {
    ok: false,
    existingTableCount: 0,
    missingTables: [],
  };

  if (dbDetails.ok) {
    try {
      if (!isSchemaVerified()) {
        await ensureDatabaseSchema();
      }
      const checked = await verifySchemaIntegrity();
      schemaIntegrity = {
        ok: checked.ok,
        existingTableCount: checked.existingTableCount,
        missingTables: checked.missingTables,
        missingColumnsCount: checked.missingColumnsCount,
        ...(checked.schemaWarning ? { schemaWarning: checked.schemaWarning } : {}),
      };
    } catch {
      schemaIntegrity = { ok: false, existingTableCount: 0, missingTables: [] };
    }
  }

  const healthy = dbDetails.ok && schemaIntegrity.ok;
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    service: 'StudyAI API',
    database: {
      ...dbMeta,
      connected: dbDetails.ok,
      latencyMs: dbDetails.latencyMs ?? null,
      ...(dbDetails.errorCategory ? { errorCategory: dbDetails.errorCategory } : {}),
      ...(dbDetails.errorCode ? { errorCode: dbDetails.errorCode } : {}),
      ...(dbDetails.publicMessage ? { message: dbDetails.publicMessage } : {}),
    },
    schema: schemaIntegrity,
    auth: getFirebaseAdminStatus(),
    environment: {
      nodeEnv: process.env.NODE_ENV || 'development',
      port: Number(process.env.PORT) || 3000,
    },
  });
});

// ========================
// PROFILE & ONBOARDING
// ========================
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  res.json({ user: req.dbUser });
});

const profileUpdateSchema = z.object({
  fullName: z.string().min(1).max(120).optional(),
  institution: z.string().max(180).optional(),
  university: z.string().max(180).optional(),
  degree: z.string().max(120).optional(),
  department: z.string().max(120).optional(),
  academicYear: z.string().max(60).optional(),
  semester: z.string().max(60).optional(),
  examType: z.string().max(80).optional(),
  dailyGoalMinutes: z.number().int().min(15).max(720).optional(),
  onboardingCompleted: z.boolean().optional(),
  themePreference: z.enum(['dark', 'light']).optional(),
  gamificationEnabled: z.boolean().optional(),
  initialSubjects: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        code: z.string().max(40).optional(),
        examDate: optionalDateSchema,
      })
    )
    .optional(),
});

app.put('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid profile details provided.' });
    }
    const { initialSubjects, ...updates } = parsed.data;
    const [updated] = await db
      .update(users)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();

    if (initialSubjects && initialSubjects.length > 0) {
      const existingSubjects = await db
        .select()
        .from(subjects)
        .where(eq(subjects.userId, user.id));
      if (existingSubjects.length === 0) {
        for (const subj of initialSubjects) {
          await db.insert(subjects).values({
            userId: user.id,
            name: subj.name.trim(),
            code: (subj.code || '').trim(),
            examDate: subj.examDate || null,
          });
        }
      }
    }

    if (updates.onboardingCompleted) {
      const existingNotifs = await db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, user.id))
        .limit(1);
      if (existingNotifs.length === 0) {
        await db.insert(notifications).values({
          userId: user.id,
          title: 'Academic profile configured',
          body: 'Upload your first syllabus document to extract units, topics, and exam-ready notes.',
          type: 'info',
        });
      }
    }

    res.json({ user: updated });
  } catch (error) {
    console.error('Failed to update profile:', error);
    res.status(500).json({ error: 'Unable to save profile updates.' });
  }
});

// ========================
// DASHBOARD AGGREGATES
// ========================
app.get('/api/dashboard', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const [snapshot, userConvs, userNotifs] = await Promise.all([
      buildUserAcademicSnapshot(user.id, user.fullName || 'Scholar', user.streakDays),
      db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.userId, user.id))
        .orderBy(desc(aiConversations.updatedAt))
        .limit(3),
      db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, user.id))
        .orderBy(desc(notifications.createdAt))
        .limit(10),
    ]);

    const {
      today,
      userSubjects,
      enrichedTopics,
      subjectSummaries,
      submittedExams,
      dueFlashcards,
      openMistakes,
      userTasks,
      userFocus,
      userSchedules,
      recentLogs,
      latestInsight,
      fallbackNext,
      globalReadiness,
      weakTopics,
      avgMockScore,
      studiedTopicsCount,
    } = snapshot;

    const totalTopics = enrichedTopics.length;
    const overallCompletion =
      totalTopics > 0 ? Math.round((studiedTopicsCount / totalTopics) * 100) : 0;
    const totalNeedsRevision = enrichedTopics.filter(
      (t) => t.status === 'needs_revision' || t.mastery.state === 'needs_revision'
    ).length;
    const masteredTopicsCount = enrichedTopics.filter((t) => t.mastery.state === 'mastered').length;

    const todaysTasks = userTasks.filter((t) => t.scheduledDate === today);

    const focusMinutesToday = userFocus
      .filter((fs) => fs.completedAt.toISOString().slice(0, 10) === today)
      .reduce((acc, fs) => acc + fs.durationMinutes, 0);
    const taskMinutesToday = todaysTasks
      .filter((t) => t.completed)
      .reduce((acc, t) => acc + t.durationMinutes, 0);

    let recentMessages: Array<{
      id: number;
      role: string;
      content: string;
      createdAt: Date;
    }> = [];
    if (userConvs.length > 0) {
      recentMessages = await db
        .select({
          id: aiMessages.id,
          role: aiMessages.role,
          content: aiMessages.content,
          createdAt: aiMessages.createdAt,
        })
        .from(aiMessages)
        .where(
          and(
            eq(aiMessages.conversationId, userConvs[0].id),
            eq(aiMessages.userId, user.id)
          )
        )
        .orderBy(desc(aiMessages.createdAt))
        .limit(4);
      recentMessages.reverse();
    }

    const activeTopicCandidate =
      [...enrichedTopics]
        .filter((t) => t.status === 'in_progress' || t.status === 'needs_revision')
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0] ||
      enrichedTopics.find((t) => t.status === 'not_started') ||
      null;

    const subjectNameMap = new Map(userSubjects.map((s) => [s.id, s.name]));

    const upcomingFromSubjects = subjectSummaries
      .filter((s) => s.examDate && (s.daysLeft ?? -1) >= 0)
      .map((s) => ({
        id: `subj-${s.id}`,
        subjectId: s.id,
        subjectName: s.name,
        title: s.examName || `${s.name} Exam`,
        examDate: s.examDate!,
        daysLeft: s.daysLeft!,
        readinessPercentage: s.readinessPercentage,
        source: 'subject' as const,
      }));

    const upcomingFromSchedules = userSchedules
      .map((ev) => {
        const diffDays = Math.round(
          (new Date(`${ev.examDate}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) /
            86_400_000
        );
        return {
          id: `sched-${ev.id}`,
          subjectId: ev.subjectId,
          subjectName: ev.subjectId ? subjectNameMap.get(ev.subjectId) || 'Course Exam' : 'Academic Exam',
          title: ev.title,
          examDate: ev.examDate,
          daysLeft: diffDays,
          readinessPercentage: ev.subjectId
            ? subjectSummaries.find((s) => s.id === ev.subjectId)?.readinessPercentage ?? null
            : null,
          source: 'calendar' as const,
        };
      })
      .filter((e) => e.daysLeft >= 0);

    const upcomingExams = [...upcomingFromSchedules, ...upcomingFromSubjects]
      .sort((a, b) => a.daysLeft - b.daysLeft)
      .slice(0, 6);

    const recommendations: Array<{
      id: string;
      title: string;
      detail: string;
      to: string;
      cta: string;
      priority: 'high' | 'medium' | 'low';
    }> = [];

    const pendingEvalExam = submittedExams.find((e) =>
      e.recommendation.startsWith('AI descriptive evaluation pending')
    );
    if (pendingEvalExam) {
      recommendations.push({
        id: `pending-eval-${pendingEvalExam.id}`,
        title: `Complete AI grading for "${pendingEvalExam.title}"`,
        detail: 'Descriptive responses are saved and waiting for rubric estimation.',
        to: '/exams',
        cta: 'Review Exam',
        priority: 'high',
      });
    }

    const urgentExamSubject = subjectSummaries
      .filter((s) => s.daysLeft !== null && s.daysLeft >= 0 && s.daysLeft <= 7 && s.preparationPercentage < 85)
      .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999))[0];

    if (urgentExamSubject) {
      recommendations.push({
        id: `urgent-exam-${urgentExamSubject.id}`,
        title: `${urgentExamSubject.name} exam in ${urgentExamSubject.daysLeft} day${urgentExamSubject.daysLeft === 1 ? '' : 's'}`,
        detail: `${urgentExamSubject.completedTopics}/${urgentExamSubject.totalTopics} syllabus topics covered (${urgentExamSubject.preparationPercentage}%). Prioritize pending units now.`,
        to: `/roadmap?subjectId=${urgentExamSubject.id}`,
        cta: 'Open Roadmap',
        priority: 'high',
      });
    }

    if (openMistakes.length > 0) {
      const topMistakeSubjId = openMistakes[0].subjectId;
      const topSubjName = subjectNameMap.get(topMistakeSubjId) || 'your subjects';
      recommendations.push({
        id: 'open-mistakes',
        title: `Review ${openMistakes.length} unresolved mistake${openMistakes.length === 1 ? '' : 's'}`,
        detail: `Recent errors captured from ${topSubjName}. Write reflection notes to lock in weak concepts.`,
        to: '/mistakes',
        cta: 'Open Mistakes',
        priority: 'high',
      });
    }

    if (dueFlashcards.length > 0) {
      recommendations.push({
        id: 'due-flashcards',
        title: `${dueFlashcards.length} flashcard${dueFlashcards.length === 1 ? '' : 's'} due for active recall`,
        detail: 'Spaced-repetition recall strengthens retention before internal tests.',
        to: '/flashcards',
        cta: 'Review Cards',
        priority: 'medium',
      });
    }

    if (weakTopics.length > 0) {
      const firstWeak = weakTopics[0];
      recommendations.push({
        id: `weak-topic-${firstWeak.id}`,
        title: `Revisit "${firstWeak.title}"`,
        detail: `${firstWeak.mastery.weakReason || 'Needs reinforcement'} in ${firstWeak.subjectName}.`,
        to: `/roadmap?subjectId=${firstWeak.subjectId}&topicId=${firstWeak.id}`,
        cta: 'Revise Topic',
        priority: 'medium',
      });
    }

    if (userSubjects.length === 0) {
      recommendations.push({
        id: 'upload-first-syllabus',
        title: 'Upload your first course syllabus',
        detail: 'Extract units and topics automatically to unlock your learning roadmap, notes, and mock tests.',
        to: '/syllabus-upload',
        cta: 'Upload Syllabus',
        priority: 'high',
      });
    } else if (todaysTasks.length === 0) {
      recommendations.push({
        id: 'create-plan',
        title: "Build today's study schedule",
        detail: 'No sessions are scheduled for today yet. Generate a weighted study plan from pending topics.',
        to: '/planner',
        cta: 'Open Planner',
        priority: 'low',
      });
    }

    const aiInsight = latestInsight
      ? {
          content: latestInsight.content,
          recommendedTopicId: latestInsight.recommendedTopicId,
          recommendedSubjectId: latestInsight.recommendedSubjectId,
          recommendedPath: latestInsight.recommendedPath,
          isAiGenerated: latestInsight.isAiGenerated,
          createdAt: latestInsight.createdAt,
        }
      : {
          content: fallbackNext.content,
          recommendedTopicId: fallbackNext.recommendedTopicId,
          recommendedSubjectId: fallbackNext.recommendedSubjectId,
          recommendedPath: fallbackNext.recommendedPath,
          isAiGenerated: false,
          createdAt: null,
        };

    res.json({
      stats: {
        totalSubjects: userSubjects.length,
        overallCompletion,
        overallReadiness: globalReadiness.overallScore,
        streakDays: user.streakDays,
        avgMockScore,
        submittedExamCount: submittedExams.length,
        totalTopics,
        completedTopics: studiedTopicsCount,
        masteredTopics: masteredTopicsCount,
        focusMinutesToday: focusMinutesToday + taskMinutesToday,
        dueFlashcardsCount: dueFlashcards.length,
        openMistakesCount: openMistakes.length,
        needsRevisionCount: totalNeedsRevision,
        xpPoints: user.xpPoints,
        gamificationEnabled: user.gamificationEnabled,
      },
      subjects: subjectSummaries,
      readiness: globalReadiness,
      upcomingExams,
      continueTopic: activeTopicCandidate
        ? {
            id: activeTopicCandidate.id,
            subjectId: activeTopicCandidate.subjectId,
            subjectName: activeTopicCandidate.subjectName,
            title: activeTopicCandidate.title,
            status: activeTopicCandidate.status,
            mastery: activeTopicCandidate.mastery,
          }
        : null,
      todaysTasks,
      allTasksCount: userTasks.length,
      recentExams: submittedExams.slice(0, 5),
      recentConversation: userConvs[0] || null,
      recentMessages,
      weakTopics: weakTopics.slice(0, 6),
      aiInsight,
      roadmapSummary: {
        totalTopics,
        studiedTopics: studiedTopicsCount,
        masteredTopics: masteredTopicsCount,
        needsRevisionTopics: totalNeedsRevision,
      },
      activityFeed: recentLogs,
      recommendations: recommendations.slice(0, 4),
      notifications: userNotifs,
    });
  } catch (error) {
    console.error('Dashboard load error:', error);
    res.status(500).json({ error: 'Unable to load dashboard metrics.' });
  }
});

// ========================
// NOTIFICATIONS
// ========================
app.get('/api/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.dbUser!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(20);
    res.json({ notifications: rows });
  } catch {
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

app.post('/api/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.userId, req.dbUser!.id));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to mark notifications as read.' });
  }
});

app.post('/api/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid notification ID.' });
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, id), eq(notifications.userId, req.dbUser!.id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

app.delete('/api/notifications/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid notification ID.' });
    await db
      .delete(notifications)
      .where(and(eq(notifications.id, id), eq(notifications.userId, req.dbUser!.id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete notification.' });
  }
});

// ========================
// SYLLABUS UPLOAD, ANALYSIS & CONFIRMATION
// ========================
app.get('/api/syllabus', requireAuth, async (req: AuthRequest, res) => {
  try {
    const docs = await db
      .select()
      .from(syllabusDocuments)
      .where(eq(syllabusDocuments.userId, req.dbUser!.id))
      .orderBy(desc(syllabusDocuments.createdAt));
    res.json({ documents: docs });
  } catch {
    res.status(500).json({ error: 'Unable to load uploaded syllabus documents.' });
  }
});

app.delete('/api/syllabus/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid syllabus document ID.' });
    const deleted = await db
      .delete(syllabusDocuments)
      .where(and(eq(syllabusDocuments.id, id), eq(syllabusDocuments.userId, req.dbUser!.id)))
      .returning({ id: syllabusDocuments.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Syllabus document not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete syllabus document.' });
  }
});

app.post(
  '/api/syllabus/analyze',
  requireAuth,
  upload.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      if (!checkAiRateLimit(user.id)) {
        return sendSyllabusError(
          res,
          429,
          'Too many AI requests. Please wait a minute before retrying.'
        );
      }

      const manualText =
        typeof req.body?.manualText === 'string' ? req.body.manualText.trim() : '';
      const file = req.file;

      if (!file && !manualText) {
        return sendSyllabusError(
          res,
          400,
          'Please upload a PDF, DOCX, PNG/JPG file or enter syllabus text.'
        );
      }

      if (!file && manualText.length < 10) {
        return sendSyllabusError(
          res,
          400,
          'Please enter at least 10 characters of syllabus content to analyze.'
        );
      }

      let rawText = manualText;
      let fileBase64: string | undefined;
      let mimeType: string | undefined;
      let fileName = 'manual-entry.txt';
      let fileType = 'manual';

      if (file) {
        fileName = sanitizeFileName(file.originalname, 'uploaded-syllabus');
        if (!file.buffer || file.buffer.length === 0 || file.size === 0) {
          return sendSyllabusError(
            res,
            400,
            'The uploaded file is empty (0 bytes). Please upload a valid syllabus file.'
          );
        }

        const ext = path.extname(fileName).toLowerCase();
        if (ext === '.doc') {
          return sendSyllabusError(
            res,
            400,
            'Legacy .doc format is not supported. Please save as .docx or .pdf, or paste the syllabus text directly.'
          );
        }

        const allowedMime = [
          'application/pdf',
          'image/png',
          'image/jpeg',
          'image/jpg',
          'image/webp',
          'text/plain',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/octet-stream',
        ];
        const allowedExt = ['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.txt'];
        const hasSupportedExt = allowedExt.includes(ext);
        const hasSupportedMime = allowedMime.includes(file.mimetype);

        if (!hasSupportedExt && !hasSupportedMime) {
          return sendSyllabusError(
            res,
            400,
            'Unsupported file format. Please upload PDF, DOCX, PNG, JPG, WEBP, or TXT.'
          );
        }
        if (file.mimetype === 'application/octet-stream' && !hasSupportedExt) {
          return sendSyllabusError(
            res,
            400,
            'Unsupported file extension. Please upload PDF, DOCX, PNG, JPG, WEBP, or TXT.'
          );
        }

        if (
          ext === '.docx' ||
          file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ) {
          fileType = 'docx';
          try {
            const extracted = await mammoth.extractRawText({ buffer: file.buffer });
            rawText = [extracted.value?.trim(), manualText].filter(Boolean).join('\n\n');
          } catch (docxErr) {
            console.error('DOCX extraction error:', docxErr);
            return sendSyllabusError(
              res,
              400,
              'Could not extract text from this DOCX file. Please verify it is not corrupted or password-protected.'
            );
          }
          if (!rawText.trim()) {
            return sendSyllabusError(
              res,
              400,
              'No readable text could be extracted from this DOCX file.'
            );
          }
        } else if (ext === '.txt' || file.mimetype === 'text/plain') {
          fileType = 'text';
          rawText = [file.buffer.toString('utf-8').trim(), manualText]
            .filter(Boolean)
            .join('\n\n');
          if (!rawText.trim()) {
            return sendSyllabusError(res, 400, 'The uploaded text file is empty.');
          }
        } else if (ext === '.pdf' || file.mimetype === 'application/pdf') {
          if (!validateBinaryMagicBytes(file.buffer, 'pdf')) {
            return sendSyllabusError(
              res,
              400,
              'The uploaded PDF file appears to be corrupted or invalid.'
            );
          }
          fileType = 'pdf';
          fileBase64 = file.buffer.toString('base64');
          mimeType = 'application/pdf';
        } else {
          fileType = 'image';
          mimeType =
            file.mimetype && file.mimetype.startsWith('image/')
              ? file.mimetype === 'image/jpg'
                ? 'image/jpeg'
                : file.mimetype
              : ext === '.png'
                ? 'image/png'
                : ext === '.webp'
                  ? 'image/webp'
                  : 'image/jpeg';

          const imageKind =
            mimeType === 'image/png'
              ? 'png'
              : mimeType === 'image/webp'
                ? 'webp'
                : 'jpeg';
          if (!validateBinaryMagicBytes(file.buffer, imageKind)) {
            return sendSyllabusError(
              res,
              400,
              'The uploaded image file appears to be corrupted or unreadable.'
            );
          }
          fileBase64 = file.buffer.toString('base64');
        }
      }

      const lockKey = `syllabus:${fileName}:${rawText.slice(0, 80)}`;
      const analysis = await runWithUserAiLock(user.id, lockKey, () =>
        extractAndParseSyllabus({
          rawText: rawText || undefined,
          fileBase64,
          mimeType,
          fileName,
        })
      );

      if (
        !analysis?.parsed ||
        !analysis.parsed.subjectName ||
        !Array.isArray(analysis.parsed.units) ||
        analysis.parsed.units.length === 0
      ) {
        return sendSyllabusError(
          res,
          422,
          'Could not extract structured units and topics from this syllabus. Please verify the document or paste the text directly.'
        );
      }

      const [docRecord] = await db
        .insert(syllabusDocuments)
        .values({
          userId: user.id,
          title: analysis.parsed.subjectName || fileName,
          fileName,
          fileType,
          extractedText: analysis.extractedText || rawText || '',
          parsedJson: analysis.parsed,
          status: 'pending_review',
        })
        .returning();

      if (!docRecord || !docRecord.parsedJson) {
        return sendSyllabusError(
          res,
          500,
          'Syllabus was analyzed, but failed to persist the extracted document record.'
        );
      }

      res.status(200).json({
        success: true,
        message: 'Syllabus analyzed successfully',
        data: {
          subjects: analysis.subjects,
          document: docRecord,
        },
        document: docRecord,
      });
    } catch (error) {
      console.error('Syllabus analyze failed:', error);
      const status =
        error instanceof DuplicateAiRequestError
          ? 409
          : error instanceof AiQuotaExceededError
            ? 429
            : error instanceof AiTimeoutError
              ? 504
              : error instanceof SyllabusExtractionValidationError
                ? 422
                : 500;
      const detail =
        error instanceof Error
          ? error.message
          : 'Syllabus extraction failed. Please check the document and try again.';
      return sendSyllabusError(res, status, detail);
    }
  }
);

const confirmSyllabusSchema = z.object({
  subjectName: z.string().min(1).max(160),
  subjectCode: z.string().max(40).nullable().optional(),
  credits: z.number().int().min(0).max(30).nullable().optional(),
  examDate: optionalDateSchema,
  examName: z.string().max(120).optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
  units: z
    .array(
      z.object({
        unitNumber: z.string().min(1),
        title: z.string().min(1),
        description: z.string().optional(),
        weightageMarks: z.number().int().nullable().optional(),
        chapters: z.array(
          z.object({
            chapterTitle: z.string().min(1),
            topics: z.array(
              z.object({
                title: z.string().min(1),
                subtopics: z.array(z.string()).default([]),
                learningObjectives: z.string().optional(),
              })
            ),
          })
        ),
      })
    )
    .min(1),
});

app.post('/api/syllabus/:id/confirm', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const docId = parsePositiveIntId(req.params.id);
    if (!docId) {
      return res.status(400).json({ error: 'Invalid syllabus document ID.' });
    }
    const [existingDoc] = await db
      .select()
      .from(syllabusDocuments)
      .where(and(eq(syllabusDocuments.id, docId), eq(syllabusDocuments.userId, user.id)));

    if (!existingDoc) {
      return res.status(404).json({ error: 'Syllabus document not found.' });
    }

    const parsed = confirmSyllabusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please provide at least one valid unit and topic.' });
    }

    const data = parsed.data;
    const baseParsedJson =
      existingDoc.parsedJson && typeof existingDoc.parsedJson === 'object'
        ? existingDoc.parsedJson
        : { subjectName: data.subjectName, units: [] };

    const updatedParsedJson: ParsedSyllabusStructure = {
      ...baseParsedJson,
      subjectName: data.subjectName,
      subjectCode: data.subjectCode ?? null,
      credits: data.credits ?? null,
      units: data.units,
    };

    const createdSubject = await db.transaction(async (tx) => {
      await tx
        .update(syllabusDocuments)
        .set({
          title: data.subjectName,
          parsedJson: updatedParsedJson,
          status: 'confirmed',
        })
        .where(and(eq(syllabusDocuments.id, docId), eq(syllabusDocuments.userId, user.id)));

      const [subj] = await tx
        .insert(subjects)
        .values({
          userId: user.id,
          syllabusDocumentId: docId,
          name: data.subjectName.trim(),
          code: (data.subjectCode || '').trim(),
          credits: data.credits ?? null,
          examDate: data.examDate || null,
          examName: data.examName || user.examType || 'Internal Assessment',
          difficulty: data.difficulty || 'medium',
        })
        .returning();

      let topicCounter = 0;
      for (let uIdx = 0; uIdx < data.units.length; uIdx++) {
        const unit = data.units[uIdx];
        const [createdUnit] = await tx
          .insert(syllabusUnits)
          .values({
            subjectId: subj.id,
            userId: user.id,
            unitNumber: unit.unitNumber,
            title: unit.title,
            description: unit.description || '',
            weightageMarks: unit.weightageMarks ?? null,
            orderIndex: uIdx,
          })
          .returning();

        for (const chapter of unit.chapters) {
          for (const topic of chapter.topics) {
            await tx.insert(syllabusTopics).values({
              unitId: createdUnit.id,
              subjectId: subj.id,
              userId: user.id,
              chapterTitle: chapter.chapterTitle,
              title: topic.title,
              subtopics: topic.subtopics || [],
              learningObjectives: topic.learningObjectives || '',
              status: 'not_started',
              orderIndex: topicCounter++,
            });
          }
        }
      }

      await tx.insert(notifications).values({
        userId: user.id,
        title: `Syllabus confirmed: ${subj.name}`,
        body: `${data.units.length} units and ${topicCounter} topics added to your learning workspace.`,
        type: 'success',
      });

      return subj;
    });

    res.json({ subject: createdSubject });
  } catch (error) {
    console.error('Failed to confirm syllabus:', error);
    res.status(500).json({ error: 'Unable to save confirmed syllabus.' });
  }
});

// ========================
// SUBJECTS, UNITS & TOPICS
// ========================
app.get('/api/subjects', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const snapshot = await buildUserAcademicSnapshot(user.id, user.fullName || 'Scholar', user.streakDays);
    res.json({ subjects: snapshot.subjectSummaries });
  } catch {
    res.status(500).json({ error: 'Failed to load subjects.' });
  }
});

app.post('/api/subjects', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      name: z.string().min(1).max(160),
      code: z.string().max(40).optional(),
      examDate: optionalDateSchema,
      examName: z.string().max(120).optional(),
      difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid subject details.' });
    }
    const [created] = await db
      .insert(subjects)
      .values({
        userId: req.dbUser!.id,
        name: parsed.data.name.trim(),
        code: (parsed.data.code || '').trim(),
        examDate: parsed.data.examDate || null,
        examName: parsed.data.examName || 'Internal Assessment',
        difficulty: parsed.data.difficulty || 'medium',
      })
      .returning();
    res.json({ subject: created });
  } catch {
    res.status(500).json({ error: 'Failed to create subject.' });
  }
});

app.patch('/api/subjects/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid subject ID.' });
    const schema = z.object({
      name: z.string().min(1).max(160).optional(),
      code: z.string().max(40).optional(),
      examDate: optionalDateSchema,
      examName: z.string().max(120).optional(),
      difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid update data.' });
    }
    const [updated] = await db
      .update(subjects)
      .set(parsed.data)
      .where(and(eq(subjects.id, id), eq(subjects.userId, req.dbUser!.id)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Subject not found.' });
    res.json({ subject: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update subject.' });
  }
});

app.delete('/api/subjects/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid subject ID.' });
    const deleted = await db
      .delete(subjects)
      .where(and(eq(subjects.id, id), eq(subjects.userId, req.dbUser!.id)))
      .returning({ id: subjects.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Subject not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete subject.' });
  }
});

app.get('/api/subjects/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const subjectId = parsePositiveIntId(req.params.id);
    if (!subjectId) return res.status(400).json({ error: 'Invalid subject ID.' });
    const [subject] = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, subjectId), eq(subjects.userId, user.id)));
    if (!subject) {
      return res.status(404).json({ error: 'Subject not found.' });
    }

    const [units, materials, subjectQuestions, snapshot] = await Promise.all([
      db
        .select()
        .from(syllabusUnits)
        .where(and(eq(syllabusUnits.subjectId, subjectId), eq(syllabusUnits.userId, user.id)))
        .orderBy(syllabusUnits.orderIndex),
      db
        .select()
        .from(studyMaterials)
        .where(and(eq(studyMaterials.subjectId, subjectId), eq(studyMaterials.userId, user.id))),
      db
        .select()
        .from(questions)
        .where(and(eq(questions.subjectId, subjectId), eq(questions.userId, user.id)))
        .orderBy(desc(questions.createdAt)),
      buildUserAcademicSnapshot(user.id, user.fullName || 'Scholar', user.streakDays),
    ]);

    const materialMap = new Map<number, (typeof materials)[number]>();
    for (const m of materials) {
      materialMap.set(m.topicId, m);
    }

    const subjectTopics = snapshot.enrichedTopics.filter((t) => t.subjectId === subjectId);
    const subjectSummary = snapshot.subjectSummaries.find((s) => s.id === subjectId);

    const unitsWithTopics = units.map((u) => {
      const uTopics = subjectTopics
        .filter((t) => t.unitId === u.id)
        .map((t) => ({
          ...t,
          studyMaterial: materialMap.get(t.id) || null,
        }));
      const completed = uTopics.filter((t) => t.status === 'completed' || t.studiedCompleted).length;
      return {
        ...u,
        topics: uTopics,
        completedTopics: completed,
        totalTopics: uTopics.length,
        completionPercentage:
          uTopics.length > 0 ? Math.round((completed / uTopics.length) * 100) : 0,
      };
    });

    res.json({
      subject: subjectSummary || subject,
      units: unitsWithTopics,
      questions: subjectQuestions,
    });
  } catch (error) {
    console.error('Subject workspace error:', error);
    res.status(500).json({ error: 'Failed to load subject workspace.' });
  }
});

app.post('/api/subjects/:id/units', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const subjectId = parsePositiveIntId(req.params.id);
    if (!subjectId) return res.status(400).json({ error: 'Invalid subject ID.' });
    const schema = z.object({
      unitNumber: z.string().min(1).max(30),
      title: z.string().min(1).max(160),
      description: z.string().max(400).optional(),
      topics: z.array(z.string().min(1).max(200)).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid unit details.' });
    }
    const [subj] = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, subjectId), eq(subjects.userId, user.id)));
    if (!subj) return res.status(404).json({ error: 'Subject not found.' });

    const createdUnit = await db.transaction(async (tx) => {
      const existingUnits = await tx
        .select()
        .from(syllabusUnits)
        .where(and(eq(syllabusUnits.subjectId, subjectId), eq(syllabusUnits.userId, user.id)));

      const [unitRow] = await tx
        .insert(syllabusUnits)
        .values({
          subjectId,
          userId: user.id,
          unitNumber: parsed.data.unitNumber.trim(),
          title: parsed.data.title.trim(),
          description: (parsed.data.description || '').trim(),
          orderIndex: existingUnits.length,
        })
        .returning();

      if (parsed.data.topics && parsed.data.topics.length > 0) {
        for (let i = 0; i < parsed.data.topics.length; i++) {
          await tx.insert(syllabusTopics).values({
            unitId: unitRow.id,
            subjectId,
            userId: user.id,
            chapterTitle: parsed.data.title.trim(),
            title: parsed.data.topics[i].trim(),
            subtopics: [],
            status: 'not_started',
            orderIndex: i,
          });
        }
      }

      return unitRow;
    });

    res.json({ unit: createdUnit });
  } catch {
    res.status(500).json({ error: 'Failed to add unit.' });
  }
});

app.delete('/api/units/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid unit ID.' });
    const deleted = await db
      .delete(syllabusUnits)
      .where(and(eq(syllabusUnits.id, id), eq(syllabusUnits.userId, req.dbUser!.id)))
      .returning({ id: syllabusUnits.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Unit not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete unit.' });
  }
});

app.post('/api/units/:id/topics', requireAuth, async (req: AuthRequest, res) => {
  try {
    const unitId = parsePositiveIntId(req.params.id);
    if (!unitId) return res.status(400).json({ error: 'Invalid unit ID.' });
    const schema = z.object({
      title: z.string().min(1).max(200),
      chapterTitle: z.string().max(160).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid topic title.' });

    const [unit] = await db
      .select()
      .from(syllabusUnits)
      .where(and(eq(syllabusUnits.id, unitId), eq(syllabusUnits.userId, req.dbUser!.id)));
    if (!unit) return res.status(404).json({ error: 'Unit not found.' });

    const existingTopics = await db
      .select()
      .from(syllabusTopics)
      .where(and(eq(syllabusTopics.unitId, unitId), eq(syllabusTopics.userId, req.dbUser!.id)));

    const [created] = await db
      .insert(syllabusTopics)
      .values({
        unitId: unit.id,
        subjectId: unit.subjectId,
        userId: req.dbUser!.id,
        chapterTitle: (parsed.data.chapterTitle || unit.title).trim(),
        title: parsed.data.title.trim(),
        subtopics: [],
        status: 'not_started',
        orderIndex: existingTopics.length,
      })
      .returning();

    res.json({ topic: created });
  } catch {
    res.status(500).json({ error: 'Failed to add topic.' });
  }
});

app.delete('/api/topics/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid topic ID.' });
    const deleted = await db
      .delete(syllabusTopics)
      .where(and(eq(syllabusTopics.id, id), eq(syllabusTopics.userId, req.dbUser!.id)))
      .returning({ id: syllabusTopics.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Topic not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete topic.' });
  }
});

app.patch('/api/topics/:id/status', requireAuth, async (req: AuthRequest, res) => {
  try {
    const topicId = parsePositiveIntId(req.params.id);
    if (!topicId) return res.status(400).json({ error: 'Invalid topic ID.' });
    const schema = z.object({
      status: z.enum(['not_started', 'in_progress', 'completed', 'needs_revision']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid topic status.' });
    }
    const [updated] = await db
      .update(syllabusTopics)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, req.dbUser!.id)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Topic not found.' });
    res.json({ topic: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update topic status.' });
  }
});

// ========================
// AI STUDY MATERIALS & NOTES LIBRARY
// ========================
app.post('/api/topics/:id/generate-notes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (!checkAiRateLimit(user.id)) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
    }

    const topicId = parsePositiveIntId(req.params.id);
    if (!topicId) return res.status(400).json({ error: 'Invalid topic ID.' });
    const modeSchema = z.object({
      mode: z.enum(['standard', 'simplify', 'expand']).default('standard'),
    });
    const parsedBody = modeSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Invalid generation mode.' });
    }
    const { mode } = parsedBody.data;

    const [topic] = await db
      .select()
      .from(syllabusTopics)
      .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)));
    if (!topic) return res.status(404).json({ error: 'Topic not found.' });

    const [[unit], [subject]] = await Promise.all([
      db
        .select()
        .from(syllabusUnits)
        .where(and(eq(syllabusUnits.id, topic.unitId), eq(syllabusUnits.userId, user.id))),
      db
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, topic.subjectId), eq(subjects.userId, user.id))),
    ]);

    const generated = await runWithUserAiLock(user.id, `notes:${topicId}:${mode}`, () =>
      generateTopicStudyMaterial({
        subjectName: subject?.name || 'Academic Subject',
        unitTitle: unit?.title || 'Unit',
        topicTitle: topic.title,
        subtopics: topic.subtopics || [],
        degree: user.degree,
        department: user.department,
        examType: user.examType,
        mode,
      })
    );

    const material = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(studyMaterials)
        .where(and(eq(studyMaterials.topicId, topicId), eq(studyMaterials.userId, user.id)))
        .limit(1);

      let saved;
      if (existing.length > 0) {
        const [updated] = await tx
          .update(studyMaterials)
          .set({ ...generated, updatedAt: new Date() })
          .where(and(eq(studyMaterials.id, existing[0].id), eq(studyMaterials.userId, user.id)))
          .returning();
        saved = updated;
      } else {
        const [inserted] = await tx
          .insert(studyMaterials)
          .values({
            topicId,
            subjectId: topic.subjectId,
            userId: user.id,
            ...generated,
          })
          .returning();
        saved = inserted;
      }

      if (topic.status === 'not_started') {
        await tx
          .update(syllabusTopics)
          .set({ status: 'in_progress', updatedAt: new Date() })
          .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)));
      }

      return saved;
    });

    res.json({ material });
  } catch (error) {
    console.error('Notes generation error:', error);
    const status = getAiErrorHttpStatus(error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Failed to generate study material.',
    });
  }
});

app.patch('/api/materials/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid study note ID.' });
    const schema = z.object({
      simpleExplanation: z.string().min(1).max(10000).optional(),
      detailedExplanation: z.string().max(30000).optional(),
      revisionSummary: z.string().max(8000).optional(),
      answer2Marks: z.string().max(6000).optional(),
      answer5Marks: z.string().max(12000).optional(),
      answer10Marks: z.string().max(25000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid study note fields.' });

    const [updated] = await db
      .update(studyMaterials)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(studyMaterials.id, id), eq(studyMaterials.userId, req.dbUser!.id)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Study note not found.' });
    res.json({ material: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update study note.' });
  }
});

app.delete('/api/materials/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid study note ID.' });
    const deleted = await db
      .delete(studyMaterials)
      .where(and(eq(studyMaterials.id, id), eq(studyMaterials.userId, req.dbUser!.id)))
      .returning({ id: studyMaterials.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Study note not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete study note.' });
  }
});

app.post('/api/materials/:id/toggle-save', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid study note ID.' });
    const [existing] = await db
      .select()
      .from(studyMaterials)
      .where(and(eq(studyMaterials.id, id), eq(studyMaterials.userId, req.dbUser!.id)));
    if (!existing) return res.status(404).json({ error: 'Study note not found.' });

    const [updated] = await db
      .update(studyMaterials)
      .set({ isSaved: !existing.isSaved, updatedAt: new Date() })
      .where(and(eq(studyMaterials.id, id), eq(studyMaterials.userId, req.dbUser!.id)))
      .returning();
    res.json({ material: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update saved state.' });
  }
});

app.get('/api/notes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const [notes, subs, topics] = await Promise.all([
      db
        .select()
        .from(studyMaterials)
        .where(eq(studyMaterials.userId, user.id))
        .orderBy(desc(studyMaterials.updatedAt)),
      db.select().from(subjects).where(eq(subjects.userId, user.id)),
      db.select().from(syllabusTopics).where(eq(syllabusTopics.userId, user.id)),
    ]);

    const subMap = new Map(subs.map((s) => [s.id, s]));
    const topicMap = new Map(topics.map((t) => [t.id, t]));

    const enriched = notes.map((n) => ({
      ...n,
      subjectName: subMap.get(n.subjectId)?.name || 'Subject',
      topicTitle: topicMap.get(n.topicId)?.title || 'Topic',
    }));

    res.json({ notes: enriched });
  } catch {
    res.status(500).json({ error: 'Failed to load notes library.' });
  }
});

// ========================
// AI DOUBT SOLVER
// ========================
app.get('/api/tutor/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const convs = await db
      .select()
      .from(aiConversations)
      .where(eq(aiConversations.userId, req.dbUser!.id))
      .orderBy(desc(aiConversations.updatedAt));
    res.json({ conversations: convs });
  } catch {
    res.status(500).json({ error: 'Failed to load conversations.' });
  }
});

app.get('/api/tutor/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const [conv] = await db
      .select()
      .from(aiConversations)
      .where(and(eq(aiConversations.id, id), eq(aiConversations.userId, req.dbUser!.id)));
    if (!conv) return res.status(404).json({ error: 'Conversation not found.' });

    const messages = await db
      .select()
      .from(aiMessages)
      .where(and(eq(aiMessages.conversationId, id), eq(aiMessages.userId, req.dbUser!.id)))
      .orderBy(aiMessages.createdAt);

    res.json({ conversation: conv, messages });
  } catch {
    res.status(500).json({ error: 'Failed to load conversation messages.' });
  }
});

app.delete('/api/tutor/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const deleted = await db
      .delete(aiConversations)
      .where(and(eq(aiConversations.id, id), eq(aiConversations.userId, req.dbUser!.id)))
      .returning({ id: aiConversations.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Conversation not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete conversation.' });
  }
});

app.post(
  '/api/tutor/ask',
  requireAuth,
  upload.single('attachment'),
  async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      if (!checkAiRateLimit(user.id)) {
        return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
      }

      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (question.length > 8000) {
        return res.status(400).json({ error: 'Question is too long (maximum 8000 characters).' });
      }
      const conversationId = req.body?.conversationId
        ? parsePositiveIntId(req.body.conversationId)
        : null;
      if (req.body?.conversationId && !conversationId) {
        return res.status(400).json({ error: 'Invalid conversation ID.' });
      }
      const subjectId = req.body?.subjectId ? parsePositiveIntId(req.body.subjectId) : null;
      if (req.body?.subjectId && !subjectId) {
        return res.status(400).json({ error: 'Invalid subject ID.' });
      }
      const topicId = req.body?.topicId ? parsePositiveIntId(req.body.topicId) : null;
      if (req.body?.topicId && !topicId) {
        return res.status(400).json({ error: 'Invalid topic ID.' });
      }
      const allowedModes = [
        'teach',
        'simple',
        'deep',
        'socratic',
        'hint',
        'exam',
        'revision',
        'viva',
        'doubt',
        'compare',
        'beginner',
        'detailed',
        'step_by_step',
      ];
      const explanationMode =
        typeof req.body?.explanationMode === 'string' &&
        allowedModes.includes(req.body.explanationMode)
          ? req.body.explanationMode
          : 'teach';

      if (!question && !req.file) {
        return res.status(400).json({ error: 'Please enter a doubt or attach a question file.' });
      }

      let attachmentText: string | undefined;
      let attachmentBase64: string | undefined;
      let attachmentMimeType: string | undefined;
      let attachmentName: string | undefined;

      if (req.file) {
        if (!req.file.buffer || req.file.buffer.length === 0 || req.file.size === 0) {
          return res.status(400).json({ error: 'The attached file is empty (0 bytes).' });
        }
        attachmentName = sanitizeFileName(req.file.originalname, 'attachment');
        const ext = path.extname(attachmentName).toLowerCase();
        if (ext === '.docx' || req.file.mimetype.includes('wordprocessingml')) {
          try {
            const extracted = await mammoth.extractRawText({ buffer: req.file.buffer });
            attachmentText = extracted.value;
          } catch {
            return res.status(400).json({ error: 'Could not extract text from the uploaded DOCX.' });
          }
          if (!attachmentText.trim()) {
            return res.status(400).json({ error: 'Uploaded DOCX contained no readable text.' });
          }
        } else if (ext === '.txt' || req.file.mimetype === 'text/plain') {
          attachmentText = req.file.buffer.toString('utf-8');
          if (!attachmentText.trim()) {
            return res.status(400).json({ error: 'Uploaded text file is empty.' });
          }
        } else if (ext === '.pdf' || req.file.mimetype === 'application/pdf') {
          if (!validateBinaryMagicBytes(req.file.buffer, 'pdf')) {
            return res.status(400).json({ error: 'Invalid or corrupted PDF attachment.' });
          }
          attachmentBase64 = req.file.buffer.toString('base64');
          attachmentMimeType = 'application/pdf';
        } else if (
          ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ||
          req.file.mimetype.startsWith('image/')
        ) {
          const mime =
            req.file.mimetype && req.file.mimetype.startsWith('image/')
              ? req.file.mimetype === 'image/jpg'
                ? 'image/jpeg'
                : req.file.mimetype
              : ext === '.png'
                ? 'image/png'
                : ext === '.webp'
                  ? 'image/webp'
                  : 'image/jpeg';
          const kind = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpeg';
          if (!validateBinaryMagicBytes(req.file.buffer, kind)) {
            return res.status(400).json({ error: 'Invalid or corrupted image attachment.' });
          }
          attachmentBase64 = req.file.buffer.toString('base64');
          attachmentMimeType = mime;
        } else {
          return res.status(400).json({ error: 'Unsupported attachment file format.' });
        }
      }

      if (conversationId) {
        const [existingConv] = await db
          .select()
          .from(aiConversations)
          .where(and(eq(aiConversations.id, conversationId), eq(aiConversations.userId, user.id)));
        if (!existingConv) return res.status(404).json({ error: 'Conversation not found.' });
      }

      const contextParts: string[] = [];
      let resolvedSubjectId = subjectId;
      if (subjectId) {
        const [subj] = await db
          .select()
          .from(subjects)
          .where(and(eq(subjects.id, subjectId), eq(subjects.userId, user.id)));
        if (!subj) {
          return res.status(404).json({ error: 'Selected subject not found.' });
        }
        const topics = await db
          .select()
          .from(syllabusTopics)
          .where(and(eq(syllabusTopics.subjectId, subjectId), eq(syllabusTopics.userId, user.id)))
          .limit(20);
        contextParts.push(`Subject: ${subj.name} (${subj.code})\nSyllabus topics: ${topics.map((t) => t.title).join(', ')}`);
      }

      if (topicId) {
        const [topic] = await db
          .select()
          .from(syllabusTopics)
          .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)));
        if (!topic) return res.status(404).json({ error: 'Selected topic not found.' });
        resolvedSubjectId = resolvedSubjectId ?? topic.subjectId;
        const [mat] = await db
          .select()
          .from(studyMaterials)
          .where(and(eq(studyMaterials.topicId, topic.id), eq(studyMaterials.userId, user.id)))
          .limit(1);
        const topicMistakes = await db
          .select()
          .from(mistakeEntries)
          .where(and(eq(mistakeEntries.userId, user.id), eq(mistakeEntries.topicId, topic.id)))
          .limit(4);
        contextParts.push(
          [
            `Focused Topic: ${topic.title}`,
            topic.subtopics?.length ? `Subtopics: ${topic.subtopics.join(', ')}` : '',
            mat?.revisionSummary ? `Study Summary: ${mat.revisionSummary.slice(0, 600)}` : '',
            topicMistakes.length
              ? `Recent Mistakes on this topic: ${topicMistakes.map((m) => m.questionText.slice(0, 90)).join(' | ')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n')
        );
      }

      const subjectContext = contextParts.length > 0 ? contextParts.join('\n\n') : undefined;

      const priorMessages = conversationId
        ? await db
            .select()
            .from(aiMessages)
            .where(and(eq(aiMessages.conversationId, conversationId), eq(aiMessages.userId, user.id)))
            .orderBy(aiMessages.createdAt)
        : [];

      const userMsgText = question || `Please analyze the attached file: ${attachmentName}`;

      const aiReply = await runWithUserAiLock(
        user.id,
        `tutor:${conversationId || 'new'}:${userMsgText.slice(0, 60)}`,
        () =>
          solveAcademicDoubt({
            question: userMsgText,
            explanationMode,
            subjectContext,
            history: priorMessages.map((m) => ({
              role: m.role as 'user' | 'assistant',
              content: m.content,
            })),
            attachmentText,
            attachmentBase64,
            attachmentMimeType,
          })
      );

      const persisted = await db.transaction(async (tx) => {
        let convId = conversationId;
        if (!convId) {
          const title = (question || attachmentName || 'Academic Doubt').slice(0, 70);
          const [newConv] = await tx
            .insert(aiConversations)
            .values({
              userId: user.id,
              subjectId: resolvedSubjectId,
              title,
              explanationMode,
            })
            .returning();
          convId = newConv.id;
        } else {
          await tx
            .update(aiConversations)
            .set({ updatedAt: new Date(), explanationMode, subjectId: resolvedSubjectId })
            .where(and(eq(aiConversations.id, convId), eq(aiConversations.userId, user.id)));
        }

        const [savedUserMsg] = await tx
          .insert(aiMessages)
          .values({
            conversationId: convId,
            userId: user.id,
            role: 'user',
            content: userMsgText,
            attachmentName: attachmentName || null,
          })
          .returning();

        const [savedAssistantMsg] = await tx
          .insert(aiMessages)
          .values({
            conversationId: convId,
            userId: user.id,
            role: 'assistant',
            content:
              aiReply.answer || 'No response generated. Please try rephrasing your question.',
            followUps: Array.isArray(aiReply.followUps) ? aiReply.followUps : [],
          })
          .returning();

        return {
          conversationId: convId,
          userMessage: savedUserMsg,
          assistantMessage: savedAssistantMsg,
        };
      });

      await logUserActivity({
        userId: user.id,
        subjectId: resolvedSubjectId,
        topicId,
        eventType: 'tutor_asked',
        title: `AI Tutor (${explanationMode})`,
        detail: userMsgText.slice(0, 120),
        xpDelta: 5,
      });

      res.json(persisted);
    } catch (error) {
      console.error('Tutor ask failed:', error);
      const status = getAiErrorHttpStatus(error);
      res.status(status).json({
        error: error instanceof Error ? error.message : 'Unable to resolve doubt right now.',
      });
    }
  }
);

// ========================
// STUDY PLANNER
// ========================
app.get('/api/planner', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tasks = await db
      .select()
      .from(studyTasks)
      .where(eq(studyTasks.userId, req.dbUser!.id))
      .orderBy(studyTasks.scheduledDate, studyTasks.id);
    res.json({ tasks });
  } catch {
    res.status(500).json({ error: 'Failed to load study schedule.' });
  }
});

app.post('/api/planner/tasks', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const schema = z.object({
      subjectId: z.number().int().positive().nullable().optional(),
      title: z.string().trim().min(1).max(200),
      taskType: z.enum(['study', 'revision', 'practice', 'break']).default('study'),
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      durationMinutes: z.number().int().min(5).max(360).default(45),
      priority: z.enum(['high', 'medium', 'low']).default('medium'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid study task data.' });
    if (parsed.data.subjectId) {
      const [subj] = await db
        .select({ id: subjects.id })
        .from(subjects)
        .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
      if (!subj) return res.status(404).json({ error: 'Selected subject not found.' });
    }
    const [task] = await db
      .insert(studyTasks)
      .values({ userId: user.id, ...parsed.data })
      .returning();
    res.json({ task });
  } catch {
    res.status(500).json({ error: 'Failed to create study task.' });
  }
});

app.patch('/api/planner/tasks/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid task ID.' });
    const schema = z.object({
      completed: z.boolean().optional(),
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      title: z.string().trim().min(1).max(200).optional(),
      durationMinutes: z.number().int().min(5).max(360).optional(),
      priority: z.enum(['high', 'medium', 'low']).optional(),
      taskType: z.enum(['study', 'revision', 'practice', 'break']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid task update.' });
    const updates: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.completed !== undefined) {
      updates.completedAt = parsed.data.completed ? new Date() : null;
    }
    const [task] = await db
      .update(studyTasks)
      .set(updates)
      .where(and(eq(studyTasks.id, id), eq(studyTasks.userId, req.dbUser!.id)))
      .returning();
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    res.json({ task });
  } catch {
    res.status(500).json({ error: 'Failed to update study task.' });
  }
});

app.delete('/api/planner/tasks/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid task ID.' });
    const deleted = await db
      .delete(studyTasks)
      .where(and(eq(studyTasks.id, id), eq(studyTasks.userId, req.dbUser!.id)))
      .returning({ id: studyTasks.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Task not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to remove study task.' });
  }
});

app.post('/api/planner/generate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (!checkAiRateLimit(user.id)) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
    }
    const schema = z.object({
      dailyHours: z.number().min(1).max(14).default(2),
      daysCount: z.number().int().min(1).max(14).default(5),
      replaceFuture: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid planner parameters.' });
    const { dailyHours, daysCount, replaceFuture } = parsed.data;

    const [subs, topics] = await Promise.all([
      db.select().from(subjects).where(eq(subjects.userId, user.id)),
      db.select().from(syllabusTopics).where(eq(syllabusTopics.userId, user.id)),
    ]);

    if (subs.length === 0) {
      return res.status(400).json({
        error: 'Add at least one subject or upload a syllabus before generating a study plan.',
      });
    }

    const today = new Date().toISOString().slice(0, 10);
    const schedule = await runWithUserAiLock(user.id, 'planner:generate', () =>
      generateStudySchedule({
        subjects: subs.map((s) => ({
          id: s.id,
          name: s.name,
          examDate: s.examDate,
          difficulty: s.difficulty,
          pendingTopics: topics
            .filter((t) => t.subjectId === s.id && t.status !== 'completed')
            .slice(0, 8)
            .map((t) => t.title),
        })),
        dailyHours,
        startDate: today,
        daysCount,
      })
    );

    const validSubIds = new Set(subs.map((s) => s.id));
    const inserted = await db.transaction(async (tx) => {
      if (replaceFuture) {
        await tx
          .delete(studyTasks)
          .where(and(eq(studyTasks.userId, user.id), eq(studyTasks.completed, false)));
      }

      const rows = [];
      for (const item of schedule) {
        const [row] = await tx
          .insert(studyTasks)
          .values({
            userId: user.id,
            subjectId: item.subjectId && validSubIds.has(item.subjectId) ? item.subjectId : null,
            title: item.title,
            taskType: ['study', 'revision', 'practice', 'break'].includes(item.taskType)
              ? item.taskType
              : 'study',
            scheduledDate: item.scheduledDate,
            durationMinutes: Math.max(10, Math.min(240, item.durationMinutes || 45)),
            priority: ['high', 'medium', 'low'].includes(item.priority) ? item.priority : 'medium',
          })
          .returning();
        rows.push(row);
      }
      return rows;
    });

    res.json({ tasks: inserted });
  } catch (error) {
    console.error('Schedule generation failed:', error);
    const status = getAiErrorHttpStatus(error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Unable to generate study plan.',
    });
  }
});

// ========================
// QUESTION BANK
// ========================
app.get('/api/questions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const rows = await db
      .select()
      .from(questions)
      .where(eq(questions.userId, user.id))
      .orderBy(desc(questions.createdAt));
    res.json({ questions: rows });
  } catch {
    res.status(500).json({ error: 'Failed to load question bank.' });
  }
});

app.post('/api/questions/generate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (!checkAiRateLimit(user.id)) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
    }
    const schema = z.object({
      subjectId: z.number().int().positive(),
      unitId: z.number().int().positive().nullable().optional(),
      questionType: z.enum([
        'mcq',
        'fill_blank',
        'true_false',
        'short_answer',
        'long_answer',
        'numerical',
        'programming',
      ]),
      difficulty: z.enum(['easy', 'medium', 'hard']),
      count: z.number().int().min(1).max(15).default(5),
      marks: z.number().int().min(1).max(15).default(2),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid question parameters.' });

    const [subj] = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
    if (!subj) return res.status(404).json({ error: 'Subject not found.' });

    let unitTitle: string | undefined;
    if (parsed.data.unitId) {
      const [u] = await db
        .select()
        .from(syllabusUnits)
        .where(
          and(
            eq(syllabusUnits.id, parsed.data.unitId),
            eq(syllabusUnits.subjectId, subj.id),
            eq(syllabusUnits.userId, user.id)
          )
        );
      if (!u) return res.status(404).json({ error: 'Selected unit not found for this subject.' });
      unitTitle = u.title;
    }

    const topicRows = await db
      .select()
      .from(syllabusTopics)
      .where(
        parsed.data.unitId
          ? and(
              eq(syllabusTopics.subjectId, subj.id),
              eq(syllabusTopics.unitId, parsed.data.unitId),
              eq(syllabusTopics.userId, user.id)
            )
          : and(eq(syllabusTopics.subjectId, subj.id), eq(syllabusTopics.userId, user.id))
      );

    const generated = await runWithUserAiLock(
      user.id,
      `questions:${subj.id}:${parsed.data.questionType}:${parsed.data.difficulty}`,
      () =>
        generatePracticeQuestions({
          subjectName: subj.name,
          unitTitle,
          topicTitles: topicRows.map((t) => t.title).slice(0, 15),
          questionType: parsed.data.questionType,
          difficulty: parsed.data.difficulty,
          count: parsed.data.count,
          marks: parsed.data.marks,
        })
    );

    const created = await db.transaction(async (tx) => {
      const rows = [];
      for (const q of generated) {
        const [row] = await tx
          .insert(questions)
          .values({
            userId: user.id,
            subjectId: subj.id,
            unitId: parsed.data.unitId ?? null,
            questionType: parsed.data.questionType,
            difficulty: parsed.data.difficulty,
            marks: q.marks || parsed.data.marks,
            questionText: q.questionText,
            options: q.options || [],
            correctAnswer: q.correctAnswer,
            explanation: q.explanation,
            sourceType: 'ai_practice',
            sourceLabel: 'AI-Generated Practice',
          })
          .returning();
        rows.push(row);
      }
      return rows;
    });

    res.json({ questions: created });
  } catch (error) {
    console.error('Question generation failed:', error);
    const status = getAiErrorHttpStatus(error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Failed to generate questions.',
    });
  }
});

app.post('/api/questions/:id/toggle-save', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid question ID.' });
    const [q] = await db
      .select()
      .from(questions)
      .where(and(eq(questions.id, id), eq(questions.userId, req.dbUser!.id)));
    if (!q) return res.status(404).json({ error: 'Question not found.' });
    const [updated] = await db
      .update(questions)
      .set({ isSaved: !q.isSaved })
      .where(and(eq(questions.id, id), eq(questions.userId, req.dbUser!.id)))
      .returning();
    res.json({ question: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update saved status.' });
  }
});

app.delete('/api/questions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid question ID.' });
    const deleted = await db
      .delete(questions)
      .where(and(eq(questions.id, id), eq(questions.userId, req.dbUser!.id)))
      .returning({ id: questions.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Question not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete question.' });
  }
});

// ========================
// MOCK EXAMINATIONS
// ========================
app.get('/api/exams', requireAuth, async (req: AuthRequest, res) => {
  try {
    const exams = await db
      .select()
      .from(mockExams)
      .where(eq(mockExams.userId, req.dbUser!.id))
      .orderBy(desc(mockExams.startedAt));
    res.json({ exams });
  } catch {
    res.status(500).json({ error: 'Failed to load mock exams.' });
  }
});

app.post('/api/exams/create', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (!checkAiRateLimit(user.id)) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
    }
    const sectionSchema = z.object({
      id: z.string().min(1).max(60),
      name: z.string().trim().min(1).max(80),
      questionType: z.enum([
        'mcq',
        'true_false',
        'short_answer',
        'long_answer',
        'numerical',
        'programming',
        'fill_blank',
      ]),
      difficulty: z.enum(['easy', 'medium', 'hard', 'mixed']).default('medium'),
      totalQuestions: z.number().int().min(1).max(50),
      attemptRequired: z.number().int().min(1).max(50),
      marksPerQuestion: z.number().int().min(1).max(50),
      instructions: z.string().max(300).optional(),
    });
    const schema = z.object({
      subjectId: z.number().int().positive(),
      unitId: z.number().int().positive().nullable().optional(),
      patternId: z.number().int().positive().nullable().optional(),
      title: z.string().trim().min(1).max(160),
      durationMinutes: z.number().int().min(5).max(240).default(30),
      questionCount: z.number().int().min(3).max(30).default(5),
      mode: z.enum(['objective', 'mixed', 'descriptive', 'custom_pattern']).default('mixed'),
      negativeMarkingPct: z.number().int().min(0).max(50).default(0),
      sections: z.array(sectionSchema).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid exam settings.' });

    const [subj] = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
    if (!subj) return res.status(404).json({ error: 'Subject not found.' });

    if (parsed.data.unitId) {
      const [u] = await db
        .select({ id: syllabusUnits.id })
        .from(syllabusUnits)
        .where(
          and(
            eq(syllabusUnits.id, parsed.data.unitId),
            eq(syllabusUnits.subjectId, subj.id),
            eq(syllabusUnits.userId, user.id)
          )
        );
      if (!u) return res.status(404).json({ error: 'Selected unit not found.' });
    }

    let resolvedSections = parsed.data.sections || null;
    let resolvedNegativeMarking = parsed.data.negativeMarkingPct;
    let resolvedDuration = parsed.data.durationMinutes;

    if (parsed.data.patternId) {
      const [pattern] = await db
        .select()
        .from(examPatterns)
        .where(and(eq(examPatterns.id, parsed.data.patternId), eq(examPatterns.userId, user.id)));
      if (!pattern) return res.status(404).json({ error: 'Selected exam pattern not found.' });
      resolvedSections = pattern.sectionsJson;
      resolvedNegativeMarking = parsed.data.negativeMarkingPct || pattern.negativeMarkingPct;
      resolvedDuration = parsed.data.durationMinutes || pattern.durationMinutes;
    }

    if (resolvedSections && resolvedSections.length > 0) {
      const check = validateExamPatternSections(resolvedSections);
      if (!check.valid) {
        return res.status(400).json({ error: check.error || 'Invalid exam section pattern.' });
      }
    }

    const topics = await db
      .select()
      .from(syllabusTopics)
      .where(
        parsed.data.unitId
          ? and(
              eq(syllabusTopics.subjectId, subj.id),
              eq(syllabusTopics.unitId, parsed.data.unitId),
              eq(syllabusTopics.userId, user.id)
            )
          : and(eq(syllabusTopics.subjectId, subj.id), eq(syllabusTopics.userId, user.id))
      );

    let generatedWithSections: Array<{
      sectionId: string;
      questionType: string;
      difficulty: string;
      marks: number;
      questionText: string;
      options: string[];
      correctAnswer: string;
      explanation: string;
      markingCriteria: string;
    }> = [];

    if (resolvedSections && resolvedSections.length > 0) {
      generatedWithSections = await runWithUserAiLock(
        user.id,
        `exam:create-pattern:${subj.id}`,
        () =>
          generateSectionedExamQuestions({
            subjectName: subj.name,
            topicTitles: topics.map((t) => t.title).slice(0, 20),
            sections: resolvedSections!.map((s) => ({
              id: s.id,
              name: s.name,
              questionType: s.questionType,
              difficulty: s.difficulty,
              totalQuestions: s.totalQuestions,
              marksPerQuestion: s.marksPerQuestion,
            })),
          })
      );
    } else {
      const simpleQuestions = await runWithUserAiLock(
        user.id,
        `exam:create:${subj.id}:${parsed.data.mode}`,
        () => {
          if (parsed.data.mode === 'objective') {
            return generatePracticeQuestions({
              subjectName: subj.name,
              topicTitles: topics.map((t) => t.title).slice(0, 15),
              questionType: 'mcq',
              difficulty: 'medium',
              count: parsed.data.questionCount,
              marks: 2,
            });
          }
          if (parsed.data.mode === 'descriptive') {
            return generatePracticeQuestions({
              subjectName: subj.name,
              topicTitles: topics.map((t) => t.title).slice(0, 15),
              questionType: 'short_answer',
              difficulty: 'medium',
              count: parsed.data.questionCount,
              marks: 5,
            });
          }
          return generatePracticeQuestions({
            subjectName: subj.name,
            topicTitles: topics.map((t) => t.title).slice(0, 15),
            questionType: 'mixed',
            difficulty: 'medium',
            count: parsed.data.questionCount,
            marks: 2,
          });
        }
      );
      generatedWithSections = simpleQuestions.map((q) => ({
        sectionId: 'main',
        ...q,
        markingCriteria: '',
      }));
    }

    const result = await db.transaction(async (tx) => {
      const questionIds: number[] = [];
      const savedQuestions = [];
      const sectionBuckets = new Map<string, number[]>();

      for (const q of generatedWithSections) {
        const [row] = await tx
          .insert(questions)
          .values({
            userId: user.id,
            subjectId: subj.id,
            unitId: parsed.data.unitId ?? null,
            questionType: q.questionType,
            difficulty: q.difficulty,
            marks: q.marks,
            questionText: q.questionText,
            options: q.options || [],
            correctAnswer: q.correctAnswer,
            explanation: q.explanation,
            markingCriteria: q.markingCriteria || '',
            sourceType: 'ai_practice',
            sourceLabel: 'AI Mock Examination',
          })
          .returning();
        questionIds.push(row.id);
        savedQuestions.push(row);
        const list = sectionBuckets.get(q.sectionId) || [];
        list.push(row.id);
        sectionBuckets.set(q.sectionId, list);
      }

      let finalSectionsJson: Array<{
        id: string;
        name: string;
        instructions?: string;
        questionIds: number[];
        attemptRequired: number;
      }> = [];
      let totalMarks = 0;

      if (resolvedSections && resolvedSections.length > 0) {
        finalSectionsJson = resolvedSections.map((sec) => {
          const secQIds = sectionBuckets.get(sec.id) || [];
          const countForMarks = Math.min(sec.attemptRequired, secQIds.length || sec.attemptRequired);
          totalMarks += countForMarks * sec.marksPerQuestion;
          return {
            id: sec.id,
            name: sec.name,
            instructions: sec.instructions,
            questionIds: secQIds,
            attemptRequired: sec.attemptRequired,
          };
        });
      } else {
        totalMarks = savedQuestions.reduce((acc, q) => acc + q.marks, 0);
        finalSectionsJson = [
          {
            id: 'main',
            name: 'All Questions',
            questionIds,
            attemptRequired: questionIds.length,
          },
        ];
      }

      const [exam] = await tx
        .insert(mockExams)
        .values({
          userId: user.id,
          subjectId: subj.id,
          patternId: parsed.data.patternId ?? null,
          title: parsed.data.title,
          durationMinutes: resolvedDuration,
          totalMarks: Math.max(1, totalMarks),
          negativeMarkingPct: resolvedNegativeMarking,
          questionIds,
          sectionsJson: finalSectionsJson,
          status: 'in_progress',
        })
        .returning();

      for (const qId of questionIds) {
        await tx.insert(mockExamAnswers).values({
          examId: exam.id,
          questionId: qId,
          userId: user.id,
        });
      }

      return {
        exam,
        questions: redactQuestionsIfInProgress(savedQuestions, exam.status),
      };
    });

    await logUserActivity({
      userId: user.id,
      subjectId: subj.id,
      eventType: 'exam_started',
      title: `Started mock exam: ${result.exam.title}`,
      detail: `${result.exam.totalMarks} marks · ${result.exam.durationMinutes}m`,
      xpDelta: 5,
    });

    res.json(result);
  } catch (error) {
    console.error('Create mock exam error:', error);
    const status = getAiErrorHttpStatus(error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Unable to create mock examination.',
    });
  }
});

app.get('/api/exams/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid exam ID.' });
    const [exam] = await db
      .select()
      .from(mockExams)
      .where(and(eq(mockExams.id, id), eq(mockExams.userId, req.dbUser!.id)));
    if (!exam) return res.status(404).json({ error: 'Exam not found.' });

    const qList =
      exam.questionIds.length > 0
        ? await db
            .select()
            .from(questions)
            .where(and(inArray(questions.id, exam.questionIds), eq(questions.userId, req.dbUser!.id)))
        : [];
    const answers = await db
      .select()
      .from(mockExamAnswers)
      .where(and(eq(mockExamAnswers.examId, exam.id), eq(mockExamAnswers.userId, req.dbUser!.id)));

    const qMap = new Map(qList.map((q) => [q.id, q]));
    const orderedQuestions = exam.questionIds
      .map((qId) => qMap.get(qId))
      .filter((q): q is NonNullable<typeof q> => Boolean(q));

    res.json({
      exam,
      questions: redactQuestionsIfInProgress(orderedQuestions, exam.status),
      answers,
    });
  } catch {
    res.status(500).json({ error: 'Failed to load mock examination.' });
  }
});

app.delete('/api/exams/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid exam ID.' });
    const deleted = await db
      .delete(mockExams)
      .where(and(eq(mockExams.id, id), eq(mockExams.userId, req.dbUser!.id)))
      .returning({ id: mockExams.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Exam not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete mock examination.' });
  }
});

app.post('/api/exams/:id/autosave', requireAuth, async (req: AuthRequest, res) => {
  try {
    const examId = parsePositiveIntId(req.params.id);
    if (!examId) return res.status(400).json({ error: 'Invalid exam ID.' });
    const schema = z.object({
      questionId: z.number().int().positive(),
      answerText: z.string().max(25000),
      markedForReview: z.boolean().optional(),
      isVisited: z.boolean().optional(),
      timeSpentSeconds: z.number().int().min(0).max(86400).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid response.' });

    const [exam] = await db
      .select({ id: mockExams.id, status: mockExams.status })
      .from(mockExams)
      .where(and(eq(mockExams.id, examId), eq(mockExams.userId, req.dbUser!.id)));
    if (!exam) return res.status(404).json({ error: 'Exam not found.' });
    if (exam.status !== 'in_progress') {
      return res.status(409).json({ error: 'Cannot modify answers after exam submission.' });
    }

    await db
      .update(mockExamAnswers)
      .set({
        answerText: parsed.data.answerText,
        markedForReview: parsed.data.markedForReview ?? false,
        isVisited: parsed.data.isVisited ?? true,
      })
      .where(
        and(
          eq(mockExamAnswers.examId, examId),
          eq(mockExamAnswers.questionId, parsed.data.questionId),
          eq(mockExamAnswers.userId, req.dbUser!.id)
        )
      );

    if (typeof parsed.data.timeSpentSeconds === 'number') {
      await db
        .update(mockExams)
        .set({ timeSpentSeconds: parsed.data.timeSpentSeconds })
        .where(and(eq(mockExams.id, examId), eq(mockExams.userId, req.dbUser!.id)));
    }

    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Auto-save failed.' });
  }
});

const PENDING_EVAL_PREFIX = 'AI descriptive evaluation pending';

app.post('/api/exams/:id/submit', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const examId = parsePositiveIntId(req.params.id);
    if (!examId) return res.status(400).json({ error: 'Invalid exam ID.' });

    const submitSchema = z.object({
      timeSpentSeconds: z.number().int().min(0).max(86400).optional(),
      answers: z
        .array(
          z.object({
            questionId: z.number().int().positive(),
            answerText: z.string().max(25000).default(''),
          })
        )
        .default([]),
    });
    const parsedBody = submitSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ error: 'Invalid examination submission payload.' });
    }

    const result = await runWithUserAiLock(user.id, `exam:submit:${examId}`, async () => {
      const [exam] = await db
        .select()
        .from(mockExams)
        .where(and(eq(mockExams.id, examId), eq(mockExams.userId, user.id)));
      if (!exam) {
        throw Object.assign(new Error('Exam not found.'), { httpStatus: 404 });
      }
      if (exam.status === 'submitted') {
        throw Object.assign(
          new Error('This mock examination has already been submitted.'),
          { httpStatus: 409 }
        );
      }

      const [subj] = await db
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, exam.subjectId), eq(subjects.userId, user.id)));

      const qList =
        exam.questionIds.length > 0
          ? await db
              .select()
              .from(questions)
              .where(and(inArray(questions.id, exam.questionIds), eq(questions.userId, user.id)))
          : [];

      const validQuestionIds = new Set(exam.questionIds);
      const filteredSubmittedAnswers = parsedBody.data.answers.filter((a) =>
        validQuestionIds.has(a.questionId)
      );

      const refreshedAnswers = await db.transaction(async (tx) => {
        for (const item of filteredSubmittedAnswers) {
          await tx
            .update(mockExamAnswers)
            .set({ answerText: item.answerText || '' })
            .where(
              and(
                eq(mockExamAnswers.examId, examId),
                eq(mockExamAnswers.questionId, item.questionId),
                eq(mockExamAnswers.userId, user.id)
              )
            );
        }
        return tx
          .select()
          .from(mockExamAnswers)
          .where(and(eq(mockExamAnswers.examId, exam.id), eq(mockExamAnswers.userId, user.id)));
      });

      const ansMap = new Map(refreshedAnswers.map((a) => [a.questionId, a]));

      const objectiveUpdates: Array<{
        questionId: number;
        isCorrect: boolean;
        marksAwarded: number;
        evaluationNotes: string;
        studentAnswer: string;
      }> = [];

      const descriptiveQueue: Array<{
        questionId: number;
        questionText: string;
        modelAnswer: string;
        maxMarks: number;
        studentAnswer: string;
      }> = [];

      const negPct = Math.max(0, Math.min(50, exam.negativeMarkingPct || 0));

      for (const q of qList) {
        const ans = ansMap.get(q.id);
        const studentAns = (ans?.answerText || '').trim();
        if (q.questionType === 'mcq' || q.questionType === 'true_false') {
          const isCorrect = isObjectiveAnswerMatch(studentAns, q.correctAnswer);
          const penalty = !isCorrect && studentAns && negPct > 0 ? Math.round(q.marks * (negPct / 100)) : 0;
          const marks = isCorrect ? q.marks : -penalty;
          objectiveUpdates.push({
            questionId: q.id,
            isCorrect,
            marksAwarded: marks,
            evaluationNotes: isCorrect
              ? 'Exact objective match.'
              : penalty > 0
                ? `Incorrect (-${penalty} negative mark). Expected: ${q.correctAnswer}. ${q.explanation}`
                : `Expected: ${q.correctAnswer}. ${q.explanation}`,
            studentAnswer: studentAns || '(Unanswered)',
          });
        } else {
          descriptiveQueue.push({
            questionId: q.id,
            questionText: q.questionText,
            modelAnswer: q.correctAnswer,
            maxMarks: q.marks,
            studentAnswer: studentAns || '(No answer submitted)',
          });
        }
      }

      let weakTopics: string[] = [];
      let recommendation = 'Review incorrect questions and revisit related unit summaries.';
      const descriptiveUpdates: Array<{
        questionId: number;
        isCorrect: boolean | null;
        marksAwarded: number;
        evaluationNotes: string;
        studentAnswer: string;
      }> = [];

      if (descriptiveQueue.length > 0) {
        try {
          const evalResult = await evaluateDescriptiveAnswers({
            subjectName: subj?.name || 'Academic Subject',
            items: descriptiveQueue,
          });
          weakTopics = evalResult.weakTopics || [];
          recommendation = evalResult.recommendation || recommendation;
          for (const ev of evalResult.evaluations) {
            const q = qList.find((item) => item.id === ev.questionId);
            const qInput = descriptiveQueue.find((item) => item.questionId === ev.questionId);
            const clamped = Math.max(0, Math.min(q?.marks || 5, Math.round(ev.estimatedMarks)));
            descriptiveUpdates.push({
              questionId: ev.questionId,
              isCorrect: ev.isCorrect,
              marksAwarded: clamped,
              evaluationNotes: `AI Estimate: ${ev.criteriaFeedback}`,
              studentAnswer: qInput?.studentAnswer || '',
            });
          }
        } catch (aiErr) {
          console.warn('Descriptive AI grading unavailable during exam submit:', aiErr);
          recommendation = `${PENDING_EVAL_PREFIX} — Objective answers have been graded automatically. Use "Retry AI Evaluation" when ready to estimate descriptive marks.`;
          for (const item of descriptiveQueue) {
            descriptiveUpdates.push({
              questionId: item.questionId,
              isCorrect: null,
              marksAwarded: 0,
              evaluationNotes: `${PENDING_EVAL_PREFIX}. Compare against model answer: ${item.modelAnswer}`,
              studentAnswer: item.studentAnswer,
            });
          }
        }
      }

      const awardedByQuestion = new Map<number, { marksAwarded: number; isCorrect: boolean | null }>();
      for (const u of objectiveUpdates) {
        awardedByQuestion.set(u.questionId, { marksAwarded: u.marksAwarded, isCorrect: u.isCorrect });
      }
      for (const u of descriptiveUpdates) {
        awardedByQuestion.set(u.questionId, { marksAwarded: u.marksAwarded, isCorrect: u.isCorrect });
      }

      const qMap = new Map(qList.map((q) => [q.id, q]));
      const sectionScoresJson: Array<{
        sectionId: string;
        sectionName: string;
        maxMarks: number;
        awardedMarks: number;
        attemptedCount: number;
        correctCount: number;
      }> = [];

      let totalAwarded = 0;
      if (exam.sectionsJson && exam.sectionsJson.length > 0) {
        for (const sec of exam.sectionsJson) {
          const secItems = sec.questionIds
            .map((qId) => {
              const q = qMap.get(qId);
              const ans = ansMap.get(qId);
              const resItem = awardedByQuestion.get(qId);
              const hasAnswer = Boolean((ans?.answerText || '').trim());
              return {
                qId,
                maxMarks: q?.marks || 0,
                hasAnswer,
                marksAwarded: resItem?.marksAwarded ?? 0,
                isCorrect: resItem?.isCorrect ?? false,
              };
            })
            .filter((x) => x.maxMarks > 0);

          const cap = Math.max(1, sec.attemptRequired || secItems.length);
          const ranked = [...secItems].sort((a, b) => b.marksAwarded - a.marksAwarded).slice(0, cap);
          const secAwarded = Math.max(0, ranked.reduce((acc, x) => acc + x.marksAwarded, 0));
          const secMax = secItems.slice(0, cap).reduce((acc, x) => acc + x.maxMarks, 0);
          totalAwarded += secAwarded;
          sectionScoresJson.push({
            sectionId: sec.id,
            sectionName: sec.name,
            maxMarks: secMax,
            awardedMarks: secAwarded,
            attemptedCount: secItems.filter((x) => x.hasAnswer).length,
            correctCount: secItems.filter((x) => x.isCorrect === true).length,
          });
        }
      } else {
        for (const q of qList) {
          totalAwarded += awardedByQuestion.get(q.id)?.marksAwarded ?? 0;
        }
      }

      totalAwarded = Math.max(0, totalAwarded);
      const percentage =
        exam.totalMarks > 0 ? Math.max(0, Math.min(100, Math.round((totalAwarded / exam.totalMarks) * 100))) : 0;

      return await db.transaction(async (tx) => {
        const [claimedExam] = await tx
          .update(mockExams)
          .set({
            status: 'submitted',
            scoreMarks: totalAwarded,
            percentage,
            timeSpentSeconds: parsedBody.data.timeSpentSeconds ?? exam.timeSpentSeconds,
            sectionScoresJson,
            weakTopics,
            recommendation,
            submittedAt: new Date(),
          })
          .where(
            and(
              eq(mockExams.id, examId),
              eq(mockExams.userId, user.id),
              eq(mockExams.status, 'in_progress')
            )
          )
          .returning();

        if (!claimedExam) {
          throw Object.assign(
            new Error('This mock examination has already been submitted.'),
            { httpStatus: 409 }
          );
        }

        for (const u of objectiveUpdates) {
          await tx
            .update(mockExamAnswers)
            .set({
              isCorrect: u.isCorrect,
              marksAwarded: u.marksAwarded,
              evaluationNotes: u.evaluationNotes,
            })
            .where(
              and(
                eq(mockExamAnswers.examId, examId),
                eq(mockExamAnswers.questionId, u.questionId),
                eq(mockExamAnswers.userId, user.id)
              )
            );

          if (!u.isCorrect) {
            const q = qMap.get(u.questionId);
            if (q) {
              await tx.insert(mistakeEntries).values({
                userId: user.id,
                subjectId: exam.subjectId,
                topicId: q.topicId ?? null,
                questionId: q.id,
                topicTitle: exam.title,
                questionText: q.questionText,
                userAnswer: u.studentAnswer,
                correctAnswer: q.correctAnswer,
                reflectionNote: q.explanation ? `Review note: ${q.explanation}` : '',
                mistakeCategory:
                  u.studentAnswer === '(Unanswered)'
                    ? 'incomplete_answer'
                    : 'concept_misunderstanding',
                source: 'mock_exam',
                status: 'open',
              });
            }
          }
        }

        for (const u of descriptiveUpdates) {
          await tx
            .update(mockExamAnswers)
            .set({
              isCorrect: u.isCorrect,
              marksAwarded: u.marksAwarded,
              evaluationNotes: u.evaluationNotes,
            })
            .where(
              and(
                eq(mockExamAnswers.examId, examId),
                eq(mockExamAnswers.questionId, u.questionId),
                eq(mockExamAnswers.userId, user.id)
              )
            );

          const q = qMap.get(u.questionId);
          if (q && u.isCorrect !== null && (!u.isCorrect || u.marksAwarded < Math.ceil(q.marks * 0.5))) {
            await tx.insert(mistakeEntries).values({
              userId: user.id,
              subjectId: exam.subjectId,
              topicId: q.topicId ?? null,
              questionId: q.id,
              topicTitle: exam.title,
              questionText: q.questionText,
              userAnswer: u.studentAnswer,
              correctAnswer: q.correctAnswer,
              reflectionNote: u.evaluationNotes,
              mistakeCategory:
                u.studentAnswer === '(No answer submitted)'
                  ? 'incomplete_answer'
                  : 'concept_misunderstanding',
              source: 'mock_exam',
              status: 'open',
            });
          }
        }

        const finalAnswers = await tx
          .select()
          .from(mockExamAnswers)
          .where(and(eq(mockExamAnswers.examId, exam.id), eq(mockExamAnswers.userId, user.id)));

        return { exam: claimedExam, answers: finalAnswers };
      });
    });

    await logUserActivity({
      userId: user.id,
      subjectId: result.exam.subjectId,
      eventType: 'exam_submitted',
      title: `Completed mock exam: ${result.exam.title}`,
      detail: `Score: ${result.exam.scoreMarks}/${result.exam.totalMarks} (${result.exam.percentage}%)`,
      xpDelta: 25,
    });

    res.json(result);
  } catch (error) {
    console.error('Submit exam error:', error);
    const customStatus =
      typeof error === 'object' && error !== null && 'httpStatus' in error
        ? Number((error as { httpStatus: unknown }).httpStatus)
        : null;
    const status = customStatus || getAiErrorHttpStatus(error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Unable to evaluate mock examination.',
    });
  }
});

app.post('/api/exams/:id/evaluate-descriptive', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (!checkAiRateLimit(user.id)) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
    }
    const examId = parsePositiveIntId(req.params.id);
    if (!examId) return res.status(400).json({ error: 'Invalid exam ID.' });

    const [exam] = await db
      .select()
      .from(mockExams)
      .where(and(eq(mockExams.id, examId), eq(mockExams.userId, user.id)));
    if (!exam) return res.status(404).json({ error: 'Exam not found.' });
    if (exam.status !== 'submitted') {
      return res.status(400).json({ error: 'Submit the examination first.' });
    }
    if (!exam.recommendation.startsWith(PENDING_EVAL_PREFIX)) {
      return res.status(409).json({ error: 'Descriptive answers have already been evaluated.' });
    }

    const [subj] = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, exam.subjectId), eq(subjects.userId, user.id)));

    const [qList, answers] = await Promise.all([
      exam.questionIds.length > 0
        ? db
            .select()
            .from(questions)
            .where(and(inArray(questions.id, exam.questionIds), eq(questions.userId, user.id)))
        : Promise.resolve([]),
      db
        .select()
        .from(mockExamAnswers)
        .where(and(eq(mockExamAnswers.examId, exam.id), eq(mockExamAnswers.userId, user.id))),
    ]);

    const ansMap = new Map(answers.map((a) => [a.questionId, a]));
    const descriptiveQueue = qList
      .filter((q) => q.questionType !== 'mcq' && q.questionType !== 'true_false')
      .map((q) => ({
        questionId: q.id,
        questionText: q.questionText,
        modelAnswer: q.correctAnswer,
        maxMarks: q.marks,
        studentAnswer: (ansMap.get(q.id)?.answerText || '').trim() || '(No answer submitted)',
      }));

    const evalResult = await runWithUserAiLock(user.id, `exam:eval-retry:${examId}`, () =>
      evaluateDescriptiveAnswers({
        subjectName: subj?.name || 'Academic Subject',
        items: descriptiveQueue,
      })
    );

    const updated = await db.transaction(async (tx) => {
      for (const ev of evalResult.evaluations) {
        const q = qList.find((item) => item.id === ev.questionId);
        const clamped = Math.max(0, Math.min(q?.marks || 5, Math.round(ev.estimatedMarks)));
        const evalNotes = `AI Estimate: ${ev.criteriaFeedback}`;
        await tx
          .update(mockExamAnswers)
          .set({
            isCorrect: ev.isCorrect,
            marksAwarded: clamped,
            evaluationNotes: evalNotes,
          })
          .where(
            and(
              eq(mockExamAnswers.examId, examId),
              eq(mockExamAnswers.questionId, ev.questionId),
              eq(mockExamAnswers.userId, user.id)
            )
          );

        if (q && (!ev.isCorrect || clamped < Math.ceil(q.marks * 0.5))) {
          const existingMistake = await tx
            .select({ id: mistakeEntries.id })
            .from(mistakeEntries)
            .where(
              and(
                eq(mistakeEntries.userId, user.id),
                eq(mistakeEntries.questionId, q.id),
                eq(mistakeEntries.source, 'mock_exam')
              )
            );
          if (existingMistake.length === 0) {
            const studentAnswer = (ansMap.get(q.id)?.answerText || '').trim() || '(No answer submitted)';
            await tx.insert(mistakeEntries).values({
              userId: user.id,
              subjectId: exam.subjectId,
              questionId: q.id,
              topicTitle: exam.title,
              questionText: q.questionText,
              userAnswer: studentAnswer,
              correctAnswer: q.correctAnswer,
              reflectionNote: evalNotes,
              source: 'mock_exam',
              status: 'open',
            });
          }
        }
      }

      const finalAnswers = await tx
        .select()
        .from(mockExamAnswers)
        .where(and(eq(mockExamAnswers.examId, examId), eq(mockExamAnswers.userId, user.id)));
      const totalAwarded = finalAnswers.reduce((acc, a) => acc + a.marksAwarded, 0);
      const percentage =
        exam.totalMarks > 0 ? Math.round((totalAwarded / exam.totalMarks) * 100) : 0;

      const [updatedExam] = await tx
        .update(mockExams)
        .set({
          scoreMarks: totalAwarded,
          percentage,
          weakTopics: evalResult.weakTopics || [],
          recommendation:
            evalResult.recommendation ||
            'Review incorrect questions and revisit related unit summaries.',
        })
        .where(and(eq(mockExams.id, examId), eq(mockExams.userId, user.id)))
        .returning();

      return { exam: updatedExam, answers: finalAnswers };
    });

    res.json(updated);
  } catch (error) {
    console.error('Retry descriptive evaluation failed:', error);
    const status = getAiErrorHttpStatus(error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Unable to evaluate descriptive answers.',
    });
  }
});

// ========================
// VIVA PREPARATION
// ========================
app.get('/api/viva', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessions = await db
      .select()
      .from(vivaSessions)
      .where(eq(vivaSessions.userId, req.dbUser!.id))
      .orderBy(desc(vivaSessions.createdAt));
    res.json({ sessions });
  } catch {
    res.status(500).json({ error: 'Failed to load viva sessions.' });
  }
});

app.delete('/api/viva/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid viva session ID.' });
    const deleted = await db
      .delete(vivaSessions)
      .where(and(eq(vivaSessions.id, id), eq(vivaSessions.userId, req.dbUser!.id)))
      .returning({ id: vivaSessions.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Viva session not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete viva session.' });
  }
});

app.post('/api/viva/generate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (!checkAiRateLimit(user.id)) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
    }
    const schema = z.object({
      subjectId: z.number().int().positive(),
      unitId: z.number().int().positive().nullable().optional(),
      count: z.number().int().min(3).max(12).default(6),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid viva request.' });

    const [subj] = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
    if (!subj) return res.status(404).json({ error: 'Subject not found.' });

    let unitTitle: string | undefined;
    if (parsed.data.unitId) {
      const [u] = await db
        .select()
        .from(syllabusUnits)
        .where(
          and(
            eq(syllabusUnits.id, parsed.data.unitId),
            eq(syllabusUnits.subjectId, subj.id),
            eq(syllabusUnits.userId, user.id)
          )
        );
      if (!u) return res.status(404).json({ error: 'Selected unit not found.' });
      unitTitle = u.title;
    }

    const topicRows = await db
      .select()
      .from(syllabusTopics)
      .where(
        parsed.data.unitId
          ? and(
              eq(syllabusTopics.subjectId, subj.id),
              eq(syllabusTopics.unitId, parsed.data.unitId),
              eq(syllabusTopics.userId, user.id)
            )
          : and(eq(syllabusTopics.subjectId, subj.id), eq(syllabusTopics.userId, user.id))
      );

    const vivaQuestions = await runWithUserAiLock(user.id, `viva:${subj.id}:${parsed.data.count}`, () =>
      generateVivaQuestions({
        subjectName: subj.name,
        unitTitle,
        topics: topicRows.map((t) => t.title).slice(0, 12),
        count: parsed.data.count,
      })
    );

    const [session] = await db
      .insert(vivaSessions)
      .values({
        userId: user.id,
        subjectId: subj.id,
        unitId: parsed.data.unitId ?? null,
        title: `${subj.name}${unitTitle ? ` — ${unitTitle}` : ''} Viva Prep`,
        questionsJson: vivaQuestions,
      })
      .returning();

    res.json({ session });
  } catch (error) {
    console.error('Viva generation failed:', error);
    const status = getAiErrorHttpStatus(error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Unable to generate viva questions.',
    });
  }
});

// ========================
// FLASHCARDS & SPACED REVISION
// ========================
app.get('/api/flashcards', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const subjectIdParam = req.query.subjectId ? parsePositiveIntId(req.query.subjectId) : null;
    if (req.query.subjectId && !subjectIdParam) {
      return res.status(400).json({ error: 'Invalid subject ID filter.' });
    }
    const rows = await db
      .select()
      .from(flashcards)
      .where(
        subjectIdParam
          ? and(eq(flashcards.userId, user.id), eq(flashcards.subjectId, subjectIdParam))
          : eq(flashcards.userId, user.id)
      )
      .orderBy(flashcards.nextReviewDate, desc(flashcards.createdAt));

    const today = new Date().toISOString().slice(0, 10);
    const filtered =
      req.query.dueOnly === 'true' ? rows.filter((c) => c.nextReviewDate <= today) : rows;
    res.json({ flashcards: filtered, today });
  } catch {
    res.status(500).json({ error: 'Failed to load flashcards.' });
  }
});

app.post('/api/flashcards', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const schema = z.object({
      subjectId: z.number().int().positive(),
      topicId: z.number().int().positive().nullable().optional(),
      front: z.string().trim().min(1).max(1000),
      back: z.string().trim().min(1).max(4000),
      hint: z.string().trim().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid flashcard content.' });

    const [subj] = await db
      .select({ id: subjects.id })
      .from(subjects)
      .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
    if (!subj) return res.status(404).json({ error: 'Subject not found.' });

    const today = new Date().toISOString().slice(0, 10);
    const [card] = await db
      .insert(flashcards)
      .values({
        userId: user.id,
        subjectId: parsed.data.subjectId,
        topicId: parsed.data.topicId ?? null,
        front: parsed.data.front,
        back: parsed.data.back,
        hint: parsed.data.hint || '',
        masteryLevel: 'new',
        reviewCount: 0,
        nextReviewDate: today,
      })
      .returning();
    res.json({ flashcard: card });
  } catch {
    res.status(500).json({ error: 'Failed to create flashcard.' });
  }
});

app.post('/api/flashcards/generate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (!checkAiRateLimit(user.id)) {
      return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
    }
    const schema = z.object({
      subjectId: z.number().int().positive(),
      topicId: z.number().int().positive().nullable().optional(),
      count: z.number().int().min(3).max(15).default(6),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid flashcard request.' });

    const [subj] = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
    if (!subj) return res.status(404).json({ error: 'Subject not found.' });

    let topicTitle: string | undefined;
    let notesSnippet: string | undefined;
    if (parsed.data.topicId) {
      const [topic] = await db
        .select()
        .from(syllabusTopics)
        .where(
          and(
            eq(syllabusTopics.id, parsed.data.topicId),
            eq(syllabusTopics.subjectId, subj.id),
            eq(syllabusTopics.userId, user.id)
          )
        );
      if (!topic) return res.status(404).json({ error: 'Selected topic not found.' });
      topicTitle = topic.title;
      const [mat] = await db
        .select()
        .from(studyMaterials)
        .where(and(eq(studyMaterials.topicId, topic.id), eq(studyMaterials.userId, user.id)))
        .limit(1);
      if (mat) {
        notesSnippet = `${mat.simpleExplanation}\n${mat.revisionSummary}\n${mat.keyConcepts.join('; ')}`;
      }
    }

    const topicRows = await db
      .select()
      .from(syllabusTopics)
      .where(and(eq(syllabusTopics.subjectId, subj.id), eq(syllabusTopics.userId, user.id)));

    const generated = await runWithUserAiLock(
      user.id,
      `flashcards:${subj.id}:${parsed.data.topicId || 'all'}`,
      () =>
        generateFlashcards({
          subjectName: subj.name,
          topicTitle,
          topics: topicRows.map((t) => t.title),
          notesSnippet,
          count: parsed.data.count,
        })
    );

    const today = new Date().toISOString().slice(0, 10);
    const created = await db.transaction(async (tx) => {
      const inserted = [];
      for (const c of generated) {
        const [row] = await tx
          .insert(flashcards)
          .values({
            userId: user.id,
            subjectId: subj.id,
            topicId: parsed.data.topicId ?? null,
            front: c.front,
            back: c.back,
            hint: c.hint || '',
            masteryLevel: 'new',
            reviewCount: 0,
            nextReviewDate: today,
          })
          .returning();
        inserted.push(row);
      }
      return inserted;
    });

    res.json({ flashcards: created });
  } catch (error) {
    console.error('Flashcard generation failed:', error);
    const status = getAiErrorHttpStatus(error);
    res.status(status).json({
      error: error instanceof Error ? error.message : 'Unable to generate flashcards.',
    });
  }
});

app.post('/api/flashcards/:id/review', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid flashcard ID.' });
    const schema = z.object({
      rating: z.enum(['again', 'hard', 'good', 'easy', 'mastered']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid review rating.' });

    const [existing] = await db
      .select()
      .from(flashcards)
      .where(and(eq(flashcards.id, id), eq(flashcards.userId, req.dbUser!.id)));
    if (!existing) return res.status(404).json({ error: 'Flashcard not found.' });

    const today = new Date().toISOString().slice(0, 10);
    const srs = computeAdaptiveSrsUpdate({
      rating: parsed.data.rating,
      currentIntervalDays: existing.intervalDays || 1,
      currentEaseFactor: existing.easeFactor || 250,
      reviewCount: existing.reviewCount,
      todayIso: today,
    });

    const [updated] = await db
      .update(flashcards)
      .set({
        masteryLevel: srs.nextMasteryLevel,
        reviewCount: existing.reviewCount + 1,
        intervalDays: srs.nextIntervalDays,
        easeFactor: srs.nextEaseFactor,
        nextReviewDate: srs.nextReviewDate,
        lastReviewedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(flashcards.id, id), eq(flashcards.userId, req.dbUser!.id)))
      .returning();

    await logUserActivity({
      userId: req.dbUser!.id,
      subjectId: existing.subjectId,
      topicId: existing.topicId,
      eventType: 'flashcard_reviewed',
      title: `Flashcard rated "${parsed.data.rating}"`,
      detail: `Next interval: ${srs.nextIntervalDays} day${srs.nextIntervalDays === 1 ? '' : 's'}`,
      xpDelta: 3,
    });

    res.json({ flashcard: updated });
  } catch {
    res.status(500).json({ error: 'Failed to record flashcard review.' });
  }
});

app.delete('/api/flashcards/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid flashcard ID.' });
    const deleted = await db
      .delete(flashcards)
      .where(and(eq(flashcards.id, id), eq(flashcards.userId, req.dbUser!.id)))
      .returning({ id: flashcards.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Flashcard not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete flashcard.' });
  }
});

// ========================
// MISTAKE NOTEBOOK
// ========================
app.get('/api/mistakes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const rows = await db
      .select()
      .from(mistakeEntries)
      .where(eq(mistakeEntries.userId, user.id))
      .orderBy(desc(mistakeEntries.createdAt));
    res.json({ mistakes: rows });
  } catch {
    res.status(500).json({ error: 'Failed to load mistake notebook.' });
  }
});

app.post('/api/mistakes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const schema = z.object({
      subjectId: z.number().int().positive(),
      topicId: z.number().int().positive().nullable().optional(),
      questionId: z.number().int().positive().nullable().optional(),
      topicTitle: z.string().trim().max(200).optional(),
      questionText: z.string().trim().min(1).max(3000),
      userAnswer: z.string().trim().max(4000).optional(),
      correctAnswer: z.string().trim().max(4000).optional(),
      reflectionNote: z.string().trim().max(4000).optional(),
      mistakeCategory: z
        .enum([
          'concept_misunderstanding',
          'calculation_error',
          'formula_forgot',
          'careless_reading',
          'incomplete_answer',
          'time_pressure',
        ])
        .default('concept_misunderstanding'),
      nextReviewDate: optionalDateSchema,
      source: z.enum(['mock_exam', 'practice', 'manual']).default('manual'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid mistake entry.' });

    const [subj] = await db
      .select({ id: subjects.id })
      .from(subjects)
      .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
    if (!subj) return res.status(404).json({ error: 'Subject not found.' });

    const [entry] = await db
      .insert(mistakeEntries)
      .values({
        userId: user.id,
        subjectId: parsed.data.subjectId,
        topicId: parsed.data.topicId ?? null,
        questionId: parsed.data.questionId ?? null,
        topicTitle: parsed.data.topicTitle || '',
        questionText: parsed.data.questionText,
        userAnswer: parsed.data.userAnswer || '',
        correctAnswer: parsed.data.correctAnswer || '',
        reflectionNote: parsed.data.reflectionNote || '',
        mistakeCategory: parsed.data.mistakeCategory,
        nextReviewDate: parsed.data.nextReviewDate || null,
        source: parsed.data.source,
        status: 'open',
      })
      .returning();
    res.json({ mistake: entry });
  } catch {
    res.status(500).json({ error: 'Failed to save mistake entry.' });
  }
});

app.patch('/api/mistakes/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid mistake entry ID.' });
    const schema = z.object({
      reflectionNote: z.string().max(4000).optional(),
      status: z.enum(['open', 'reviewed', 'resolved']).optional(),
      mistakeCategory: z
        .enum([
          'concept_misunderstanding',
          'calculation_error',
          'formula_forgot',
          'careless_reading',
          'incomplete_answer',
          'time_pressure',
        ])
        .optional(),
      nextReviewDate: optionalDateSchema,
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid update data.' });

    const [updated] = await db
      .update(mistakeEntries)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(mistakeEntries.id, id), eq(mistakeEntries.userId, req.dbUser!.id)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Mistake entry not found.' });
    res.json({ mistake: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update mistake entry.' });
  }
});

app.post('/api/mistakes/:id/retry', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid mistake entry ID.' });
    const schema = z.object({
      gotItRight: z.boolean().default(true),
      reflectionNote: z.string().max(4000).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid retry payload.' });

    const [existing] = await db
      .select()
      .from(mistakeEntries)
      .where(and(eq(mistakeEntries.id, id), eq(mistakeEntries.userId, req.dbUser!.id)));
    if (!existing) return res.status(404).json({ error: 'Mistake entry not found.' });

    const today = new Date().toISOString().slice(0, 10);
    const nextStatus = parsed.data.gotItRight ? 'resolved' : 'reviewed';
    const [updated] = await db
      .update(mistakeEntries)
      .set({
        retryCount: existing.retryCount + 1,
        status: nextStatus,
        reflectionNote: parsed.data.reflectionNote ?? existing.reflectionNote,
        nextReviewDate: parsed.data.gotItRight ? null : addDaysIso(today, 2),
        updatedAt: new Date(),
      })
      .where(and(eq(mistakeEntries.id, id), eq(mistakeEntries.userId, req.dbUser!.id)))
      .returning();

    await logUserActivity({
      userId: req.dbUser!.id,
      subjectId: existing.subjectId,
      topicId: existing.topicId,
      eventType: 'mistake_retried',
      title: parsed.data.gotItRight ? 'Resolved mistake via retry' : 'Reviewed mistake entry',
      detail: existing.questionText.slice(0, 100),
      xpDelta: parsed.data.gotItRight ? 10 : 4,
    });

    res.json({ mistake: updated });
  } catch {
    res.status(500).json({ error: 'Failed to log mistake retry.' });
  }
});

app.delete('/api/mistakes/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid mistake entry ID.' });
    const deleted = await db
      .delete(mistakeEntries)
      .where(and(eq(mistakeEntries.id, id), eq(mistakeEntries.userId, req.dbUser!.id)))
      .returning({ id: mistakeEntries.id });
    if (deleted.length === 0) return res.status(404).json({ error: 'Mistake entry not found.' });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete mistake entry.' });
  }
});

// ========================
// FOCUS SESSIONS & SMART REVISION QUEUE
// ========================
app.get('/api/focus-sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessions = await db
      .select()
      .from(focusSessions)
      .where(eq(focusSessions.userId, req.dbUser!.id))
      .orderBy(desc(focusSessions.completedAt))
      .limit(30);
    res.json({ sessions });
  } catch {
    res.status(500).json({ error: 'Failed to load focus sessions.' });
  }
});

app.post('/api/focus-sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const schema = z.object({
      subjectId: z.number().int().positive().nullable().optional(),
      title: z.string().trim().min(1).max(160).default('Focused Study Session'),
      durationMinutes: z.number().int().min(1).max(180),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid focus session data.' });

    if (parsed.data.subjectId) {
      const [subj] = await db
        .select({ id: subjects.id })
        .from(subjects)
        .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
      if (!subj) return res.status(404).json({ error: 'Selected subject not found.' });
    }

    const [session] = await db
      .insert(focusSessions)
      .values({
        userId: user.id,
        subjectId: parsed.data.subjectId ?? null,
        title: parsed.data.title,
        durationMinutes: parsed.data.durationMinutes,
      })
      .returning();
    res.json({ session });
  } catch {
    res.status(500).json({ error: 'Failed to log focus session.' });
  }
});

app.post('/api/planner/smart-revision', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const today = new Date().toISOString().slice(0, 10);
    const [weakTopics, userFlashcards, openMistakes, existingTasks] = await Promise.all([
      db
        .select()
        .from(syllabusTopics)
        .where(and(eq(syllabusTopics.userId, user.id), eq(syllabusTopics.status, 'needs_revision'))),
      db.select().from(flashcards).where(eq(flashcards.userId, user.id)),
      db.select().from(mistakeEntries).where(eq(mistakeEntries.userId, user.id)),
      db.select().from(studyTasks).where(eq(studyTasks.userId, user.id)),
    ]);

    const dueCards = userFlashcards.filter((c) => c.nextReviewDate <= today);
    const unresolvedMistakes = openMistakes.filter((m) => m.status !== 'resolved');

    const candidateTasks: Array<{
      subjectId: number | null;
      title: string;
      taskType: 'revision' | 'practice';
      scheduledDate: string;
      durationMinutes: number;
      priority: 'high' | 'medium';
    }> = [];

    weakTopics.slice(0, 4).forEach((t, idx) => {
      candidateTasks.push({
        subjectId: t.subjectId,
        title: `Revise weak topic: ${t.title}`.slice(0, 180),
        taskType: 'revision',
        scheduledDate: addDaysIso(today, idx % 3),
        durationMinutes: 40,
        priority: 'high',
      });
    });

    if (dueCards.length > 0) {
      candidateTasks.push({
        subjectId: dueCards[0].subjectId,
        title: `Active recall: ${dueCards.length} due flashcards`,
        taskType: 'revision',
        scheduledDate: today,
        durationMinutes: 25,
        priority: 'high',
      });
    }

    if (unresolvedMistakes.length > 0) {
      candidateTasks.push({
        subjectId: unresolvedMistakes[0].subjectId,
        title: `Mistake notebook drill (${unresolvedMistakes.length} open)`,
        taskType: 'practice',
        scheduledDate: addDaysIso(today, 1),
        durationMinutes: 30,
        priority: 'high',
      });
    }

    if (candidateTasks.length === 0) {
      return res.status(400).json({
        error:
          'No weak topics, due flashcards, or unresolved mistakes found right now. Mark topics as "Needs Revision" or generate flashcards first.',
      });
    }

    const existingKeys = new Set(
      existingTasks
        .filter((t) => !t.completed)
        .map((t) => `${t.scheduledDate}:${t.title.toLowerCase()}`)
    );
    const toInsert = candidateTasks.filter(
      (c) => !existingKeys.has(`${c.scheduledDate}:${c.title.toLowerCase()}`)
    );

    const created =
      toInsert.length > 0
        ? await db.transaction(async (tx) => {
            const rows = [];
            for (const item of toInsert) {
              const [row] = await tx
                .insert(studyTasks)
                .values({ userId: user.id, ...item })
                .returning();
              rows.push(row);
            }
            return rows;
          })
        : [];

    res.json({ tasks: created, createdCount: created.length });
  } catch {
    res.status(500).json({ error: 'Failed to schedule smart revision queue.' });
  }
});

// ========================
// ANALYTICS
// ========================
app.get('/api/analytics', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const snapshot = await buildUserAcademicSnapshot(user.id, user.fullName || 'Scholar', user.streakDays);

    const {
      today,
      enrichedTopics,
      subjectSummaries,
      submittedExams,
      userFlashcards,
      userMistakes,
      openMistakes,
      userTasks,
      userFocus,
      globalReadiness,
    } = snapshot;

    const subjectBreakdown = subjectSummaries.map((s) => ({
      id: s.id,
      name: s.name,
      code: s.code,
      totalTopics: s.totalTopics,
      completedTopics: s.completedTopics,
      masteredTopics: s.masteredTopics,
      needsRevision: s.needsRevisionCount,
      openMistakes: s.openMistakesCount,
      avgMasteryScore: s.avgMasteryScore,
      completionPercentage: s.preparationPercentage,
      readinessPercentage: s.readinessPercentage,
    }));

    const weeklyActivity = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const dateStr = d.toISOString().slice(0, 10);
      const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short' });
      const dayTasks = userTasks.filter((t) => t.scheduledDate === dateStr && t.completed);
      const dayFocus = userFocus.filter(
        (fs) => fs.completedAt.toISOString().slice(0, 10) === dateStr
      );
      const minutes =
        dayTasks.reduce((sum, t) => sum + t.durationMinutes, 0) +
        dayFocus.reduce((sum, f) => sum + f.durationMinutes, 0);
      weeklyActivity.push({
        date: dateStr,
        label: dayLabel,
        minutes,
        tasksCompleted: dayTasks.length,
        focusCount: dayFocus.length,
      });
    }

    const revisionTopics = enrichedTopics.filter(
      (t) => t.status === 'needs_revision' || t.mastery.isWeak
    );
    const taskMinutesTotal = userTasks
      .filter((t) => t.completed)
      .reduce((acc, t) => acc + t.durationMinutes, 0);
    const focusMinutesTotal = userFocus.reduce((acc, f) => acc + f.durationMinutes, 0);

    const examHistory = [...submittedExams].sort(
      (a, b) => (a.submittedAt?.getTime() || 0) - (b.submittedAt?.getTime() || 0)
    );

    res.json({
      readinessBreakdown: globalReadiness,
      subjectBreakdown,
      topicMasterySummary: {
        total: enrichedTopics.length,
        mastered: enrichedTopics.filter((t) => t.mastery.state === 'mastered').length,
        developing: enrichedTopics.filter((t) => t.mastery.state === 'developing_mastery').length,
        studied: enrichedTopics.filter((t) => t.mastery.state === 'studied').length,
        needsRevision: enrichedTopics.filter((t) => t.mastery.state === 'needs_revision').length,
        notStarted: enrichedTopics.filter((t) => t.mastery.state === 'not_started').length,
      },
      weeklyActivity,
      examHistory,
      revisionTopics,
      totalStudyMinutesCompleted: taskMinutesTotal + focusMinutesTotal,
      focusMinutesTotal,
      flashcardStats: {
        total: userFlashcards.length,
        mastered: userFlashcards.filter((c) => c.masteryLevel === 'mastered').length,
        dueToday: userFlashcards.filter((c) => c.nextReviewDate <= today).length,
      },
      mistakeStats: {
        total: userMistakes.length,
        open: openMistakes.length,
        resolved: userMistakes.length - openMistakes.length,
      },
    });
  } catch {
    res.status(500).json({ error: 'Failed to load analytics.' });
  }
});

app.use('/api', createWorkspaceRouter());

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use(
  (
    err: Error & { code?: string },
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (req.path.startsWith('/api')) {
      console.error('API middleware error:', err);
      const isProd = process.env.NODE_ENV === 'production';
      const isMulterErr = err.name === 'MulterError';
      const isBadJson = err.name === 'SyntaxError';
      const status =
        err.code === 'LIMIT_FILE_SIZE' || isMulterErr || isBadJson ? 400 : 500;
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'File exceeds 10MB upload limit.'
          : isMulterErr
            ? `File upload error: ${err.message}`
            : isBadJson
              ? 'Malformed JSON request body.'
              : isProd
                ? 'Internal server error.'
                : err.message || 'Internal server error.';
      return res.status(status).json({
        success: false,
        message: 'Unable to process the request',
        detail: message,
        error: message,
      });
    }
    next(err);
  }
);

export { app };

// ========================
// VITE / STATIC SERVING
// ========================
async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  const dbCheck = await checkDatabaseHealthDetails();
  if (dbCheck.ok) {
    const schemaOk = await ensureDatabaseSchema();
    console.log(
      schemaOk
        ? 'PostgreSQL connected and schema verified.'
        : 'PostgreSQL connected, but schema verification is incomplete.'
    );
  } else {
    console.warn(
      `PostgreSQL check during startup failed [${dbCheck.errorCategory || 'unknown'}]: ${dbCheck.publicMessage || 'unavailable'}`
    );
  }

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtml)) {
        return res.status(503).json({
          error: 'Frontend build artifacts missing. Run npm run build before starting the server.',
        });
      }
      res.sendFile(indexHtml);
    });
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`StudyAI server running on http://0.0.0.0:${port}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down StudyAI gracefully...`);
    server.close(async () => {
      await closeDatabasePool();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

if (process.env.STUDYAI_NO_AUTOSTART !== 'true') {
  startServer().catch((err) => {
    console.error('Server startup error:', err);
    process.exit(1);
  });
}
