import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export interface ParsedSyllabusUnit {
  unitNumber: string;
  title: string;
  description?: string;
  weightageMarks?: number | null;
  chapters: Array<{
    chapterTitle: string;
    topics: Array<{
      title: string;
      subtopics: string[];
      learningObjectives?: string;
    }>;
  }>;
}

export interface ParsedSyllabusStructure {
  institution?: string | null;
  university?: string | null;
  program?: string | null;
  semester?: string | null;
  subjectName: string;
  subjectCode?: string | null;
  credits?: number | null;
  examPatternNotes?: string | null;
  units: ParsedSyllabusUnit[];
  subjects?: ParsedSyllabusStructure[];
}

export interface VivaQuestionItem {
  id: string;
  question: string;
  shortAnswer: string;
  detailedExplanation: string;
  followUpQuestions: string[];
  practicalConcept: string;
}

export interface TopicPrerequisiteItem {
  topicId: number | null;
  title: string;
  reason: string;
  isAiInferred?: boolean;
}

export interface ConceptMapNode {
  id: string;
  label: string;
  kind: 'core' | 'subtopic' | 'formula' | 'application' | 'prerequisite';
  summary: string;
}

export interface ConceptMapEdge {
  from: string;
  to: string;
  relation: string;
  isAiInferred: boolean;
}

export interface ConceptMapData {
  nodes: ConceptMapNode[];
  edges: ConceptMapEdge[];
  generatedAt: string;
}

export interface ExamSectionBlueprint {
  id: string;
  name: string;
  questionType: 'mcq' | 'true_false' | 'short_answer' | 'long_answer' | 'numerical' | 'programming' | 'fill_blank';
  difficulty: 'easy' | 'medium' | 'hard' | 'mixed';
  totalQuestions: number;
  attemptRequired: number;
  marksPerQuestion: number;
  instructions?: string;
}

export interface ExamSectionScoreBreakdown {
  sectionId: string;
  sectionName: string;
  maxMarks: number;
  awardedMarks: number;
  attemptedCount: number;
  correctCount: number;
}

export interface WeeklyAvailabilityDay {
  day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  availableMinutes: number;
  preferredSlot: 'morning' | 'afternoon' | 'evening' | 'night' | 'flexible';
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  fullName: text('full_name').default('').notNull(),
  role: text('role').default('student').notNull(),
  institution: text('institution').default('').notNull(),
  university: text('university').default('').notNull(),
  degree: text('degree').default('').notNull(),
  department: text('department').default('').notNull(),
  academicYear: text('academic_year').default('').notNull(),
  semester: text('semester').default('').notNull(),
  examType: text('exam_type').default('Internal Examination').notNull(),
  dailyGoalMinutes: integer('daily_goal_minutes').default(120).notNull(),
  streakDays: integer('streak_days').default(0).notNull(),
  lastActiveDate: text('last_active_date'),
  onboardingCompleted: boolean('onboarding_completed').default(false).notNull(),
  themePreference: text('theme_preference').default('dark').notNull(),
  gamificationEnabled: boolean('gamification_enabled').default(true).notNull(),
  xpPoints: integer('xp_points').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const syllabusDocuments = pgTable(
  'syllabus_documents',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    fileName: text('file_name').notNull(),
    fileType: text('file_type').notNull(),
    extractedText: text('extracted_text').default('').notNull(),
    parsedJson: jsonb('parsed_json').$type<ParsedSyllabusStructure>().notNull(),
    status: text('status').default('pending_review').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('syllabus_docs_user_idx').on(table.userId)]
);

export const subjects = pgTable(
  'subjects',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    syllabusDocumentId: integer('syllabus_document_id').references(
      () => syllabusDocuments.id,
      { onDelete: 'set null' }
    ),
    name: text('name').notNull(),
    code: text('code').default('').notNull(),
    credits: integer('credits'),
    iconName: text('icon_name').default('BookOpen').notNull(),
    examDate: text('exam_date'),
    examName: text('exam_name').default('Internal Assessment').notNull(),
    difficulty: text('difficulty').default('medium').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('subjects_user_idx').on(table.userId)]
);

