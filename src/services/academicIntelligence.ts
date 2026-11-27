import type { ExamSectionBlueprint, WeeklyAvailabilityDay } from '../db/schema.ts';

export type TopicMasteryState =
  | 'not_started'
  | 'in_progress'
  | 'studied'
  | 'practiced'
  | 'needs_revision'
  | 'developing_mastery'
  | 'mastered';

export interface TopicMasteryInput {
  topicId: number;
  title: string;
  status: string;
  studiedCompleted: boolean;
  confidenceScore: number;
  hasStudyNotes: boolean;
  practiceAttempts: number;
  practiceCorrect: number;
  examAttempts: number;
  examScorePct: number | null;
  flashcardCount: number;
  flashcardMasteredCount: number;
  openMistakesCount: number;
  resolvedMistakesCount: number;
  revisionDueDate: string | null;
  todayIso: string;
}

export interface TopicMasteryResult {
  score: number;
  state: TopicMasteryState;
  stateLabel: string;
  hasSufficientData: boolean;
  evidenceSummary: string;
  isWeak: boolean;
  weakReason: string | null;
}

export function computeTopicMastery(input: TopicMasteryInput): TopicMasteryResult {
  const totalQuizAndPracticeAttempts = input.practiceAttempts + input.examAttempts;
  const hasObjectivePerformance =
    totalQuizAndPracticeAttempts > 0 || input.flashcardCount > 0 || input.resolvedMistakesCount > 0;

  // Base study progress (manual check alone NEVER hits 100% mastery; max 30 pts)
  let studyComponent = 0;
  if (input.studiedCompleted || input.status === 'completed') {
    studyComponent = 22;
  } else if (input.status === 'in_progress') {
    studyComponent = 12;
  }
  if (input.hasStudyNotes) studyComponent += 5;
  if (input.confidenceScore >= 4) studyComponent += 3;

  // Performance component (0 to 50 pts) based on verified quiz, exam & practice accuracy
  let perfScore = 0;
  let perfWeightUsed = 0;
  if (input.practiceAttempts > 0) {
    const practicePct = (input.practiceCorrect / Math.max(1, input.practiceAttempts)) * 100;
    perfScore += practicePct * 0.45;
    perfWeightUsed += 0.45;
  }
  if (input.examAttempts > 0 && input.examScorePct !== null) {
    perfScore += input.examScorePct * 0.55;
    perfWeightUsed += 0.55;
  }
  const normalizedPerfPct = perfWeightUsed > 0 ? perfScore / perfWeightUsed : 0;
  const perfComponent = perfWeightUsed > 0 ? Math.round((normalizedPerfPct / 100) * 50) : 0;

  // Retention component (0 to 20 pts) via flashcards & resolved mistakes
  let retentionComponent = 0;
  if (input.flashcardCount > 0) {
    retentionComponent += Math.round(
      (input.flashcardMasteredCount / Math.max(1, input.flashcardCount)) * 14
    );
  }
  if (input.resolvedMistakesCount > 0) {
    retentionComponent += Math.min(6, input.resolvedMistakesCount * 2);
  }

  // Penalty for unresolved mistakes or explicit needs_revision or overdue revision
  const isOverdueRevision =
    Boolean(input.revisionDueDate) && (input.revisionDueDate as string) < input.todayIso;
  const mistakePenalty = Math.min(28, input.openMistakesCount * 9);
  const revisionPenalty = input.status === 'needs_revision' ? 12 : isOverdueRevision ? 6 : 0;

  let rawScore = Math.max(
    0,
    Math.min(100, studyComponent + perfComponent + retentionComponent - mistakePenalty - revisionPenalty)
  );

  // Enforce strict invariant: manual completion without verified practice/exam/flashcard evidence cannot reach Mastered (>=80)
  if (!hasObjectivePerformance && rawScore > 30) {
    rawScore = 30;
  }

  let state: TopicMasteryState = 'not_started';
  let stateLabel = 'Not Started';

  if (input.status === 'needs_revision' || input.openMistakesCount >= 2 || isOverdueRevision) {
    state = 'needs_revision';
    stateLabel = 'Needs Revision';
  } else if (rawScore >= 80 && hasObjectivePerformance && input.openMistakesCount === 0) {
    state = 'mastered';
    stateLabel = 'Mastered';
  } else if (rawScore >= 58 && hasObjectivePerformance) {
    state = 'developing_mastery';
    stateLabel = 'Developing Mastery';
  } else if (totalQuizAndPracticeAttempts > 0) {
    state = 'practiced';
    stateLabel = 'Practiced';
  } else if (input.studiedCompleted || input.status === 'completed') {
    state = 'studied';
    stateLabel = 'Studied (Quiz Pending)';
  } else if (input.status === 'in_progress' || input.hasStudyNotes) {
    state = 'in_progress';
    stateLabel = 'In Progress';
  }

  const evidenceParts: string[] = [];
  if (input.studiedCompleted || input.status === 'completed') evidenceParts.push('Marked studied');
  if (input.practiceAttempts > 0) {
    evidenceParts.push(`${input.practiceCorrect}/${input.practiceAttempts} practice correct`);
  }
  if (input.examAttempts > 0 && input.examScorePct !== null) {
    evidenceParts.push(`${input.examScorePct}% exam accuracy`);
  }
  if (input.flashcardCount > 0) {
    evidenceParts.push(`${input.flashcardMasteredCount}/${input.flashcardCount} cards mastered`);
  }
  if (input.openMistakesCount > 0) {
    evidenceParts.push(`${input.openMistakesCount} open mistake${input.openMistakesCount === 1 ? '' : 's'}`);
  }

  const isWeak =
    input.status === 'needs_revision' ||
    input.openMistakesCount > 0 ||
    (input.examScorePct !== null && input.examScorePct < 60) ||
    (input.practiceAttempts >= 2 && input.practiceCorrect / input.practiceAttempts < 0.6) ||
    isOverdueRevision;

  let weakReason: string | null = null;
  if (input.openMistakesCount > 0) {
    weakReason = `${input.openMistakesCount} unresolved mistake${input.openMistakesCount === 1 ? '' : 's'}`;
  } else if (input.examScorePct !== null && input.examScorePct < 60) {
    weakReason = `${input.examScorePct}% mock/quiz score`;
  } else if (input.practiceAttempts >= 2 && input.practiceCorrect / input.practiceAttempts < 0.6) {
    weakReason = `${Math.round((input.practiceCorrect / input.practiceAttempts) * 100)}% practice accuracy`;
  } else if (isOverdueRevision) {
    weakReason = 'Scheduled revision overdue';
  } else if (input.status === 'needs_revision') {
    weakReason = 'Flagged for revision';
  }

  return {
    score: rawScore,
    state,
    stateLabel,
    hasSufficientData: hasObjectivePerformance,
    evidenceSummary:
      evidenceParts.length > 0 ? evidenceParts.join(' · ') : 'Not enough assessment data yet',
    isWeak,
    weakReason,
  };
}

