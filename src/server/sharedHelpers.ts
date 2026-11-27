import express from 'express';
import path from 'path';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  activityLogs,
  examSchedules,
  flashcards,
  focusSessions,
  mistakeEntries,
  mockExamAnswers,
  mockExams,
  questions,
  studyInsights,
  studyMaterials,
  studyTasks,
  subjects,
  syllabusTopics,
  syllabusUnits,
  users,
} from '../db/schema.ts';
import {
  AiQuotaExceededError,
  AiTimeoutError,
  SyllabusExtractionValidationError,
} from '../services/ai.ts';
import {
  buildDeterministicNextStudyRecommendation,
  computeExamReadinessBreakdown,
  computeTopicMastery,
} from '../services/academicIntelligence.ts';

export class DuplicateAiRequestError extends Error {
  constructor() {
    super('A similar AI request is already in progress. Please wait a moment.');
    this.name = 'DuplicateAiRequestError';
  }
}

export function parsePositiveIntId(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

export function sanitizeFileName(raw: string | undefined, fallback = 'uploaded-file'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const base = path.basename(raw).replace(/[\r\n\t\0]/g, ' ').trim();
  return base.slice(0, 180) || fallback;
}

export function addDaysIso(baseDateStr: string, days: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function validateBinaryMagicBytes(
  buffer: Buffer,
  kind: 'pdf' | 'png' | 'jpeg' | 'webp'
): boolean {
  if (!buffer || buffer.length < 4) return false;
  if (kind === 'pdf') {
    return buffer.subarray(0, 64).toString('latin1').includes('%PDF-');
  }
  if (kind === 'png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (kind === 'jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (kind === 'webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return true;
}

const aiRateMap = new Map<number, number[]>();
const activeAiLocks = new Set<string>();

export function checkAiRateLimit(userId: number, maxPerMinute = 25): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const timestamps = (aiRateMap.get(userId) || []).filter((t) => t > windowStart);
  if (timestamps.length >= maxPerMinute) {
    aiRateMap.set(userId, timestamps);
    return false;
  }
  timestamps.push(now);
  aiRateMap.set(userId, timestamps);
  return true;
}

export async function runWithUserAiLock<T>(
  userId: number,
  operationKey: string,
  fn: () => Promise<T>
): Promise<T> {
  const lockKey = `${userId}:${operationKey}`;
  if (activeAiLocks.has(lockKey)) {
    throw new DuplicateAiRequestError();
  }
  activeAiLocks.add(lockKey);
  try {
    return await fn();
  } finally {
    activeAiLocks.delete(lockKey);
  }
}

export function getAiErrorHttpStatus(error: unknown): number {
  if (error instanceof DuplicateAiRequestError) return 409;
  if (error instanceof AiQuotaExceededError) return 429;
  if (error instanceof AiTimeoutError) return 504;
  if (error instanceof SyllabusExtractionValidationError) return 422;
  return 502;
}

export async function logUserActivity(params: {
  userId: number;
  subjectId?: number | null;
  topicId?: number | null;
  eventType: string;
  title: string;
  detail?: string;
  xpDelta?: number;
}) {
  try {
    const xp = Math.max(0, params.xpDelta ?? 0);
    await db.insert(activityLogs).values({
      userId: params.userId,
      subjectId: params.subjectId ?? null,
      topicId: params.topicId ?? null,
      eventType: params.eventType,
      title: params.title.slice(0, 180),
      detail: (params.detail || '').slice(0, 300),
      xpDelta: xp,
    });
    if (xp > 0) {
      const [u] = await db
        .select({ xpPoints: users.xpPoints, gamificationEnabled: users.gamificationEnabled })
        .from(users)
        .where(eq(users.id, params.userId));
      if (u && u.gamificationEnabled) {
        await db
          .update(users)
          .set({ xpPoints: u.xpPoints + xp, updatedAt: new Date() })
          .where(eq(users.id, params.userId));
      }
    }
  } catch (err) {
    console.warn('Activity log skipped:', err instanceof Error ? err.message : String(err));
  }
}

export function sendDocumentError(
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

export async function buildUserAcademicSnapshot(userId: number, studentName = 'Scholar', streakDays = 0) {
  const today = new Date().toISOString().slice(0, 10);

  const [
    userSubjects,
    allUnits,
    allTopics,
    allMaterials,
    allQuestions,
    userExams,
    userFlashcards,
    userMistakes,
    userTasks,
    userFocus,
    userSchedules,
    recentLogs,
    latestInsights,
  ] = await Promise.all([
    db.select().from(subjects).where(eq(subjects.userId, userId)).orderBy(subjects.id),
    db.select().from(syllabusUnits).where(eq(syllabusUnits.userId, userId)).orderBy(syllabusUnits.orderIndex, syllabusUnits.id),
    db.select().from(syllabusTopics).where(eq(syllabusTopics.userId, userId)).orderBy(syllabusTopics.orderIndex, syllabusTopics.id),
    db.select({ id: studyMaterials.id, topicId: studyMaterials.topicId }).from(studyMaterials).where(eq(studyMaterials.userId, userId)),
    db.select({ id: questions.id, topicId: questions.topicId, subjectId: questions.subjectId, marks: questions.marks }).from(questions).where(eq(questions.userId, userId)),
    db.select().from(mockExams).where(eq(mockExams.userId, userId)).orderBy(desc(mockExams.startedAt)),
    db.select().from(flashcards).where(eq(flashcards.userId, userId)),
    db.select().from(mistakeEntries).where(eq(mistakeEntries.userId, userId)).orderBy(desc(mistakeEntries.createdAt)),
    db.select().from(studyTasks).where(eq(studyTasks.userId, userId)).orderBy(studyTasks.scheduledDate, studyTasks.id),
    db.select().from(focusSessions).where(eq(focusSessions.userId, userId)).orderBy(desc(focusSessions.completedAt)),
    db.select().from(examSchedules).where(eq(examSchedules.userId, userId)).orderBy(examSchedules.examDate),
    db.select().from(activityLogs).where(eq(activityLogs.userId, userId)).orderBy(desc(activityLogs.createdAt)).limit(12),
    db.select().from(studyInsights).where(and(eq(studyInsights.userId, userId), eq(studyInsights.insightType, 'next_study'))).orderBy(desc(studyInsights.createdAt)).limit(1),
  ]);

  const submittedExams = userExams.filter((e) => e.status === 'submitted');
  const submittedExamIds = submittedExams.map((e) => e.id);
  const examAnswersList =
    submittedExamIds.length > 0
      ? await db
          .select()
          .from(mockExamAnswers)
          .where(and(inArray(mockExamAnswers.examId, submittedExamIds), eq(mockExamAnswers.userId, userId)))
      : [];

  const qById = new Map(allQuestions.map((q) => [q.id, q]));
  const materialTopicIds = new Set(allMaterials.map((m) => m.topicId));
  const subjectNameMap = new Map(userSubjects.map((s) => [s.id, s.name]));

  // Map exam answers onto topics when question has topicId
  const topicExamStats = new Map<number, { attempts: number; marksAwarded: number; maxMarks: number }>();
  for (const ans of examAnswersList) {
    const q = qById.get(ans.questionId);
    if (!q || !q.topicId) continue;
    const prev = topicExamStats.get(q.topicId) || { attempts: 0, marksAwarded: 0, maxMarks: 0 };
    prev.attempts += 1;
    prev.marksAwarded += ans.marksAwarded;
    prev.maxMarks += q.marks;
    topicExamStats.set(q.topicId, prev);
  }

  const enrichedTopics = allTopics.map((topic) => {
    const tFlashcards = userFlashcards.filter((f) => f.topicId === topic.id);
    const tMistakes = userMistakes.filter(
      (m) =>
        m.topicId === topic.id ||
        (m.topicId === null &&
          m.subjectId === topic.subjectId &&
          m.topicTitle.toLowerCase().includes(topic.title.toLowerCase()))
    );
    const tOpenMistakes = tMistakes.filter((m) => m.status !== 'resolved').length;
    const tResolvedMistakes = tMistakes.filter((m) => m.status === 'resolved').length;
    const tExam = topicExamStats.get(topic.id);
    const examScorePct =
      tExam && tExam.maxMarks > 0 ? Math.round((tExam.marksAwarded / tExam.maxMarks) * 100) : null;

    const mastery = computeTopicMastery({
      topicId: topic.id,
      title: topic.title,
      status: topic.status,
      studiedCompleted: topic.studiedCompleted || topic.status === 'completed',
      confidenceScore: topic.confidenceScore || 0,
      hasStudyNotes: materialTopicIds.has(topic.id),
      practiceAttempts: tExam?.attempts ?? 0,
      practiceCorrect: tExam ? Math.round((tExam.marksAwarded / Math.max(1, tExam.maxMarks)) * tExam.attempts) : 0,
      examAttempts: tExam?.attempts ?? 0,
      examScorePct,
      flashcardCount: tFlashcards.length,
      flashcardMasteredCount: tFlashcards.filter((f) => f.masteryLevel === 'mastered').length,
      openMistakesCount: tOpenMistakes,
      resolvedMistakesCount: tResolvedMistakes,
      revisionDueDate: topic.revisionDueDate || null,
      todayIso: today,
    });

    return {
      ...topic,
      subjectName: subjectNameMap.get(topic.subjectId) || 'Subject',
      mastery,
    };
  });

  const openMistakes = userMistakes.filter((m) => m.status !== 'resolved');
  const resolvedMistakes = userMistakes.filter((m) => m.status === 'resolved');
  const dueFlashcards = userFlashcards.filter((f) => f.nextReviewDate <= today);

  const subjectSummaries = userSubjects.map((s) => {
    const sUnits = allUnits.filter((u) => u.subjectId === s.id);
    const sTopics = enrichedTopics.filter((t) => t.subjectId === s.id);
    const completedTopics = sTopics.filter(
      (t) => t.status === 'completed' || t.studiedCompleted
    ).length;
    const masteredTopics = sTopics.filter((t) => t.mastery.state === 'mastered').length;
    const needsRevisionCount = sTopics.filter(
      (t) => t.status === 'needs_revision' || t.mastery.state === 'needs_revision'
    ).length;
    const completedUnits = sUnits.filter((u) => {
      const uTopics = sTopics.filter((t) => t.unitId === u.id);
      return uTopics.length > 0 && uTopics.every((t) => t.status === 'completed' || t.studiedCompleted);
    }).length;
    const coveragePct =
      sTopics.length > 0 ? Math.round((completedTopics / sTopics.length) * 100) : 0;

    const avgTopicMastery =
      sTopics.length > 0
        ? Math.round(sTopics.reduce((acc, t) => acc + t.mastery.score, 0) / sTopics.length)
        : null;

    const sExams = submittedExams.filter((e) => e.subjectId === s.id);
    const sAvgExam =
      sExams.length > 0
        ? Math.round(sExams.reduce((acc, e) => acc + e.percentage, 0) / sExams.length)
        : null;
    const sFlashcards = userFlashcards.filter((f) => f.subjectId === s.id);
    const sDueFlashcards = sFlashcards.filter((f) => f.nextReviewDate <= today).length;
    const sOpenMistakes = openMistakes.filter((m) => m.subjectId === s.id).length;
    const sResolvedMistakes = resolvedMistakes.filter((m) => m.subjectId === s.id).length;

    const readiness = computeExamReadinessBreakdown({
      totalTopics: sTopics.length,
      studiedTopics: completedTopics,
      avgTopicMastery,
      avgExamPct: sAvgExam,
      submittedExamCount: sExams.length,
      dueFlashcardsCount: sDueFlashcards,
      totalFlashcardsCount: sFlashcards.length,
      openMistakesCount: sOpenMistakes,
      resolvedMistakesCount: sResolvedMistakes,
      streakDays,
    });

    const daysLeft = s.examDate
      ? Math.round(
          (new Date(`${s.examDate}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) /
            86_400_000
        )
      : null;

    return {
      ...s,
      daysLeft,
      totalUnits: sUnits.length,
      completedUnits,
      totalTopics: sTopics.length,
      completedTopics,
      masteredTopics,
      needsRevisionCount,
      openMistakesCount: sOpenMistakes,
      preparationPercentage: coveragePct,
      avgMasteryScore: avgTopicMastery ?? 0,
      readinessPercentage: readiness.overallScore,
    };
  });

  const studiedTopicsCount = enrichedTopics.filter(
    (t) => t.status === 'completed' || t.studiedCompleted
  ).length;
  const avgTopicMasteryGlobal =
    enrichedTopics.length > 0
      ? Math.round(
          enrichedTopics.reduce((acc, t) => acc + t.mastery.score, 0) / enrichedTopics.length
        )
      : null;
  const avgMockScore =
    submittedExams.length > 0
      ? Math.round(submittedExams.reduce((acc, e) => acc + e.percentage, 0) / submittedExams.length)
      : null;

  const globalReadiness = computeExamReadinessBreakdown({
    totalTopics: enrichedTopics.length,
    studiedTopics: studiedTopicsCount,
    avgTopicMastery: avgTopicMasteryGlobal,
    avgExamPct: avgMockScore,
    submittedExamCount: submittedExams.length,
    dueFlashcardsCount: dueFlashcards.length,
    totalFlashcardsCount: userFlashcards.length,
    openMistakesCount: openMistakes.length,
    resolvedMistakesCount: resolvedMistakes.length,
    streakDays,
  });

  const weakTopics = enrichedTopics
    .filter((t) => t.mastery.isWeak)
    .sort((a, b) => a.mastery.score - b.mastery.score);

  const nextUnstartedTopic = enrichedTopics.find((t) => t.status === 'not_started') || null;

  const fallbackNext = buildDeterministicNextStudyRecommendation({
    studentName,
    subjects: subjectSummaries.map((s) => ({
      id: s.id,
      name: s.name,
      examDate: s.examDate,
      daysLeft: s.daysLeft,
      readinessPct: s.readinessPercentage,
    })),
    weakestTopic: weakTopics[0]
      ? {
          id: weakTopics[0].id,
          subjectId: weakTopics[0].subjectId,
          subjectName: weakTopics[0].subjectName,
          title: weakTopics[0].title,
          reason: weakTopics[0].mastery.weakReason,
        }
      : null,
    nextUnstartedTopic: nextUnstartedTopic
      ? {
          id: nextUnstartedTopic.id,
          subjectId: nextUnstartedTopic.subjectId,
          subjectName: nextUnstartedTopic.subjectName,
          title: nextUnstartedTopic.title,
        }
      : null,
    dueFlashcardsCount: dueFlashcards.length,
    openMistakesCount: openMistakes.length,
  });

  return {
    today,
    userSubjects,
    allUnits,
    enrichedTopics,
    subjectSummaries,
    submittedExams,
    userExams,
    userFlashcards,
    dueFlashcards,
    userMistakes,
    openMistakes,
    resolvedMistakes,
    userTasks,
    userFocus,
    userSchedules,
    recentLogs,
    latestInsight: latestInsights[0] || null,
    fallbackNext,
    globalReadiness,
    weakTopics,
    avgMockScore,
    studiedTopicsCount,
    avgTopicMasteryGlobal: avgTopicMasteryGlobal ?? 0,
  };
}