export const syllabusUnits = pgTable(
  'syllabus_units',
  {
    id: serial('id').primaryKey(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    unitNumber: text('unit_number').notNull(),
    title: text('title').notNull(),
    description: text('description').default('').notNull(),
    weightageMarks: integer('weightage_marks'),
    orderIndex: integer('order_index').default(0).notNull(),
  },
  (table) => [index('units_subject_idx').on(table.subjectId)]
);

export const syllabusTopics = pgTable(
  'syllabus_topics',
  {
    id: serial('id').primaryKey(),
    unitId: integer('unit_id')
      .references(() => syllabusUnits.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    chapterTitle: text('chapter_title').default('Core Concepts').notNull(),
    title: text('title').notNull(),
    subtopics: jsonb('subtopics').$type<string[]>().default([]).notNull(),
    learningObjectives: text('learning_objectives').default('').notNull(),
    status: text('status').default('not_started').notNull(),
    orderIndex: integer('order_index').default(0).notNull(),
    estimatedMinutes: integer('estimated_minutes').default(45).notNull(),
    importanceScore: integer('importance_score').default(5).notNull(),
    confidenceScore: integer('confidence_score').default(0).notNull(),
    studiedCompleted: boolean('studied_completed').default(false).notNull(),
    revisionDueDate: text('revision_due_date'),
    lastStudiedAt: timestamp('last_studied_at'),
    prerequisitesJson: jsonb('prerequisites_json')
      .$type<TopicPrerequisiteItem[]>()
      .default([])
      .notNull(),
    conceptMapJson: jsonb('concept_map_json').$type<ConceptMapData | null>(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('topics_unit_idx').on(table.unitId),
    index('topics_subject_idx').on(table.subjectId),
  ]
);

export const studyMaterials = pgTable(
  'study_materials',
  {
    id: serial('id').primaryKey(),
    topicId: integer('topic_id')
      .references(() => syllabusTopics.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    simpleExplanation: text('simple_explanation').notNull(),
    detailedExplanation: text('detailed_explanation').notNull(),
    definitions: jsonb('definitions')
      .$type<Array<{ term: string; definition: string }>>()
      .default([])
      .notNull(),
    keyConcepts: jsonb('key_concepts').$type<string[]>().default([]).notNull(),
    stepByStep: jsonb('step_by_step').$type<string[]>().default([]).notNull(),
    realWorldExamples: jsonb('real_world_examples')
      .$type<string[]>()
      .default([])
      .notNull(),
    formulas: jsonb('formulas').$type<string[]>().default([]).notNull(),
    diagramDescription: text('diagram_description').default('').notNull(),
    advantages: jsonb('advantages').$type<string[]>().default([]).notNull(),
    disadvantages: jsonb('disadvantages').$type<string[]>().default([]).notNull(),
    revisionSummary: text('revision_summary').notNull(),
    answer2Marks: text('answer_2_marks').notNull(),
    answer5Marks: text('answer_5_marks').notNull(),
    answer10Marks: text('answer_10_marks').notNull(),
    isSaved: boolean('is_saved').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('materials_topic_idx').on(table.topicId),
    index('materials_user_idx').on(table.userId),
  ]
);

export const questions = pgTable(
  'questions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    unitId: integer('unit_id').references(() => syllabusUnits.id, {
      onDelete: 'set null',
    }),
    topicId: integer('topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    questionType: text('question_type').default('mcq').notNull(),
    difficulty: text('difficulty').default('medium').notNull(),
    marks: integer('marks').default(2).notNull(),
    questionText: text('question_text').notNull(),
    options: jsonb('options').$type<string[]>().default([]).notNull(),
    correctAnswer: text('correct_answer').notNull(),
    explanation: text('explanation').default('').notNull(),
    markingCriteria: text('marking_criteria').default('').notNull(),
    sourceType: text('source_type').default('ai_practice').notNull(),
    sourceLabel: text('source_label').default('AI-Generated Practice').notNull(),
    isSaved: boolean('is_saved').default(false).notNull(),
    isReported: boolean('is_reported').default(false).notNull(),
    reportReason: text('report_reason').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('questions_subject_idx').on(table.subjectId)]
);

export const aiConversations = pgTable(
  'ai_conversations',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    explanationMode: text('explanation_mode').default('simple').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('conv_user_idx').on(table.userId)]
);

export const aiMessages = pgTable(
  'ai_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => aiConversations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    attachmentName: text('attachment_name'),
    followUps: jsonb('follow_ups').$type<string[]>().default([]).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('msg_conv_idx').on(table.conversationId)]
);