export interface ReadinessBreakdownResult {
  overallScore: number;
  hasSufficientData: boolean;
  disclaimer: string;
  factors: Array<{
    key: string;
    label: string;
    score: number;
    weightPct: number;
    detail: string;
  }>;
}

export function computeExamReadinessBreakdown(params: {
  totalTopics: number;
  studiedTopics: number;
  avgTopicMastery: number | null;
  avgExamPct: number | null;
  submittedExamCount: number;
  dueFlashcardsCount: number;
  totalFlashcardsCount: number;
  openMistakesCount: number;
  resolvedMistakesCount: number;
  streakDays: number;
}): ReadinessBreakdownResult {
  const coverageScore =
    params.totalTopics > 0 ? Math.round((params.studiedTopics / params.totalTopics) * 100) : 0;
  const masteryScore = params.avgTopicMastery ?? 0;
  const examScore = params.avgExamPct ?? 0;

  const totalMistakes = params.openMistakesCount + params.resolvedMistakesCount;
  const mistakeResolutionScore =
    totalMistakes > 0
      ? Math.round((params.resolvedMistakesCount / totalMistakes) * 100)
      : params.submittedExamCount > 0
        ? 100
        : 0;

  const revisionScore =
    params.totalFlashcardsCount > 0
      ? Math.round(
          ((params.totalFlashcardsCount - Math.min(params.totalFlashcardsCount, params.dueFlashcardsCount)) /
            params.totalFlashcardsCount) *
            100
        )
      : 0;

  const consistencyScore = Math.min(100, params.streakDays * 15);

  const hasSufficientData =
    params.totalTopics > 0 &&
    (params.studiedTopics > 0 || params.submittedExamCount > 0 || params.totalFlashcardsCount > 0);

  // Transparent weighted model: Coverage 25%, Mastery 25%, Mock Accuracy 25%, Mistake Resolution 10%, Revision 10%, Consistency 5%
  const weighted =
    coverageScore * 0.25 +
    masteryScore * 0.25 +
    (params.avgExamPct !== null ? examScore : masteryScore) * 0.25 +
    mistakeResolutionScore * 0.1 +
    (params.totalFlashcardsCount > 0 ? revisionScore : coverageScore) * 0.1 +
    consistencyScore * 0.05;

  const overallScore = params.totalTopics > 0 ? Math.max(0, Math.min(100, Math.round(weighted))) : 0;

  return {
    overallScore,
    hasSufficientData,
    disclaimer:
      'Readiness is an estimated preparation signal derived from your syllabus coverage, verified quiz/mock accuracy, flashcard retention, and mistake resolution — not a guaranteed exam grade.',
    factors: [
      {
        key: 'coverage',
        label: 'Syllabus Coverage',
        score: coverageScore,
        weightPct: 25,
        detail: `${params.studiedTopics}/${params.totalTopics} topics studied`,
      },
      {
        key: 'mastery',
        label: 'Topic Mastery',
        score: masteryScore,
        weightPct: 25,
        detail:
          params.avgTopicMastery !== null
            ? `Average verified topic mastery ${masteryScore}%`
            : 'Complete quick quizzes or practice to build mastery evidence',
      },
      {
        key: 'exams',
        label: 'Mock Exam Accuracy',
        score: examScore,
        weightPct: 25,
        detail:
          params.avgExamPct !== null
            ? `${params.submittedExamCount} submitted exam${params.submittedExamCount === 1 ? '' : 's'} averaging ${examScore}%`
            : 'No mock exams evaluated yet',
      },
      {
        key: 'mistakes',
        label: 'Mistake Resolution',
        score: mistakeResolutionScore,
        weightPct: 10,
        detail:
          totalMistakes > 0
            ? `${params.resolvedMistakesCount}/${totalMistakes} logged mistakes resolved`
            : 'No unresolved errors recorded',
      },
      {
        key: 'revision',
        label: 'Spaced Recall Currency',
        score: revisionScore,
        weightPct: 10,
        detail:
          params.totalFlashcardsCount > 0
            ? `${params.dueFlashcardsCount} due out of ${params.totalFlashcardsCount} flashcards`
            : 'Create or generate flashcards to track recall',
      },
      {
        key: 'consistency',
        label: 'Study Consistency',
        score: consistencyScore,
        weightPct: 5,
        detail: `${params.streakDays}-day active streak`,
      },
    ],
  };
}

