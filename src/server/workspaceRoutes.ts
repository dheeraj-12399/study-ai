import express from 'express';
import mammoth from 'mammoth';
import multer from 'multer';
import path from 'path';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  aiConversations,
  aiMessages,
  examPatterns,
  examSchedules,
  extractedPaperQuestions,
  flashcards,
  focusSessions,
  mistakeEntries,
  mockExams,
  notebookEntries,
  previousPapers,
  questions,
  studyAvailability,
  studyInsights,
  studyMaterials,
  studyTasks,
  subjects,
  syllabusTopics,
  syllabusUnits,
} from '../db/schema.ts';
import { AuthRequest, requireAuth } from '../middleware/auth.ts';
import {
  extractPreviousPaperQuestions,
  generateConceptMap,
  generateFlashcards,
  generateNaturalNextStudyAdvice,
  generatePracticeQuestions,
  SyllabusExtractionValidationError,
} from '../services/ai.ts';
import {
  computeTopicPlannerPriority,
  getDefaultWeeklyAvailability,
  validateExamPatternSections,
} from '../services/academicIntelligence.ts';
import {
  addDaysIso,
  buildUserAcademicSnapshot,
  checkAiRateLimit,
  getAiErrorHttpStatus,
  logUserActivity,
  parsePositiveIntId,
  runWithUserAiLock,
  sanitizeFileName,
  sendDocumentError,
  validateBinaryMagicBytes,
} from './sharedHelpers.ts';

const paperUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