export const studyTasks = pgTable(
  'study_tasks',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    unitId: integer('unit_id').references(() => syllabusUnits.id, {
      onDelete: 'set null',
    }),
    topicId: integer('topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    taskType: text('task_type').default('study').notNull(),
    scheduledDate: text('scheduled_date').notNull(),
    durationMinutes: integer('duration_minutes').default(45).notNull(),
    priority: text('priority').default('medium').notNull(),
    priorityScore: integer('priority_score').default(50).notNull(),
    priorityReason: text('priority_reason').default('').notNull(),
    completed: boolean('completed').default(false).notNull(),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('tasks_user_date_idx').on(table.userId, table.scheduledDate)]
);

export const examPatterns = pgTable(
  'exam_patterns',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    totalMarks: integer('total_marks').notNull(),
    durationMinutes: integer('duration_minutes').default(60).notNull(),
    negativeMarkingPct: integer('negative_marking_pct').default(0).notNull(),
    sectionsJson: jsonb('sections_json').$type<ExamSectionBlueprint[]>().default([]).notNull(),
    isAutoDetected: boolean('is_auto_detected').default(false).notNull(),
    sourceNote: text('source_note').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('patterns_user_idx').on(table.userId)]
);

export const mockExams = pgTable(
  'mock_exams',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    patternId: integer('pattern_id').references(() => examPatterns.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    durationMinutes: integer('duration_minutes').default(30).notNull(),
    totalMarks: integer('total_marks').default(20).notNull(),
    negativeMarkingPct: integer('negative_marking_pct').default(0).notNull(),
    questionIds: jsonb('question_ids').$type<number[]>().default([]).notNull(),
    sectionsJson: jsonb('sections_json')
      .$type<Array<{ id: string; name: string; instructions?: string; questionIds: number[]; attemptRequired: number }>>()
      .default([])
      .notNull(),
    sectionScoresJson: jsonb('section_scores_json')
      .$type<ExamSectionScoreBreakdown[]>()
      .default([])
      .notNull(),
    status: text('status').default('in_progress').notNull(),
    scoreMarks: integer('score_marks').default(0).notNull(),
    percentage: integer('percentage').default(0).notNull(),
    timeSpentSeconds: integer('time_spent_seconds').default(0).notNull(),
    weakTopics: jsonb('weak_topics').$type<string[]>().default([]).notNull(),
    recommendation: text('recommendation').default('').notNull(),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    submittedAt: timestamp('submitted_at'),
  },
  (table) => [index('exams_user_idx').on(table.userId)]
);

export const mockExamAnswers = pgTable(
  'mock_exam_answers',
  {
    id: serial('id').primaryKey(),
    examId: integer('exam_id')
      .references(() => mockExams.id, { onDelete: 'cascade' })
      .notNull(),
    questionId: integer('question_id')
      .references(() => questions.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    answerText: text('answer_text').default('').notNull(),
    markedForReview: boolean('marked_for_review').default(false).notNull(),
    isVisited: boolean('is_visited').default(false).notNull(),
    isCorrect: boolean('is_correct'),
    marksAwarded: integer('marks_awarded').default(0).notNull(),
    evaluationNotes: text('evaluation_notes').default('').notNull(),
  },
  (table) => [index('exam_answers_exam_idx').on(table.examId)]
);

export const vivaSessions = pgTable(
  'viva_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    unitId: integer('unit_id').references(() => syllabusUnits.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    questionsJson: jsonb('questions_json')
      .$type<VivaQuestionItem[]>()
      .default([])
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('viva_user_idx').on(table.userId)]
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    type: text('type').default('info').notNull(),
    isRead: boolean('is_read').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('notif_user_idx').on(table.userId)]
);