export function addDaysIsoDate(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Adaptive Spaced Repetition following 1d -> 3d -> 7d -> 14d -> 30d progression
 * modulated by rating ('again' | 'hard' | 'good' | 'easy' | 'mastered') and easeFactor.
 */
export function computeAdaptiveSrsUpdate(params: {
  rating: 'again' | 'hard' | 'good' | 'easy' | 'mastered';
  currentIntervalDays: number;
  currentEaseFactor: number; // stored as integer x100, default 250 (= 2.50)
  reviewCount: number;
  todayIso: string;
}): {
  nextIntervalDays: number;
  nextEaseFactor: number;
  nextMasteryLevel: 'new' | 'learning' | 'mastered';
  nextReviewDate: string;
} {
  const ladder = [1, 3, 7, 14, 30];
  let nextInterval = Math.max(1, params.currentIntervalDays || 1);
  let nextEase = Math.max(130, Math.min(320, params.currentEaseFactor || 250));
  let masteryLevel: 'new' | 'learning' | 'mastered' = 'learning';

  if (params.rating === 'again') {
    nextInterval = 1;
    nextEase = Math.max(130, nextEase - 25);
    masteryLevel = 'learning';
    return {
      nextIntervalDays: nextInterval,
      nextEaseFactor: nextEase,
      nextMasteryLevel: masteryLevel,
      nextReviewDate: params.todayIso, // due immediately again today
    };
  }

  if (params.rating === 'hard') {
    nextEase = Math.max(130, nextEase - 10);
    nextInterval = Math.max(1, Math.round(nextInterval * 1.3));
    masteryLevel = 'learning';
  } else if (params.rating === 'good') {
    const nextStep = ladder.find((d) => d > nextInterval);
    nextInterval = nextStep ?? Math.min(60, Math.round(nextInterval * (nextEase / 100)));
    masteryLevel = nextInterval >= 7 && params.reviewCount >= 2 ? 'mastered' : 'learning';
  } else {
    // 'easy' or 'mastered'
    nextEase = Math.min(320, nextEase + 15);
    const nextStep = ladder.find((d) => d > nextInterval * 1.5);
    nextInterval = Math.max(7, nextStep ?? Math.min(60, Math.round(nextInterval * 2.1)));
    masteryLevel = 'mastered';
  }

  return {
    nextIntervalDays: nextInterval,
    nextEaseFactor: nextEase,
    nextMasteryLevel: masteryLevel,
    nextReviewDate: addDaysIsoDate(params.todayIso, nextInterval),
  };
}

export interface PlannerTopicCandidate {
  topicId: number;
  subjectId: number;
  subjectName: string;
  unitTitle: string;
  topicTitle: string;
  examDate: string | null;
  subjectDifficulty: string;
  masteryScore: number;
  openMistakesCount: number;
  importanceScore: number;
  estimatedMinutes: number;
  needsRevision: boolean;
}

export function computeTopicPlannerPriority(
  candidate: PlannerTopicCandidate,
  todayIso: string
): { score: number; priority: 'high' | 'medium' | 'low'; reason: string } {
  let score = 20;
  const reasons: string[] = [];

  if (candidate.examDate) {
    const diffDays = Math.round(
      (new Date(`${candidate.examDate}T00:00:00Z`).getTime() -
        new Date(`${todayIso}T00:00:00Z`).getTime()) /
        86_400_000
    );
    if (diffDays >= 0 && diffDays <= 3) {
      score += 40;
      reasons.push(`Exam in ${diffDays === 0 ? 'today' : `${diffDays}d`}`);
    } else if (diffDays > 3 && diffDays <= 7) {
      score += 30;
      reasons.push(`Exam in ${diffDays}d`);
    } else if (diffDays > 7 && diffDays <= 14) {
      score += 18;
      reasons.push(`Exam in ${diffDays}d`);
    } else if (diffDays > 14 && diffDays <= 30) {
      score += 10;
    }
  }

  if (candidate.openMistakesCount > 0) {
    score += Math.min(24, candidate.openMistakesCount * 8);
    reasons.push(`${candidate.openMistakesCount} open mistake${candidate.openMistakesCount === 1 ? '' : 's'}`);
  }

  if (candidate.needsRevision) {
    score += 16;
    reasons.push('Needs revision');
  }

  if (candidate.masteryScore < 40) {
    score += 16;
    reasons.push('Low mastery');
  } else if (candidate.masteryScore < 65) {
    score += 8;
  }

  if (candidate.subjectDifficulty === 'hard') score += 8;
  if (candidate.importanceScore >= 7) score += 6;

  const clamped = Math.max(0, Math.min(100, score));
  const priority: 'high' | 'medium' | 'low' =
    clamped >= 62 ? 'high' : clamped >= 38 ? 'medium' : 'low';

  return {
    score: clamped,
    priority,
    reason: reasons.length > 0 ? reasons.join(' · ') : `${candidate.subjectName} syllabus progression`,
  };
}

export function getDefaultWeeklyAvailability(): WeeklyAvailabilityDay[] {
  return [
    { day: 'mon', availableMinutes: 120, preferredSlot: 'evening' },
    { day: 'tue', availableMinutes: 120, preferredSlot: 'evening' },
    { day: 'wed', availableMinutes: 120, preferredSlot: 'evening' },
    { day: 'thu', availableMinutes: 120, preferredSlot: 'evening' },
    { day: 'fri', availableMinutes: 120, preferredSlot: 'evening' },
    { day: 'sat', availableMinutes: 180, preferredSlot: 'morning' },
    { day: 'sun', availableMinutes: 150, preferredSlot: 'morning' },
  ];
}

export function validateExamPatternSections(
  sections: ExamSectionBlueprint[]
): { valid: boolean; totalMarks: number; totalQuestions: number; error?: string } {
  if (!Array.isArray(sections) || sections.length === 0) {
    return {
      valid: false,
      totalMarks: 0,
      totalQuestions: 0,
      error: 'Add at least one section to your exam pattern.',
    };
  }
  let totalMarks = 0;
  let totalQuestions = 0;
  for (const s of sections) {
    if (!s.name.trim()) {
      return { valid: false, totalMarks: 0, totalQuestions: 0, error: 'Every section needs a name.' };
    }
    if (s.totalQuestions < 1 || s.totalQuestions > 50) {
      return {
        valid: false,
        totalMarks: 0,
        totalQuestions: 0,
        error: `Section "${s.name}" must contain between 1 and 50 questions.`,
      };
    }
    if (s.attemptRequired < 1 || s.attemptRequired > s.totalQuestions) {
      return {
        valid: false,
        totalMarks: 0,
        totalQuestions: 0,
        error: `Section "${s.name}": questions to attempt (${s.attemptRequired}) cannot exceed total questions (${s.totalQuestions}).`,
      };
    }
    if (s.marksPerQuestion < 1 || s.marksPerQuestion > 50) {
      return {
        valid: false,
        totalMarks: 0,
        totalQuestions: 0,
        error: `Section "${s.name}": marks per question must be between 1 and 50.`,
      };
    }
    totalMarks += s.attemptRequired * s.marksPerQuestion;
    totalQuestions += s.totalQuestions;
  }
  if (totalQuestions > 60) {
    return {
      valid: false,
      totalMarks,
      totalQuestions,
      error: 'Total generated questions across sections cannot exceed 60 per mock exam.',
    };
  }
  return { valid: true, totalMarks, totalQuestions };
}

export function buildDeterministicNextStudyRecommendation(params: {
  studentName: string;
  subjects: Array<{
    id: number;
    name: string;
    examDate: string | null;
    daysLeft: number | null;
    readinessPct: number;
  }>;
  weakestTopic: { id: number; subjectId: number; subjectName: string; title: string; reason: string | null } | null;
  nextUnstartedTopic: { id: number; subjectId: number; subjectName: string; title: string } | null;
  dueFlashcardsCount: number;
  openMistakesCount: number;
}): {
  content: string;
  recommendedTopicId: number | null;
  recommendedSubjectId: number | null;
  recommendedPath: string;
} {
  const firstName = params.studentName.split(' ')[0] || 'there';

  if (params.subjects.length === 0) {
    return {
      content: `Hi ${firstName}, your academic workspace is ready. Start by uploading one of your course syllabi so we can map out your units, build your learning roadmap, and generate targeted practice.`,
      recommendedTopicId: null,
      recommendedSubjectId: null,
      recommendedPath: '/syllabus-upload',
    };
  }

  const urgentSubject = params.subjects
    .filter((s) => s.daysLeft !== null && s.daysLeft >= 0 && s.daysLeft <= 10)
    .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999))[0];

  if (urgentSubject && params.weakestTopic && params.weakestTopic.subjectId === urgentSubject.id) {
    return {
      content: `With your ${urgentSubject.name} exam ${
        urgentSubject.daysLeft === 0 ? 'today' : `in ${urgentSubject.daysLeft} day${urgentSubject.daysLeft === 1 ? '' : 's'}`
      }, your highest-impact move right now is revisiting "${params.weakestTopic.title}" (${params.weakestTopic.reason || 'flagged for review'}). Do a quick 15-minute concept check and try 3 exam-style questions before moving on.`,
      recommendedTopicId: params.weakestTopic.id,
      recommendedSubjectId: urgentSubject.id,
      recommendedPath: `/roadmap?subjectId=${urgentSubject.id}&topicId=${params.weakestTopic.id}`,
    };
  }

  if (params.openMistakesCount >= 3) {
    return {
      content: `You currently have ${params.openMistakesCount} unresolved items in your Mistake Bank. Resolving repeated errors before adding new material usually raises mock exam scores fastest — spend 20 minutes reviewing why those answers went wrong and mark the ones you now understand.`,
      recommendedTopicId: null,
      recommendedSubjectId: null,
      recommendedPath: '/mistakes',
    };
  }

  if (params.weakestTopic) {
    return {
      content: `Looking at your recent study data, "${params.weakestTopic.title}" in ${params.weakestTopic.subjectName} needs attention next (${params.weakestTopic.reason || 'needs reinforcement'}). Open its Topic Workspace to review the key breakdown and take a short 5-question check.`,
      recommendedTopicId: params.weakestTopic.id,
      recommendedSubjectId: params.weakestTopic.subjectId,
      recommendedPath: `/roadmap?subjectId=${params.weakestTopic.subjectId}&topicId=${params.weakestTopic.id}`,
    };
  }

  if (params.dueFlashcardsCount >= 5) {
    return {
      content: `You have ${params.dueFlashcardsCount} spaced-recall flashcards due today. Clearing this quick recall queue now keeps earlier units fresh without re-reading full notes.`,
      recommendedTopicId: null,
      recommendedSubjectId: null,
      recommendedPath: '/flashcards',
    };
  }

  if (params.nextUnstartedTopic) {
    return {
      content: `You are in good shape on reviewed material. Keep momentum going by starting "${params.nextUnstartedTopic.title}" in ${params.nextUnstartedTopic.subjectName} inside your Learning Roadmap.`,
      recommendedTopicId: params.nextUnstartedTopic.id,
      recommendedSubjectId: params.nextUnstartedTopic.subjectId,
      recommendedPath: `/roadmap?subjectId=${params.nextUnstartedTopic.subjectId}&topicId=${params.nextUnstartedTopic.id}`,
    };
  }

  const targetSubj = urgentSubject || params.subjects[0];
  return {
    content: `You have covered the core topics in ${targetSubj.name}. Test your retention under timed conditions with a focused mock exam to surface any hidden gaps.`,
    recommendedTopicId: null,
    recommendedSubjectId: targetSubj.id,
    recommendedPath: `/exams?subjectId=${targetSubj.id}`,
  };
}