export function createWorkspaceRouter(): express.Router {
  const router = express.Router();

  // ========================
  // 1. LEARNING ROADMAP & TOPIC WORKSPACE
  // ========================
  router.get('/roadmap', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const snapshot = await buildUserAcademicSnapshot(user.id, user.fullName || 'Scholar', user.streakDays);

      const subjectsPayload = snapshot.subjectSummaries.map((subj) => {
        const sUnits = snapshot.allUnits
          .filter((u) => u.subjectId === subj.id)
          .sort((a, b) => a.orderIndex - b.orderIndex || a.id - b.id);

        const unitsPayload = sUnits.map((unit) => {
          const uTopics = snapshot.enrichedTopics
            .filter((t) => t.unitId === unit.id)
            .sort((a, b) => a.orderIndex - b.orderIndex || a.id - b.id);

          const studiedCount = uTopics.filter((t) => t.studiedCompleted || t.status === 'completed').length;
          const masteredCount = uTopics.filter((t) => t.mastery.state === 'mastered').length;
          const avgMastery =
            uTopics.length > 0
              ? Math.round(uTopics.reduce((acc, t) => acc + t.mastery.score, 0) / uTopics.length)
              : 0;
          const checkpointUnlocked =
            uTopics.length > 0 && uTopics.every((t) => t.studiedCompleted || t.status === 'completed' || t.mastery.score >= 50);

          return {
            ...unit,
            topicsCount: uTopics.length,
            studiedCount,
            masteredCount,
            avgMastery,
            checkpointUnlocked,
            topics: uTopics,
          };
        });

        return {
          ...subj,
          units: unitsPayload,
        };
      });

      res.json({
        subjects: subjectsPayload,
        readiness: snapshot.globalReadiness,
      });
    } catch (error) {
      console.error('Roadmap fetch error:', error);
      res.status(500).json({ error: 'Unable to load learning roadmap.' });
    }
  });

  router.get('/topics/:id/workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const topicId = parsePositiveIntId(req.params.id);
      if (!topicId) return res.status(400).json({ error: 'Invalid topic ID.' });

      const [topic] = await db
        .select()
        .from(syllabusTopics)
        .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)));
      if (!topic) return res.status(404).json({ error: 'Topic not found.' });

      const [[unit], [subject], materials, tFlashcards, tQuestions, tMistakes, tNotes, snapshot] =
        await Promise.all([
          db.select().from(syllabusUnits).where(and(eq(syllabusUnits.id, topic.unitId), eq(syllabusUnits.userId, user.id))),
          db.select().from(subjects).where(and(eq(subjects.id, topic.subjectId), eq(subjects.userId, user.id))),
          db.select().from(studyMaterials).where(and(eq(studyMaterials.topicId, topic.id), eq(studyMaterials.userId, user.id))),
          db.select().from(flashcards).where(and(eq(flashcards.topicId, topic.id), eq(flashcards.userId, user.id))),
          db.select().from(questions).where(and(eq(questions.topicId, topic.id), eq(questions.userId, user.id))).orderBy(desc(questions.createdAt)),
          db.select().from(mistakeEntries).where(and(eq(mistakeEntries.userId, user.id), eq(mistakeEntries.subjectId, topic.subjectId))).orderBy(desc(mistakeEntries.createdAt)),
          db.select().from(notebookEntries).where(and(eq(notebookEntries.topicId, topic.id), eq(notebookEntries.userId, user.id))).orderBy(desc(notebookEntries.updatedAt)),
          buildUserAcademicSnapshot(user.id, user.fullName || 'Scholar', user.streakDays),
        ]);

      const enrichedTopic = snapshot.enrichedTopics.find((t) => t.id === topic.id);
      const siblingTopics = snapshot.enrichedTopics
        .filter((t) => t.unitId === topic.unitId && t.id !== topic.id)
        .map((t) => ({ id: t.id, title: t.title, mastery: t.mastery }));

      const topicMistakes = tMistakes.filter(
        (m) => m.topicId === topic.id || m.topicTitle.toLowerCase().includes(topic.title.toLowerCase())
      );

      res.json({
        topic: enrichedTopic || topic,
        unit,
        subject,
        material: materials[0] || null,
        flashcards: tFlashcards,
        questions: tQuestions,
        mistakes: topicMistakes,
        notebookEntries: tNotes,
        siblingTopics,
      });
    } catch (error) {
      console.error('Topic workspace load error:', error);
      res.status(500).json({ error: 'Unable to load topic workspace.' });
    }
  });

  router.patch('/topics/:id/mastery-signal', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const topicId = parsePositiveIntId(req.params.id);
      if (!topicId) return res.status(400).json({ error: 'Invalid topic ID.' });

      const schema = z.object({
        studiedCompleted: z.boolean().optional(),
        confidenceScore: z.number().int().min(0).max(5).optional(),
        estimatedMinutes: z.number().int().min(10).max(480).optional(),
        importanceScore: z.number().int().min(1).max(10).optional(),
        revisionDueDate: z
          .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
          .optional(),
        status: z.enum(['not_started', 'in_progress', 'completed', 'needs_revision']).optional(),
        prerequisitesJson: z
          .array(
            z.object({
              topicId: z.number().int().positive().nullable(),
              title: z.string().trim().min(1).max(160),
              reason: z.string().trim().max(300).default(''),
              isAiInferred: z.boolean().optional(),
            })
          )
          .optional(),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid topic mastery signal.' });

      const [existing] = await db
        .select()
        .from(syllabusTopics)
        .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)));
      if (!existing) return res.status(404).json({ error: 'Topic not found.' });

      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (parsed.data.studiedCompleted !== undefined) {
        updates.studiedCompleted = parsed.data.studiedCompleted;
        if (parsed.data.studiedCompleted) {
          updates.lastStudiedAt = new Date();
          if (existing.status === 'not_started') updates.status = 'completed';
        }
      }
      if (parsed.data.status !== undefined) {
        updates.status = parsed.data.status;
        if (parsed.data.status === 'completed') {
          updates.studiedCompleted = true;
          updates.lastStudiedAt = new Date();
        }
      }
      if (parsed.data.confidenceScore !== undefined) updates.confidenceScore = parsed.data.confidenceScore;
      if (parsed.data.estimatedMinutes !== undefined) updates.estimatedMinutes = parsed.data.estimatedMinutes;
      if (parsed.data.importanceScore !== undefined) updates.importanceScore = parsed.data.importanceScore;
      if (parsed.data.revisionDueDate !== undefined) {
        updates.revisionDueDate = parsed.data.revisionDueDate || null;
      }
      if (parsed.data.prerequisitesJson !== undefined) {
        updates.prerequisitesJson = parsed.data.prerequisitesJson;
      }

      const [updated] = await db
        .update(syllabusTopics)
        .set(updates)
        .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)))
        .returning();

      await logUserActivity({
        userId: user.id,
        subjectId: existing.subjectId,
        topicId: existing.id,
        eventType: 'topic_updated',
        title: `Updated "${existing.title}"`,
        detail: parsed.data.studiedCompleted ? 'Marked topic as studied' : `Status: ${updated.status}`,
        xpDelta: parsed.data.studiedCompleted && !existing.studiedCompleted ? 15 : 5,
      });

      res.json({ topic: updated });
    } catch (error) {
      console.error('Mastery signal update error:', error);
      res.status(500).json({ error: 'Unable to update topic progress.' });
    }
  });

  router.post('/topics/:id/concept-map', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      if (!checkAiRateLimit(user.id)) {
        return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
      }
      const topicId = parsePositiveIntId(req.params.id);
      if (!topicId) return res.status(400).json({ error: 'Invalid topic ID.' });

      const [topic] = await db
        .select()
        .from(syllabusTopics)
        .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)));
      if (!topic) return res.status(404).json({ error: 'Topic not found.' });

      const [[unit], [subject], unitTopics] = await Promise.all([
        db.select().from(syllabusUnits).where(and(eq(syllabusUnits.id, topic.unitId), eq(syllabusUnits.userId, user.id))),
        db.select().from(subjects).where(and(eq(subjects.id, topic.subjectId), eq(subjects.userId, user.id))),
        db.select().from(syllabusTopics).where(and(eq(syllabusTopics.unitId, topic.unitId), eq(syllabusTopics.userId, user.id))),
      ]);

      const conceptMap = await runWithUserAiLock(user.id, `concept-map:${topicId}`, () =>
        generateConceptMap({
          subjectName: subject?.name || 'Academic Subject',
          unitTitle: unit?.title || 'Unit',
          topicTitle: topic.title,
          subtopics: topic.subtopics || [],
          siblingTopics: unitTopics.filter((t) => t.id !== topic.id).map((t) => t.title),
        })
      );

      const [updated] = await db
        .update(syllabusTopics)
        .set({ conceptMapJson: conceptMap, updatedAt: new Date() })
        .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)))
        .returning();

      res.json({ conceptMap: updated.conceptMapJson });
    } catch (error) {
      const status = getAiErrorHttpStatus(error);
      res.status(status).json({
        error: error instanceof Error ? error.message : 'Unable to generate concept map.',
      });
    }
  });

  // Quick Topic Quiz (generates or retrieves topic quiz questions, grades answers server-side)
  router.post('/topics/:id/quiz', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      if (!checkAiRateLimit(user.id)) {
        return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
      }
      const topicId = parsePositiveIntId(req.params.id);
      if (!topicId) return res.status(400).json({ error: 'Invalid topic ID.' });

      const [topic] = await db
        .select()
        .from(syllabusTopics)
        .where(and(eq(syllabusTopics.id, topicId), eq(syllabusTopics.userId, user.id)));
      if (!topic) return res.status(404).json({ error: 'Topic not found.' });

      const [[unit], [subject]] = await Promise.all([
        db.select().from(syllabusUnits).where(and(eq(syllabusUnits.id, topic.unitId), eq(syllabusUnits.userId, user.id))),
        db.select().from(subjects).where(and(eq(subjects.id, topic.subjectId), eq(subjects.userId, user.id))),
      ]);

      const schema = z.object({
        action: z.enum(['generate', 'grade']).default('generate'),
        count: z.number().int().min(3).max(8).default(4),
        answers: z
          .array(
            z.object({
              questionId: z.number().int().positive(),
              answerText: z.string().max(4000).default(''),
            })
          )
          .optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: 'Invalid quiz payload.' });

      if (parsed.data.action === 'generate') {
        const generated = await runWithUserAiLock(user.id, `topic-quiz:${topicId}`, () =>
          generatePracticeQuestions({
            subjectName: subject?.name || 'Academic Subject',
            unitTitle: unit?.title,
            topicTitles: [topic.title, ...(topic.subtopics || []).slice(0, 4)],
            questionType: 'mcq',
            difficulty: 'medium',
            count: parsed.data.count,
            marks: 2,
          })
        );

        const saved = await db.transaction(async (tx) => {
          const rows = [];
          for (const q of generated) {
            const [row] = await tx
              .insert(questions)
              .values({
                userId: user.id,
                subjectId: topic.subjectId,
                unitId: topic.unitId,
                topicId: topic.id,
                questionType: 'mcq',
                difficulty: q.difficulty,
                marks: 2,
                questionText: q.questionText,
                options: q.options || [],
                correctAnswer: q.correctAnswer,
                explanation: q.explanation,
                sourceType: 'ai_practice',
                sourceLabel: `Quick Quiz · ${topic.title}`,
              })
              .returning();
            rows.push({
              id: row.id,
              questionType: row.questionType,
              marks: row.marks,
              questionText: row.questionText,
              options: row.options,
            });
          }
          return rows;
        });

        return res.json({ questions: saved });
      }

      // Grading quick quiz
      const submittedAnswers = parsed.data.answers || [];
      if (submittedAnswers.length === 0) {
        return res.status(400).json({ error: 'Submit at least one answer.' });
      }
      const qIds = submittedAnswers.map((a) => a.questionId);
      const dbQuestions = await db
        .select()
        .from(questions)
        .where(and(inArray(questions.id, qIds), eq(questions.userId, user.id)));

      const qMap = new Map(dbQuestions.map((q) => [q.id, q]));
      let correctCount = 0;
      const results = [];

      for (const item of submittedAnswers) {
        const q = qMap.get(item.questionId);
        if (!q) continue;
        const normStudent = item.answerText.trim().toLowerCase();
        const normCorrect = q.correctAnswer.trim().toLowerCase();
        const isCorrect = Boolean(normStudent && normCorrect && normStudent === normCorrect);
        if (isCorrect) {
          correctCount += 1;
        } else {
          await db.insert(mistakeEntries).values({
            userId: user.id,
            subjectId: topic.subjectId,
            topicId: topic.id,
            questionId: q.id,
            topicTitle: topic.title,
            questionText: q.questionText,
            userAnswer: item.answerText.trim() || '(Unanswered)',
            correctAnswer: q.correctAnswer,
            reflectionNote: q.explanation || '',
            mistakeCategory: 'concept_misunderstanding',
            source: 'practice',
            status: 'open',
          });
        }
        results.push({
          questionId: q.id,
          questionText: q.questionText,
          studentAnswer: item.answerText,
          correctAnswer: q.correctAnswer,
          explanation: q.explanation,
          isCorrect,
        });
      }

      const scorePct = results.length > 0 ? Math.round((correctCount / results.length) * 100) : 0;
      await db
        .update(syllabusTopics)
        .set({
          lastStudiedAt: new Date(),
          studiedCompleted: scorePct >= 60 ? true : topic.studiedCompleted,
          status: scorePct < 50 ? 'needs_revision' : topic.status === 'not_started' ? 'in_progress' : topic.status,
          updatedAt: new Date(),
        })
        .where(and(eq(syllabusTopics.id, topic.id), eq(syllabusTopics.userId, user.id)));

      await logUserActivity({
        userId: user.id,
        subjectId: topic.subjectId,
        topicId: topic.id,
        eventType: 'topic_quiz_completed',
        title: `Completed quiz on "${topic.title}" (${scorePct}%)`,
        detail: `${correctCount}/${results.length} questions answered accurately`,
        xpDelta: 15 + correctCount * 5,
      });

      return res.json({
        correctCount,
        totalQuestions: results.length,
        percentage: scorePct,
        results,
      });
    } catch (error) {
      const status = getAiErrorHttpStatus(error);
      res.status(status).json({
        error: error instanceof Error ? error.message : 'Unable to process topic quiz.',
      });
    }
  });

  // ========================
  // 2. AI NEXT STUDY RECOMMENDATION (Persisted + Quota Fallback)
  // ========================
  router.post('/dashboard/ai-recommendation', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const snapshot = await buildUserAcademicSnapshot(user.id, user.fullName || 'Scholar', user.streakDays);

      let advice = snapshot.fallbackNext.content;
      let isAiGenerated = false;

      if (checkAiRateLimit(user.id)) {
        try {
          advice = await runWithUserAiLock(user.id, 'dashboard:ai-rec', () =>
            generateNaturalNextStudyAdvice({
              studentName: user.fullName || user.email.split('@')[0] || 'Scholar',
              contextSnapshot: {
                subjects: snapshot.subjectSummaries.map((s) => ({
                  name: s.name,
                  examDate: s.examDate,
                  daysLeft: s.daysLeft,
                  coveragePct: s.preparationPercentage,
                  readinessPct: s.readinessPercentage,
                })),
                weakTopics: snapshot.weakTopics.slice(0, 4).map((t) => ({
                  subject: t.subjectName,
                  topic: t.title,
                  reason: t.mastery.weakReason,
                })),
                dueFlashcards: snapshot.dueFlashcards.length,
                openMistakes: snapshot.openMistakes.length,
                recentExamAvgPct: snapshot.avgMockScore,
              },
            })
          );
          isAiGenerated = true;
        } catch (aiErr) {
          console.warn('Dashboard AI recommendation fell back to deterministic engine:', aiErr);
        }
      }

      const [saved] = await db
        .insert(studyInsights)
        .values({
          userId: user.id,
          insightType: 'next_study',
          content: advice,
          recommendedTopicId: snapshot.fallbackNext.recommendedTopicId,
          recommendedSubjectId: snapshot.fallbackNext.recommendedSubjectId,
          recommendedPath: snapshot.fallbackNext.recommendedPath,
          isAiGenerated,
        })
        .returning();

      res.json({ insight: saved });
    } catch (error) {
      console.error('Next study recommendation error:', error);
      res.status(500).json({ error: 'Unable to generate recommendation.' });
    }
  });

  // ========================
  // 3. UNIVERSAL SEARCH & EXPORTS
  // ========================
  router.get('/search', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      if (!rawQ) {
        return res.json({ groups: [] });
      }

      const [subs, units, topics, notes, qRows, fRows, mRows, eRows, tRows, nbRows, convRows] =
        await Promise.all([
          db.select().from(subjects).where(eq(subjects.userId, user.id)),
          db.select().from(syllabusUnits).where(eq(syllabusUnits.userId, user.id)),
          db.select().from(syllabusTopics).where(eq(syllabusTopics.userId, user.id)),
          db.select().from(studyMaterials).where(eq(studyMaterials.userId, user.id)),
          db.select().from(questions).where(eq(questions.userId, user.id)),
          db.select().from(flashcards).where(eq(flashcards.userId, user.id)),
          db.select().from(mistakeEntries).where(eq(mistakeEntries.userId, user.id)),
          db.select().from(mockExams).where(eq(mockExams.userId, user.id)),
          db.select().from(studyTasks).where(eq(studyTasks.userId, user.id)),
          db.select().from(notebookEntries).where(eq(notebookEntries.userId, user.id)),
          db.select().from(aiConversations).where(eq(aiConversations.userId, user.id)),
        ]);

      const subMap = new Map(subs.map((s) => [s.id, s.name]));
      const topicMap = new Map(topics.map((t) => [t.id, t]));

      const groups = [
        {
          category: 'Subjects',
          items: subs
            .filter((s) => s.name.toLowerCase().includes(rawQ) || s.code.toLowerCase().includes(rawQ))
            .slice(0, 5)
            .map((s) => ({ id: `subj-${s.id}`, title: s.name, subtitle: s.code || 'Subject', to: `/subjects/${s.id}` })),
        },
        {
          category: 'Topics & Roadmap',
          items: topics
            .filter((t) => t.title.toLowerCase().includes(rawQ) || t.subtopics.some((st) => st.toLowerCase().includes(rawQ)))
            .slice(0, 6)
            .map((t) => ({
              id: `topic-${t.id}`,
              title: t.title,
              subtitle: subMap.get(t.subjectId) || 'Topic',
              to: `/roadmap?subjectId=${t.subjectId}&topicId=${t.id}`,
            })),
        },
        {
          category: 'Units',
          items: units
            .filter((u) => u.title.toLowerCase().includes(rawQ))
            .slice(0, 4)
            .map((u) => ({
              id: `unit-${u.id}`,
              title: `${u.unitNumber}: ${u.title}`,
              subtitle: subMap.get(u.subjectId) || 'Unit',
              to: `/subjects/${u.subjectId}`,
            })),
        },
        {
          category: 'Study Notes',
          items: notes
            .filter(
              (n) =>
                n.simpleExplanation.toLowerCase().includes(rawQ) ||
                (topicMap.get(n.topicId)?.title || '').toLowerCase().includes(rawQ)
            )
            .slice(0, 5)
            .map((n) => ({
              id: `note-${n.id}`,
              title: topicMap.get(n.topicId)?.title || 'Study Notes',
              subtitle: subMap.get(n.subjectId) || 'Notes Library',
              to: `/notes`,
            })),
        },
        {
          category: 'Personal Notebook',
          items: nbRows
            .filter((nb) => nb.title.toLowerCase().includes(rawQ) || nb.content.toLowerCase().includes(rawQ))
            .slice(0, 5)
            .map((nb) => ({
              id: `nb-${nb.id}`,
              title: nb.title,
              subtitle: nb.entryType,
              to: `/notebook`,
            })),
        },
        {
          category: 'Question Bank',
          items: qRows
            .filter((q) => q.questionText.toLowerCase().includes(rawQ))
            .slice(0, 5)
            .map((q) => ({
              id: `q-${q.id}`,
              title: q.questionText.slice(0, 90),
              subtitle: `${q.marks} marks · ${q.questionType}`,
              to: `/questions`,
            })),
        },
        {
          category: 'Flashcards',
          items: fRows
            .filter((f) => f.front.toLowerCase().includes(rawQ) || f.back.toLowerCase().includes(rawQ))
            .slice(0, 4)
            .map((f) => ({
              id: `fc-${f.id}`,
              title: f.front.slice(0, 80),
              subtitle: subMap.get(f.subjectId) || 'Flashcard',
              to: `/flashcards?subjectId=${f.subjectId}`,
            })),
        },
        {
          category: 'Mistake Bank',
          items: mRows
            .filter((m) => m.questionText.toLowerCase().includes(rawQ) || m.topicTitle.toLowerCase().includes(rawQ))
            .slice(0, 4)
            .map((m) => ({
              id: `mk-${m.id}`,
              title: m.questionText.slice(0, 80),
              subtitle: `${m.status} · ${m.topicTitle || 'Mistake'}`,
              to: `/mistakes?subjectId=${m.subjectId}`,
            })),
        },
        {
          category: 'Mock Exams',
          items: eRows
            .filter((e) => e.title.toLowerCase().includes(rawQ))
            .slice(0, 4)
            .map((e) => ({
              id: `ex-${e.id}`,
              title: e.title,
              subtitle: e.status === 'submitted' ? `${e.percentage}%` : 'In progress',
              to: `/exams`,
            })),
        },
        {
          category: 'Planner Tasks',
          items: tRows
            .filter((t) => t.title.toLowerCase().includes(rawQ))
            .slice(0, 4)
            .map((t) => ({
              id: `task-${t.id}`,
              title: t.title,
              subtitle: `${t.scheduledDate} · ${t.durationMinutes}m`,
              to: `/planner`,
            })),
        },
        {
          category: 'AI Tutor Chats',
          items: convRows
            .filter((c) => c.title.toLowerCase().includes(rawQ))
            .slice(0, 4)
            .map((c) => ({
              id: `conv-${c.id}`,
              title: c.title,
              subtitle: `Mode: ${c.explanationMode}`,
              to: `/tutor`,
            })),
        },
      ].filter((g) => g.items.length > 0);

      res.json({ groups });
    } catch (error) {
      console.error('Search error:', error);
      res.status(500).json({ error: 'Search failed.' });
    }
  });

  router.get('/exports/bundle', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const subjectId = req.query.subjectId ? parsePositiveIntId(req.query.subjectId) : null;
      const [subs, topics, notes, nb, userMistakes, userFlashcards, exams] = await Promise.all([
        db.select().from(subjects).where(eq(subjects.userId, user.id)),
        db.select().from(syllabusTopics).where(eq(syllabusTopics.userId, user.id)),
        db.select().from(studyMaterials).where(eq(studyMaterials.userId, user.id)),
        db.select().from(notebookEntries).where(eq(notebookEntries.userId, user.id)),
        db.select().from(mistakeEntries).where(eq(mistakeEntries.userId, user.id)),
        db.select().from(flashcards).where(eq(flashcards.userId, user.id)),
        db.select().from(mockExams).where(and(eq(mockExams.userId, user.id), eq(mockExams.status, 'submitted'))),
      ]);

      const filterBySub = <T extends { subjectId: number | null }>(rows: T[]) =>
        subjectId ? rows.filter((r) => r.subjectId === subjectId) : rows;

      res.json({
        exportedAt: new Date().toISOString(),
        studentName: user.fullName || user.email,
        subjects: subjectId ? subs.filter((s) => s.id === subjectId) : subs,
        topics: filterBySub(topics),
        studyNotes: filterBySub(notes),
        notebookEntries: filterBySub(nb),
        mistakes: filterBySub(userMistakes),
        flashcards: filterBySub(userFlashcards),
        submittedExams: filterBySub(exams),
      });
    } catch {
      res.status(500).json({ error: 'Unable to prepare export bundle.' });
    }
  });

  // ========================
  // 4. PERSONAL ACADEMIC NOTEBOOK
  // ========================
  router.get('/notebook', requireAuth, async (req: AuthRequest, res) => {
    try {
      const entries = await db
        .select()
        .from(notebookEntries)
        .where(eq(notebookEntries.userId, req.dbUser!.id))
        .orderBy(desc(notebookEntries.updatedAt));
      res.json({ entries });
    } catch {
      res.status(500).json({ error: 'Failed to load study notebook.' });
    }
  });

  router.post('/notebook', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const schema = z.object({
        subjectId: z.number().int().positive().nullable().optional(),
        unitId: z.number().int().positive().nullable().optional(),
        topicId: z.number().int().positive().nullable().optional(),
        title: z.string().trim().min(1).max(200),
        content: z.string().max(40000).default(''),
        entryType: z
          .enum(['note', 'formula', 'mnemonic', 'summary', 'exam_tip', 'revision_sheet'])
          .default('note'),
        tags: z.array(z.string().trim().max(40)).max(12).default([]),
        isBookmarked: z.boolean().default(false),
        needsRevision: z.boolean().default(false),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid notebook entry.' });

      if (parsed.data.subjectId) {
        const [subj] = await db
          .select({ id: subjects.id })
          .from(subjects)
          .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
        if (!subj) return res.status(404).json({ error: 'Selected subject not found.' });
      }

      const [entry] = await db
        .insert(notebookEntries)
        .values({
          userId: user.id,
          subjectId: parsed.data.subjectId ?? null,
          unitId: parsed.data.unitId ?? null,
          topicId: parsed.data.topicId ?? null,
          title: parsed.data.title,
          content: parsed.data.content,
          entryType: parsed.data.entryType,
          tags: parsed.data.tags.filter(Boolean),
          isBookmarked: parsed.data.isBookmarked,
          needsRevision: parsed.data.needsRevision,
        })
        .returning();

      await logUserActivity({
        userId: user.id,
        subjectId: entry.subjectId,
        topicId: entry.topicId,
        eventType: 'notebook_created',
        title: `Created notebook note "${entry.title}"`,
        xpDelta: 10,
      });

      res.json({ entry });
    } catch {
      res.status(500).json({ error: 'Unable to save notebook entry.' });
    }
  });

  router.patch('/notebook/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid entry ID.' });
      const schema = z.object({
        title: z.string().trim().min(1).max(200).optional(),
        content: z.string().max(40000).optional(),
        entryType: z
          .enum(['note', 'formula', 'mnemonic', 'summary', 'exam_tip', 'revision_sheet'])
          .optional(),
        tags: z.array(z.string().trim().max(40)).max(12).optional(),
        isBookmarked: z.boolean().optional(),
        needsRevision: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid notebook update.' });

      const [updated] = await db
        .update(notebookEntries)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(and(eq(notebookEntries.id, id), eq(notebookEntries.userId, req.dbUser!.id)))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Notebook entry not found.' });
      res.json({ entry: updated });
    } catch {
      res.status(500).json({ error: 'Unable to update notebook entry.' });
    }
  });

  router.delete('/notebook/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid entry ID.' });
      const deleted = await db
        .delete(notebookEntries)
        .where(and(eq(notebookEntries.id, id), eq(notebookEntries.userId, req.dbUser!.id)))
        .returning({ id: notebookEntries.id });
      if (deleted.length === 0) return res.status(404).json({ error: 'Notebook entry not found.' });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to delete notebook entry.' });
    }
  });

  // ========================
  // 5. AVAILABILITY, EXAM CALENDAR & SMART WEIGHTED PLANNER
  // ========================
  router.get('/availability', requireAuth, async (req: AuthRequest, res) => {
    try {
      const [row] = await db
        .select()
        .from(studyAvailability)
        .where(eq(studyAvailability.userId, req.dbUser!.id));
      if (!row) {
        return res.json({
          availability: {
            weeklyDaysJson: getDefaultWeeklyAvailability(),
            preferredSessionMinutes: 45,
            breakMinutes: 10,
          },
        });
      }
      res.json({ availability: row });
    } catch {
      res.status(500).json({ error: 'Failed to load study availability.' });
    }
  });

  router.put('/availability', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const schema = z.object({
        weeklyDaysJson: z
          .array(
            z.object({
              day: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
              availableMinutes: z.number().int().min(0).max(720),
              preferredSlot: z.enum(['morning', 'afternoon', 'evening', 'night', 'flexible']),
            })
          )
          .length(7),
        preferredSessionMinutes: z.number().int().min(15).max(180),
        breakMinutes: z.number().int().min(5).max(45),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid study availability settings.' });

      const [existing] = await db
        .select()
        .from(studyAvailability)
        .where(eq(studyAvailability.userId, user.id));

      if (existing) {
        const [updated] = await db
          .update(studyAvailability)
          .set({ ...parsed.data, updatedAt: new Date() })
          .where(eq(studyAvailability.userId, user.id))
          .returning();
        return res.json({ availability: updated });
      }

      const [inserted] = await db
        .insert(studyAvailability)
        .values({ userId: user.id, ...parsed.data })
        .returning();
      res.json({ availability: inserted });
    } catch {
      res.status(500).json({ error: 'Unable to save study availability.' });
    }
  });

  router.get('/calendar/exams', requireAuth, async (req: AuthRequest, res) => {
    try {
      const [rows, subs] = await Promise.all([
        db
          .select()
          .from(examSchedules)
          .where(eq(examSchedules.userId, req.dbUser!.id))
          .orderBy(examSchedules.examDate),
        db.select().from(subjects).where(eq(subjects.userId, req.dbUser!.id)),
      ]);
      res.json({ schedules: rows, subjects: subs });
    } catch {
      res.status(500).json({ error: 'Unable to load exam calendar.' });
    }
  });

  router.post('/calendar/exams', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const schema = z.object({
        subjectId: z.number().int().positive().nullable().optional(),
        title: z.string().trim().min(1).max(160),
        examType: z
          .enum([
            'internal_exam',
            'midterm',
            'semester_final',
            'unit_test',
            'quiz',
            'practical',
            'viva',
            'assignment',
          ])
          .default('internal_exam'),
        examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        startTime: z.string().max(20).default('09:30'),
        durationMinutes: z.number().int().min(10).max(480).default(90),
        location: z.string().max(120).default(''),
        syllabusScope: z.string().max(400).default(''),
        notes: z.string().max(1000).default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid exam schedule entry.' });

      if (parsed.data.subjectId) {
        const [subj] = await db
          .select()
          .from(subjects)
          .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.userId, user.id)));
        if (!subj) return res.status(404).json({ error: 'Subject not found.' });
        // Also keep subject examDate synced if subject had no examDate yet
        if (!subj.examDate) {
          await db
            .update(subjects)
            .set({ examDate: parsed.data.examDate, examName: parsed.data.title })
            .where(and(eq(subjects.id, subj.id), eq(subjects.userId, user.id)));
        }
      }

      const [created] = await db
        .insert(examSchedules)
        .values({ userId: user.id, ...parsed.data })
        .returning();
      res.json({ schedule: created });
    } catch {
      res.status(500).json({ error: 'Unable to create exam schedule entry.' });
    }
  });

  router.delete('/calendar/exams/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid schedule ID.' });
      const deleted = await db
        .delete(examSchedules)
        .where(and(eq(examSchedules.id, id), eq(examSchedules.userId, req.dbUser!.id)))
        .returning({ id: examSchedules.id });
      if (deleted.length === 0) return res.status(404).json({ error: 'Exam event not found.' });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to delete exam event.' });
    }
  });

  router.post('/planner/smart-preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const schema = z.object({
        daysCount: z.number().int().min(1).max(14).default(7),
        subjectIds: z.array(z.number().int().positive()).optional(),
        includeRevision: z.boolean().default(true),
        includePractice: z.boolean().default(true),
        sessionMinutes: z.number().int().min(20).max(120).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: 'Invalid planner options.' });

      const [snapshot, availRow] = await Promise.all([
        buildUserAcademicSnapshot(user.id, user.fullName || 'Scholar', user.streakDays),
        db.select().from(studyAvailability).where(eq(studyAvailability.userId, user.id)),
      ]);

      const availability = availRow[0]?.weeklyDaysJson?.length
        ? availRow[0].weeklyDaysJson
        : getDefaultWeeklyAvailability();
      const sessionLen =
        parsed.data.sessionMinutes || availRow[0]?.preferredSessionMinutes || 45;

      const selectedSet = parsed.data.subjectIds?.length
        ? new Set(parsed.data.subjectIds)
        : null;

      const subMap = new Map(snapshot.subjectSummaries.map((s) => [s.id, s]));
      const unitMap = new Map(snapshot.allUnits.map((u) => [u.id, u.title]));

      const candidates = snapshot.enrichedTopics
        .filter((t) => (!selectedSet || selectedSet.has(t.subjectId)) && t.mastery.state !== 'mastered')
        .map((t) => {
          const s = subMap.get(t.subjectId);
          const openM = snapshot.openMistakes.filter(
            (m) => m.topicId === t.id || (m.subjectId === t.subjectId && m.topicTitle.toLowerCase().includes(t.title.toLowerCase()))
          ).length;
          const prio = computeTopicPlannerPriority(
            {
              topicId: t.id,
              subjectId: t.subjectId,
              subjectName: t.subjectName,
              unitTitle: unitMap.get(t.unitId) || 'Unit',
              topicTitle: t.title,
              examDate: s?.examDate || null,
              subjectDifficulty: s?.difficulty || 'medium',
              masteryScore: t.mastery.score,
              openMistakesCount: openM,
              importanceScore: t.importanceScore || 5,
              estimatedMinutes: t.estimatedMinutes || 45,
              needsRevision: t.mastery.state === 'needs_revision' || t.status === 'needs_revision',
            },
            snapshot.today
          );
          return { topic: t, ...prio };
        })
        .sort((a, b) => b.score - a.score);

      if (candidates.length === 0 && snapshot.subjectSummaries.length === 0) {
        return res.status(400).json({ error: 'Add at least one subject with topics before generating a smart plan.' });
      }

      const dayNames: Array<'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat'> = [
        'sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat',
      ];

      const previewTasks: Array<{
        subjectId: number | null;
        topicId: number | null;
        title: string;
        taskType: 'study' | 'revision' | 'practice' | 'break';
        scheduledDate: string;
        durationMinutes: number;
        priority: 'high' | 'medium' | 'low';
        priorityScore: number;
        priorityReason: string;
      }> = [];

      let candIdx = 0;
      for (let d = 0; d < parsed.data.daysCount; d++) {
        const dateIso = addDaysIso(snapshot.today, d);
        const dt = new Date(`${dateIso}T00:00:00Z`);
        const dow = dayNames[dt.getUTCDay()];
        const dayAvail = availability.find((a) => a.day === dow)?.availableMinutes ?? 90;
        if (dayAvail < 20) continue;

        let usedMin = 0;
        let safety = 0;
        while (usedMin + sessionLen <= dayAvail && safety < 6 && candidates.length > 0) {
          const item = candidates[candIdx % candidates.length];
          candIdx += 1;
          safety += 1;

          const taskType: 'study' | 'revision' | 'practice' =
            item.topic.mastery.isWeak && parsed.data.includeRevision
              ? 'revision'
              : item.topic.studiedCompleted && parsed.data.includePractice
                ? 'practice'
                : 'study';

          previewTasks.push({
            subjectId: item.topic.subjectId,
            topicId: item.topic.id,
            title: `${taskType === 'revision' ? 'Revise' : taskType === 'practice' ? 'Practice' : 'Study'}: ${item.topic.title}`.slice(0, 180),
            taskType,
            scheduledDate: dateIso,
            durationMinutes: sessionLen,
            priority: item.priority,
            priorityScore: item.score,
            priorityReason: item.reason,
          });
          usedMin += sessionLen;
        }
      }

      const existingFutureIncomplete = snapshot.userTasks.filter(
        (t) => !t.completed && t.scheduledDate >= snapshot.today
      ).length;

      res.json({
        previewTasks,
        existingFutureIncomplete,
      });
    } catch (error) {
      console.error('Smart preview error:', error);
      res.status(500).json({ error: 'Unable to compute smart plan preview.' });
    }
  });

  router.post('/planner/smart-apply', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const schema = z.object({
        replaceFutureIncomplete: z.boolean().default(false),
        tasks: z
          .array(
            z.object({
              subjectId: z.number().int().positive().nullable().optional(),
              topicId: z.number().int().positive().nullable().optional(),
              title: z.string().trim().min(1).max(200),
              taskType: z.enum(['study', 'revision', 'practice', 'break']).default('study'),
              scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              durationMinutes: z.number().int().min(10).max(240),
              priority: z.enum(['high', 'medium', 'low']).default('medium'),
              priorityScore: z.number().int().min(0).max(100).default(50),
              priorityReason: z.string().max(300).default(''),
            })
          )
          .min(1)
          .max(100),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid smart plan tasks.' });

      const today = new Date().toISOString().slice(0, 10);
      const created = await db.transaction(async (tx) => {
        if (parsed.data.replaceFutureIncomplete) {
          // Only delete incomplete tasks >= today; NEVER wipe completed tasks!
          const allIncomplete = await tx
            .select({ id: studyTasks.id, scheduledDate: studyTasks.scheduledDate })
            .from(studyTasks)
            .where(and(eq(studyTasks.userId, user.id), eq(studyTasks.completed, false)));
          const idsToDelete = allIncomplete.filter((t) => t.scheduledDate >= today).map((t) => t.id);
          if (idsToDelete.length > 0) {
            await tx.delete(studyTasks).where(inArray(studyTasks.id, idsToDelete));
          }
        }

        const inserted = [];
        for (const t of parsed.data.tasks) {
          const [row] = await tx
            .insert(studyTasks)
            .values({
              userId: user.id,
              subjectId: t.subjectId ?? null,
              topicId: t.topicId ?? null,
              title: t.title,
              taskType: t.taskType,
              scheduledDate: t.scheduledDate,
              durationMinutes: t.durationMinutes,
              priority: t.priority,
              priorityScore: t.priorityScore,
              priorityReason: t.priorityReason,
            })
            .returning();
          inserted.push(row);
        }
        return inserted;
      });

      res.json({ tasks: created });
    } catch (error) {
      console.error('Smart plan apply error:', error);
      res.status(500).json({ error: 'Unable to save smart plan.' });
    }
  });

  router.post('/planner/replan-missed', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const today = new Date().toISOString().slice(0, 10);
      const userTasks = await db
        .select()
        .from(studyTasks)
        .where(and(eq(studyTasks.userId, user.id), eq(studyTasks.completed, false)));

      const overdue = userTasks.filter((t) => t.scheduledDate < today);
      if (overdue.length === 0) {
        return res.json({ rescheduledCount: 0 });
      }

      await db.transaction(async (tx) => {
        for (let i = 0; i < overdue.length; i++) {
          const targetDate = addDaysIso(today, Math.floor(i / 2));
          await tx
            .update(studyTasks)
            .set({ scheduledDate: targetDate })
            .where(and(eq(studyTasks.id, overdue[i].id), eq(studyTasks.userId, user.id)));
        }
      });

      res.json({ rescheduledCount: overdue.length });
    } catch {
      res.status(500).json({ error: 'Failed to reschedule overdue study tasks.' });
    }
  });

  router.post('/study-sessions/complete', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const schema = z.object({
        subjectId: z.number().int().positive().nullable().optional(),
        topicId: z.number().int().positive().nullable().optional(),
        taskId: z.number().int().positive().nullable().optional(),
        title: z.string().trim().min(1).max(160).default('Focused Study Session'),
        durationMinutes: z.number().int().min(1).max(360),
        markTaskCompleted: z.boolean().default(false),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid session payload.' });

      const [session] = await db
        .insert(focusSessions)
        .values({
          userId: user.id,
          subjectId: parsed.data.subjectId ?? null,
          topicId: parsed.data.topicId ?? null,
          taskId: parsed.data.taskId ?? null,
          title: parsed.data.title,
          durationMinutes: parsed.data.durationMinutes,
        })
        .returning();

      if (parsed.data.markTaskCompleted && parsed.data.taskId) {
        await db
          .update(studyTasks)
          .set({ completed: true, completedAt: new Date() })
          .where(and(eq(studyTasks.id, parsed.data.taskId), eq(studyTasks.userId, user.id)));
      }

      if (parsed.data.topicId) {
        await db
          .update(syllabusTopics)
          .set({ lastStudiedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(syllabusTopics.id, parsed.data.topicId), eq(syllabusTopics.userId, user.id)));
      }

      await logUserActivity({
        userId: user.id,
        subjectId: parsed.data.subjectId ?? null,
        topicId: parsed.data.topicId ?? null,
        eventType: 'study_session_completed',
        title: `Completed ${parsed.data.durationMinutes}m session: ${parsed.data.title}`,
        xpDelta: Math.min(40, Math.max(10, Math.round(parsed.data.durationMinutes / 2))),
      });

      res.json({ session });
    } catch {
      res.status(500).json({ error: 'Unable to log study session.' });
    }
  });

  // ========================
  // 6. PREVIOUS PAPERS INTELLIGENCE & UPLOAD CENTER
  // ========================
  router.get('/previous-papers', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const [papers, paperQs, subs, units, topics] = await Promise.all([
        db.select().from(previousPapers).where(eq(previousPapers.userId, user.id)).orderBy(desc(previousPapers.createdAt)),
        db.select().from(extractedPaperQuestions).where(eq(extractedPaperQuestions.userId, user.id)).orderBy(extractedPaperQuestions.id),
        db.select().from(subjects).where(eq(subjects.userId, user.id)),
        db.select().from(syllabusUnits).where(eq(syllabusUnits.userId, user.id)),
        db.select().from(syllabusTopics).where(eq(syllabusTopics.userId, user.id)),
      ]);

      res.json({
        papers,
        questions: paperQs,
        subjects: subs,
        units,
        topics,
      });
    } catch {
      res.status(500).json({ error: 'Unable to load previous papers.' });
    }
  });

  router.post(
    '/previous-papers/upload',
    requireAuth,
    paperUpload.single('file'),
    async (req: AuthRequest, res) => {
      try {
        const user = req.dbUser!;
        if (!checkAiRateLimit(user.id)) {
          return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
        }

        const subjectId = req.body?.subjectId ? parsePositiveIntId(req.body.subjectId) : null;
        const pastedText = typeof req.body?.pastedText === 'string' ? req.body.pastedText.trim() : '';
        const customTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
        const customYear = typeof req.body?.examYear === 'string' ? req.body.examYear.trim() : '';

        if (!req.file && !pastedText) {
          return sendDocumentError(res, 400, 'Upload a PDF, DOCX, image, TXT file, or paste the question paper text.');
        }

        let subjName: string | undefined;
        let unitRows: Array<{ id: number; title: string }> = [];
        if (subjectId) {
          const [subj] = await db
            .select()
            .from(subjects)
            .where(and(eq(subjects.id, subjectId), eq(subjects.userId, user.id)));
          if (!subj) return res.status(404).json({ error: 'Selected subject not found.' });
          subjName = subj.name;
          unitRows = await db
            .select({ id: syllabusUnits.id, title: syllabusUnits.title })
            .from(syllabusUnits)
            .where(and(eq(syllabusUnits.subjectId, subjectId), eq(syllabusUnits.userId, user.id)));
        }

        let rawText: string | undefined;
        let fileBase64: string | undefined;
        let mimeType: string | undefined;
        let fileName = 'pasted-question-paper.txt';
        let fileType = 'text';

        if (req.file) {
          if (!req.file.buffer || req.file.buffer.length === 0) {
            return sendDocumentError(res, 400, 'The uploaded file is empty (0 bytes).');
          }
          fileName = sanitizeFileName(req.file.originalname, 'question-paper');
          const ext = path.extname(fileName).toLowerCase();
          if (ext === '.docx' || req.file.mimetype.includes('wordprocessingml')) {
            const extracted = await mammoth.extractRawText({ buffer: req.file.buffer });
            rawText = extracted.value;
            fileType = 'docx';
          } else if (ext === '.txt' || req.file.mimetype === 'text/plain') {
            rawText = req.file.buffer.toString('utf-8');
            fileType = 'txt';
          } else if (ext === '.pdf' || req.file.mimetype === 'application/pdf') {
            if (!validateBinaryMagicBytes(req.file.buffer, 'pdf')) {
              return sendDocumentError(res, 400, 'Invalid or corrupted PDF file.');
            }
            fileBase64 = req.file.buffer.toString('base64');
            mimeType = 'application/pdf';
            fileType = 'pdf';
          } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext) || req.file.mimetype.startsWith('image/')) {
            const mime =
              req.file.mimetype.startsWith('image/')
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
              return sendDocumentError(res, 400, 'Invalid or corrupted image file.');
            }
            fileBase64 = req.file.buffer.toString('base64');
            mimeType = mime;
            fileType = 'image';
          } else {
            return sendDocumentError(res, 400, 'Unsupported file type. Upload PDF, DOCX, TXT, PNG, JPG, or WEBP.');
          }
        } else {
          rawText = pastedText;
        }

        const extracted = await runWithUserAiLock(user.id, `paper:upload:${fileName}`, () =>
          extractPreviousPaperQuestions({
            rawText,
            fileBase64,
            mimeType,
            fileName,
            subjectName: subjName,
            unitTitles: unitRows.map((u) => u.title),
          })
        );

        if (extracted.questions.length === 0) {
          throw new SyllabusExtractionValidationError(
            'No examination questions could be extracted from this upload. Try uploading a clearer scan or pasting the question text.'
          );
        }

        const saved = await db.transaction(async (tx) => {
          const [paper] = await tx
            .insert(previousPapers)
            .values({
              userId: user.id,
              subjectId,
              title: customTitle || fileName.replace(/\.[^.]+$/, ''),
              fileName,
              fileType,
              examYear: customYear || extracted.examYear || '',
              examSession: extracted.examSession || '',
              institutionName: extracted.institutionName || '',
              totalMarks: extracted.totalMarks ?? null,
              durationMinutes: extracted.durationMinutes ?? null,
              extractedText: extracted.extractedText || rawText || '',
              patternSummary: extracted.patternSummary || '',
              status: 'pending_review',
            })
            .returning();

          const insertedQuestions = [];
          for (const q of extracted.questions) {
            const matchedUnit = unitRows.find(
              (u) => q.suggestedUnitTitle && u.title.toLowerCase().includes(q.suggestedUnitTitle.toLowerCase())
            );
            const [row] = await tx
              .insert(extractedPaperQuestions)
              .values({
                paperId: paper.id,
                userId: user.id,
                subjectId,
                unitId: matchedUnit?.id ?? null,
                sectionName: q.sectionName,
                questionNumber: q.questionNumber,
                questionText: q.questionText,
                subQuestions: q.subQuestions || [],
                marks: q.marks,
                questionType: q.questionType,
                difficulty: q.difficulty,
                originLabel: q.originLabel,
                confidenceNote: q.confidenceNote || '',
                isVerified: false,
              })
              .returning();
            insertedQuestions.push(row);
          }

          let detectedPattern = null;
          if (extracted.detectedSections && extracted.detectedSections.length > 0) {
            const sectionsBlueprint = extracted.detectedSections.map((s, idx) => ({
              id: `sec-${idx + 1}`,
              name: s.name,
              questionType: (['mcq', 'true_false', 'short_answer', 'long_answer', 'numerical', 'programming', 'fill_blank'].includes(s.questionType)
                ? s.questionType
                : 'short_answer') as 'mcq' | 'true_false' | 'short_answer' | 'long_answer' | 'numerical' | 'programming' | 'fill_blank',
              difficulty: 'medium' as const,
              totalQuestions: Math.max(1, s.totalQuestions),
              attemptRequired: Math.min(Math.max(1, s.attemptRequired), Math.max(1, s.totalQuestions)),
              marksPerQuestion: Math.max(1, s.marksPerQuestion),
              instructions: s.instructions || '',
            }));
            const check = validateExamPatternSections(sectionsBlueprint);
            if (check.valid) {
              const [pat] = await tx
                .insert(examPatterns)
                .values({
                  userId: user.id,
                  subjectId,
                  name: `${paper.title} Pattern`,
                  totalMarks: extracted.totalMarks || check.totalMarks,
                  durationMinutes: extracted.durationMinutes || 90,
                  negativeMarkingPct: 0,
                  sectionsJson: sectionsBlueprint,
                  isAutoDetected: true,
                  sourceNote: `Auto-detected from ${paper.fileName}`,
                })
                .returning();
              detectedPattern = pat;
            }
          }

          return { paper, questions: insertedQuestions, detectedPattern };
        });

        await logUserActivity({
          userId: user.id,
          subjectId,
          eventType: 'paper_uploaded',
          title: `Uploaded previous paper "${saved.paper.title}"`,
          detail: `${saved.questions.length} questions extracted for review`,
          xpDelta: 20,
        });

        res.json(saved);
      } catch (error) {
        console.error('Previous paper upload failed:', error);
        const status = getAiErrorHttpStatus(error);
        res.status(status).json({
          error: error instanceof Error ? error.message : 'Unable to parse previous question paper.',
        });
      }
    }
  );

  router.patch('/previous-papers/questions/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid extracted question ID.' });
      const schema = z.object({
        questionText: z.string().trim().min(1).optional(),
        sectionName: z.string().trim().min(1).optional(),
        marks: z.number().int().min(1).max(50).optional(),
        questionType: z.string().optional(),
        difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
        unitId: z.number().int().positive().nullable().optional(),
        topicId: z.number().int().positive().nullable().optional(),
        isVerified: z.boolean().optional(),
        originLabel: z.enum(['extracted', 'ai_inferred', 'verified']).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid question edits.' });

      const updates: Record<string, unknown> = { ...parsed.data };
      if (parsed.data.isVerified) {
        updates.originLabel = 'verified';
      }

      const [updated] = await db
        .update(extractedPaperQuestions)
        .set(updates)
        .where(and(eq(extractedPaperQuestions.id, id), eq(extractedPaperQuestions.userId, req.dbUser!.id)))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Extracted question not found.' });
      res.json({ question: updated });
    } catch {
      res.status(500).json({ error: 'Unable to update extracted question.' });
    }
  });

  router.post('/previous-papers/:id/verify-all', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid paper ID.' });
      const userId = req.dbUser!.id;

      await db.transaction(async (tx) => {
        await tx
          .update(extractedPaperQuestions)
          .set({ isVerified: true, originLabel: 'verified' })
          .where(and(eq(extractedPaperQuestions.paperId, id), eq(extractedPaperQuestions.userId, userId)));
        await tx
          .update(previousPapers)
          .set({ status: 'verified' })
          .where(and(eq(previousPapers.id, id), eq(previousPapers.userId, userId)));
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to verify paper questions.' });
    }
  });

  router.delete('/previous-papers/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid paper ID.' });
      const deleted = await db
        .delete(previousPapers)
        .where(and(eq(previousPapers.id, id), eq(previousPapers.userId, req.dbUser!.id)))
        .returning({ id: previousPapers.id });
      if (deleted.length === 0) return res.status(404).json({ error: 'Paper not found.' });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to delete paper.' });
    }
  });

  router.get('/previous-papers/intelligence', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const subjectId = req.query.subjectId ? parsePositiveIntId(req.query.subjectId) : null;

      const [papers, qs, units, topics] = await Promise.all([
        db.select().from(previousPapers).where(eq(previousPapers.userId, user.id)),
        db.select().from(extractedPaperQuestions).where(eq(extractedPaperQuestions.userId, user.id)),
        db.select().from(syllabusUnits).where(eq(syllabusUnits.userId, user.id)),
        db.select().from(syllabusTopics).where(eq(syllabusTopics.userId, user.id)),
      ]);

      const scopedPapers = subjectId ? papers.filter((p) => p.subjectId === subjectId) : papers;
      const scopedQs = subjectId ? qs.filter((q) => q.subjectId === subjectId) : qs;
      const unitMap = new Map(units.map((u) => [u.id, u.title]));
      const topicMap = new Map(topics.map((t) => [t.id, t.title]));

      const unitDist = new Map<string, { label: string; count: number; totalMarks: number }>();
      const typeDist = new Map<string, number>();
      const difficultyDist = new Map<string, number>();

      for (const q of scopedQs) {
        const uLabel = (q.unitId && unitMap.get(q.unitId)) || 'Unmapped Unit';
        const uPrev = unitDist.get(uLabel) || { label: uLabel, count: 0, totalMarks: 0 };
        uPrev.count += 1;
        uPrev.totalMarks += q.marks;
        unitDist.set(uLabel, uPrev);

        typeDist.set(q.questionType, (typeDist.get(q.questionType) || 0) + 1);
        difficultyDist.set(q.difficulty, (difficultyDist.get(q.difficulty) || 0) + 1);
      }

      // Simple token overlap repeated-question detection across different papers
      const clusters: Array<{
        representativeText: string;
        count: number;
        years: string[];
        marksList: number[];
      }> = [];
      const paperYearMap = new Map(papers.map((p) => [p.id, p.examYear || p.title]));

      const stop = new Set(['what', 'which', 'explain', 'define', 'write', 'short', 'note', 'with', 'from', 'that', 'this', 'your', 'about', 'discuss', 'compare', 'differentiate', 'between']);
      const tokenize = (text: string) =>
        new Set(
          text
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 4 && !stop.has(w))
        );

      const usedIds = new Set<number>();
      for (let i = 0; i < scopedQs.length; i++) {
        if (usedIds.has(scopedQs[i].id)) continue;
        const tA = tokenize(scopedQs[i].questionText);
        if (tA.size < 2) continue;
        const matches = [scopedQs[i]];
        for (let j = i + 1; j < scopedQs.length; j++) {
          if (usedIds.has(scopedQs[j].id) || scopedQs[j].paperId === scopedQs[i].paperId) continue;
          const tB = tokenize(scopedQs[j].questionText);
          let overlap = 0;
          for (const w of tA) if (tB.has(w)) overlap += 1;
          const jaccard = overlap / Math.max(1, new Set([...tA, ...tB]).size);
          if (jaccard >= 0.42 || overlap >= 4) {
            matches.push(scopedQs[j]);
            usedIds.add(scopedQs[j].id);
          }
        }
        if (matches.length >= 2) {
          usedIds.add(scopedQs[i].id);
          clusters.push({
            representativeText: scopedQs[i].questionText,
            count: matches.length,
            years: matches.map((m) => paperYearMap.get(m.paperId) || 'Paper'),
            marksList: matches.map((m) => m.marks),
          });
        }
      }

      const topicFreqMap = new Map<string, number>();
      for (const q of scopedQs) {
        if (!q.topicId) continue;
        const label = topicMap.get(q.topicId) || 'Topic';
        topicFreqMap.set(label, (topicFreqMap.get(label) || 0) + 1);
      }

      res.json({
        paperCount: scopedPapers.length,
        questionCount: scopedQs.length,
        disclaimer:
          scopedPapers.length < 3
            ? `Analyzed ${scopedPapers.length} uploaded paper${scopedPapers.length === 1 ? '' : 's'}. Upload 3+ papers for stronger trend reliability; frequency insights reflect only uploaded documents.`
            : `Based on ${scopedPapers.length} uploaded papers (${scopedQs.length} extracted questions).`,
        unitDistribution: Array.from(unitDist.values()).sort((a, b) => b.totalMarks - a.totalMarks),
        typeDistribution: Array.from(typeDist.entries()).map(([type, count]) => ({ type, count })),
        difficultyDistribution: Array.from(difficultyDist.entries()).map(([difficulty, count]) => ({ difficulty, count })),
        topRepeatedQuestions: clusters.sort((a, b) => b.count - a.count).slice(0, 8),
        topicFrequencies: Array.from(topicFreqMap.entries())
          .map(([topic, count]) => ({ topic, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 10),
      });
    } catch {
      res.status(500).json({ error: 'Unable to analyze previous paper trends.' });
    }
  });

  // ========================
  // 7. CUSTOM EXAM PATTERN BUILDER
  // ========================
  router.get('/exam-patterns', requireAuth, async (req: AuthRequest, res) => {
    try {
      const patterns = await db
        .select()
        .from(examPatterns)
        .where(eq(examPatterns.userId, req.dbUser!.id))
        .orderBy(desc(examPatterns.createdAt));
      res.json({ patterns });
    } catch {
      res.status(500).json({ error: 'Failed to load exam patterns.' });
    }
  });

  router.post('/exam-patterns', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const sectionSchema = z.object({
        id: z.string().min(1),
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
        subjectId: z.number().int().positive().nullable().optional(),
        name: z.string().trim().min(1).max(120),
        durationMinutes: z.number().int().min(5).max(300).default(90),
        negativeMarkingPct: z.number().int().min(0).max(100).default(0),
        sectionsJson: z.array(sectionSchema).min(1),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid exam pattern structure.' });

      const validation = validateExamPatternSections(parsed.data.sectionsJson);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.error });
      }

      const [pattern] = await db
        .insert(examPatterns)
        .values({
          userId: user.id,
          subjectId: parsed.data.subjectId ?? null,
          name: parsed.data.name,
          totalMarks: validation.totalMarks,
          durationMinutes: parsed.data.durationMinutes,
          negativeMarkingPct: parsed.data.negativeMarkingPct,
          sectionsJson: parsed.data.sectionsJson,
          isAutoDetected: false,
          sourceNote: 'Custom Exam Pattern',
        })
        .returning();

      res.json({ pattern });
    } catch {
      res.status(500).json({ error: 'Failed to save exam pattern.' });
    }
  });

  router.delete('/exam-patterns/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid pattern ID.' });
      const deleted = await db
        .delete(examPatterns)
        .where(and(eq(examPatterns.id, id), eq(examPatterns.userId, req.dbUser!.id)))
        .returning({ id: examPatterns.id });
      if (deleted.length === 0) return res.status(404).json({ error: 'Pattern not found.' });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete exam pattern.' });
    }
  });

  // ========================
  // 8. QUESTION REPORTING & TUTOR-TO-ARTIFACT CONVERSIONS
  // ========================
  router.post('/questions/:id/report', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid question ID.' });
      const schema = z.object({
        reason: z.string().trim().min(1).max(500),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Provide a brief reason for reporting this question.' });

      const [updated] = await db
        .update(questions)
        .set({ isReported: true, reportReason: parsed.data.reason })
        .where(and(eq(questions.id, id), eq(questions.userId, req.dbUser!.id)))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Question not found.' });
      res.json({ question: updated });
    } catch {
      res.status(500).json({ error: 'Unable to report question.' });
    }
  });

  router.post('/tutor/convert', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const schema = z.object({
        messageId: z.number().int().positive(),
        target: z.enum(['notebook', 'flashcards', 'practice']),
        subjectId: z.number().int().positive().nullable().optional(),
        title: z.string().trim().max(160).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid conversion request.' });

      const [msg] = await db
        .select()
        .from(aiMessages)
        .where(and(eq(aiMessages.id, parsed.data.messageId), eq(aiMessages.userId, user.id)));
      if (!msg) return res.status(404).json({ error: 'Tutor message not found.' });

      const [conv] = await db
        .select()
        .from(aiConversations)
        .where(and(eq(aiConversations.id, msg.conversationId), eq(aiConversations.userId, user.id)));

      const resolvedSubjectId = parsed.data.subjectId ?? conv?.subjectId ?? null;

      if (parsed.data.target === 'notebook') {
        const [entry] = await db
          .insert(notebookEntries)
          .values({
            userId: user.id,
            subjectId: resolvedSubjectId,
            title: parsed.data.title || conv?.title || 'Saved AI Tutor Insight',
            content: msg.content,
            entryType: 'summary',
            tags: ['ai-tutor'],
            isBookmarked: true,
          })
          .returning();
        return res.json({ target: 'notebook', entry });
      }

      if (!resolvedSubjectId) {
        return res.status(400).json({
          error: 'Link a subject to save flashcards or practice questions from this message.',
        });
      }

      const [subj] = await db
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, resolvedSubjectId), eq(subjects.userId, user.id)));
      if (!subj) return res.status(404).json({ error: 'Selected subject not found.' });

      if (!checkAiRateLimit(user.id)) {
        return res.status(429).json({ error: 'AI rate limit reached. Please wait a moment.' });
      }

      if (parsed.data.target === 'flashcards') {
        const cards = await runWithUserAiLock(user.id, `tutor:convert:fc:${msg.id}`, () =>
          generateFlashcards({
            subjectName: subj.name,
            topics: [conv?.title || subj.name],
            notesSnippet: msg.content,
            count: 4,
          })
        );
        const today = new Date().toISOString().slice(0, 10);
        const created = [];
        for (const c of cards) {
          const [row] = await db
            .insert(flashcards)
            .values({
              userId: user.id,
              subjectId: subj.id,
              front: c.front,
              back: c.back,
              hint: c.hint || '',
              cardType: c.cardType || 'concept',
              nextReviewDate: today,
            })
            .returning();
          created.push(row);
        }
        return res.json({ target: 'flashcards', flashcards: created });
      }

      // practice
      const qList = await runWithUserAiLock(user.id, `tutor:convert:q:${msg.id}`, () =>
        generatePracticeQuestions({
          subjectName: subj.name,
          topicTitles: [conv?.title || subj.name, msg.content.slice(0, 400)],
          questionType: 'mcq',
          difficulty: 'medium',
          count: 3,
          marks: 2,
        })
      );
      const created = [];
      for (const q of qList) {
        const [row] = await db
          .insert(questions)
          .values({
            userId: user.id,
            subjectId: subj.id,
            questionType: q.questionType,
            difficulty: q.difficulty,
            marks: q.marks,
            questionText: q.questionText,
            options: q.options || [],
            correctAnswer: q.correctAnswer,
            explanation: q.explanation,
            sourceType: 'ai_practice',
            sourceLabel: 'From AI Tutor Chat',
          })
          .returning();
        created.push(row);
      }
      return res.json({ target: 'practice', questions: created });
    } catch (error) {
      const status = getAiErrorHttpStatus(error);
      res.status(status).json({
        error: error instanceof Error ? error.message : 'Unable to convert message.',
      });
    }
  });

  return router;
}