export const flashcards = pgTable(
  'flashcards',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    topicId: integer('topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    front: text('front').notNull(),
    back: text('back').notNull(),
    hint: text('hint').default('').notNull(),
    cardType: text('card_type').default('concept').notNull(),
    masteryLevel: text('mastery_level').default('new').notNull(),
    reviewCount: integer('review_count').default(0).notNull(),
    intervalDays: integer('interval_days').default(1).notNull(),
    easeFactor: integer('ease_factor').default(250).notNull(),
    nextReviewDate: text('next_review_date').notNull(),
    lastReviewedAt: timestamp('last_reviewed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('flashcards_user_idx').on(table.userId),
    index('flashcards_subject_idx').on(table.subjectId),
  ]
);

export const mistakeEntries = pgTable(
  'mistake_entries',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    topicId: integer('topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    questionId: integer('question_id').references(() => questions.id, {
      onDelete: 'set null',
    }),
    topicTitle: text('topic_title').default('').notNull(),
    questionText: text('question_text').notNull(),
    userAnswer: text('user_answer').default('').notNull(),
    correctAnswer: text('correct_answer').default('').notNull(),
    reflectionNote: text('reflection_note').default('').notNull(),
    mistakeCategory: text('mistake_category').default('concept_misunderstanding').notNull(),
    retryCount: integer('retry_count').default(0).notNull(),
    nextReviewDate: text('next_review_date'),
    source: text('source').default('manual').notNull(),
    status: text('status').default('open').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('mistakes_user_idx').on(table.userId),
    index('mistakes_subject_idx').on(table.subjectId),
  ]
);

export const focusSessions = pgTable(
  'focus_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    topicId: integer('topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    taskId: integer('task_id').references(() => studyTasks.id, {
      onDelete: 'set null',
    }),
    title: text('title').default('Focused Study Session').notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    completedAt: timestamp('completed_at').defaultNow().notNull(),
  },
  (table) => [index('focus_user_idx').on(table.userId)]
);

export const examSchedules = pgTable(
  'exam_schedules',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    examType: text('exam_type').default('internal_exam').notNull(),
    examDate: text('exam_date').notNull(),
    startTime: text('start_time').default('09:30').notNull(),
    durationMinutes: integer('duration_minutes').default(90).notNull(),
    location: text('location').default('').notNull(),
    syllabusScope: text('syllabus_scope').default('').notNull(),
    notes: text('notes').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('exam_sched_user_idx').on(table.userId, table.examDate)]
);

export const studyAvailability = pgTable(
  'study_availability',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    weeklyDaysJson: jsonb('weekly_days_json').$type<WeeklyAvailabilityDay[]>().default([]).notNull(),
    preferredSessionMinutes: integer('preferred_session_minutes').default(45).notNull(),
    breakMinutes: integer('break_minutes').default(10).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  }
);

export const previousPapers = pgTable(
  'previous_papers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    fileName: text('file_name').notNull(),
    fileType: text('file_type').notNull(),
    examYear: text('exam_year').default('').notNull(),
    examSession: text('exam_session').default('').notNull(),
    institutionName: text('institution_name').default('').notNull(),
    totalMarks: integer('total_marks'),
    durationMinutes: integer('duration_minutes'),
    extractedText: text('extracted_text').default('').notNull(),
    patternSummary: text('pattern_summary').default('').notNull(),
    status: text('status').default('pending_review').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('papers_user_idx').on(table.userId)]
);

export const extractedPaperQuestions = pgTable(
  'extracted_paper_questions',
  {
    id: serial('id').primaryKey(),
    paperId: integer('paper_id')
      .references(() => previousPapers.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    unitId: integer('unit_id').references(() => syllabusUnits.id, {
      onDelete: 'set null',
    }),
    topicId: integer('topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    sectionName: text('section_name').default('Section A').notNull(),
    questionNumber: text('question_number').default('1').notNull(),
    questionText: text('question_text').notNull(),
    subQuestions: jsonb('sub_questions').$type<string[]>().default([]).notNull(),
    marks: integer('marks').default(2).notNull(),
    questionType: text('question_type').default('short_answer').notNull(),
    difficulty: text('difficulty').default('medium').notNull(),
    originLabel: text('origin_label').default('extracted').notNull(),
    confidenceNote: text('confidence_note').default('').notNull(),
    isVerified: boolean('is_verified').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('paper_q_paper_idx').on(table.paperId),
    index('paper_q_user_idx').on(table.userId),
  ]
);

export const notebookEntries = pgTable(
  'notebook_entries',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    unitId: integer('unit_id').references(() => syllabusUnits.id, {
      onDelete: 'set null',
    }),
    topicId: integer('topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    content: text('content').default('').notNull(),
    entryType: text('entry_type').default('note').notNull(),
    tags: jsonb('tags').$type<string[]>().default([]).notNull(),
    isBookmarked: boolean('is_bookmarked').default(false).notNull(),
    needsRevision: boolean('needs_revision').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('notebook_user_idx').on(table.userId)]
);

export const activityLogs = pgTable(
  'activity_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id').references(() => subjects.id, {
      onDelete: 'set null',
    }),
    topicId: integer('topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    eventType: text('event_type').notNull(),
    title: text('title').notNull(),
    detail: text('detail').default('').notNull(),
    xpDelta: integer('xp_delta').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('activity_user_idx').on(table.userId, table.createdAt)]
);

export const studyInsights = pgTable(
  'study_insights',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    insightType: text('insight_type').default('next_study').notNull(),
    content: text('content').notNull(),
    recommendedTopicId: integer('recommended_topic_id'),
    recommendedSubjectId: integer('recommended_subject_id'),
    recommendedPath: text('recommended_path').default('/roadmap').notNull(),
    isAiGenerated: boolean('is_ai_generated').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('insights_user_idx').on(table.userId)]
);

export const usersRelations = relations(users, ({ many }) => ({
  subjects: many(subjects),
  syllabusDocuments: many(syllabusDocuments),
  studyTasks: many(studyTasks),
  aiConversations: many(aiConversations),
  mockExams: many(mockExams),
  notifications: many(notifications),
  flashcards: many(flashcards),
  mistakeEntries: many(mistakeEntries),
  focusSessions: many(focusSessions),
  examSchedules: many(examSchedules),
  previousPapers: many(previousPapers),
  notebookEntries: many(notebookEntries),
  activityLogs: many(activityLogs),
}));

export const subjectsRelations = relations(subjects, ({ one, many }) => ({
  user: one(users, { fields: [subjects.userId], references: [users.id] }),
  units: many(syllabusUnits),
  topics: many(syllabusTopics),
  questions: many(questions),
  flashcards: many(flashcards),
  mistakeEntries: many(mistakeEntries),
}));

export const syllabusUnitsRelations = relations(syllabusUnits, ({ one, many }) => ({
  subject: one(subjects, {
    fields: [syllabusUnits.subjectId],
    references: [subjects.id],
  }),
  topics: many(syllabusTopics),
}));

export const syllabusTopicsRelations = relations(syllabusTopics, ({ one, many }) => ({
  unit: one(syllabusUnits, {
    fields: [syllabusTopics.unitId],
    references: [syllabusUnits.id],
  }),
  subject: one(subjects, {
    fields: [syllabusTopics.subjectId],
    references: [subjects.id],
  }),
  materials: many(studyMaterials),
}));
