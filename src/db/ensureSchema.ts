import { getDatabasePool } from './index.ts';

export const EXPECTED_TABLES = [
  'users',
  'syllabus_documents',
  'subjects',
  'syllabus_units',
  'syllabus_topics',
  'study_materials',
  'questions',
  'ai_conversations',
  'ai_messages',
  'study_tasks',
  'exam_patterns',
  'mock_exams',
  'mock_exam_answers',
  'viva_sessions',
  'notifications',
  'flashcards',
  'mistake_entries',
  'focus_sessions',
  'exam_schedules',
  'study_availability',
  'previous_papers',
  'extracted_paper_questions',
  'notebook_entries',
  'activity_logs',
  'study_insights',
] as const;

type ExpectedTable = (typeof EXPECTED_TABLES)[number];

const TABLE_DDL: Record<ExpectedTable, string[]> = {
  users: [
    `CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      uid TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'student',
      institution TEXT NOT NULL DEFAULT '',
      university TEXT NOT NULL DEFAULT '',
      degree TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      academic_year TEXT NOT NULL DEFAULT '',
      semester TEXT NOT NULL DEFAULT '',
      exam_type TEXT NOT NULL DEFAULT 'Internal Examination',
      daily_goal_minutes INTEGER NOT NULL DEFAULT 120,
      streak_days INTEGER NOT NULL DEFAULT 0,
      last_active_date TEXT,
      onboarding_completed BOOLEAN NOT NULL DEFAULT false,
      theme_preference TEXT NOT NULL DEFAULT 'dark',
      gamification_enabled BOOLEAN NOT NULL DEFAULT true,
      xp_points INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
  ],
  syllabus_documents: [
    `CREATE TABLE IF NOT EXISTS syllabus_documents (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      extracted_text TEXT NOT NULL DEFAULT '',
      parsed_json JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_review',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS syllabus_docs_user_idx ON syllabus_documents(user_id)`,
  ],
  subjects: [
    `CREATE TABLE IF NOT EXISTS subjects (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      syllabus_document_id INTEGER REFERENCES syllabus_documents(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL DEFAULT '',
      credits INTEGER,
      icon_name TEXT NOT NULL DEFAULT 'BookOpen',
      exam_date TEXT,
      exam_name TEXT NOT NULL DEFAULT 'Internal Assessment',
      difficulty TEXT NOT NULL DEFAULT 'medium',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS subjects_user_idx ON subjects(user_id)`,
  ],
  syllabus_units: [
    `CREATE TABLE IF NOT EXISTS syllabus_units (
      id SERIAL PRIMARY KEY,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      unit_number TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      weightage_marks INTEGER,
      order_index INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE INDEX IF NOT EXISTS units_subject_idx ON syllabus_units(subject_id)`,
  ],
  syllabus_topics: [
    `CREATE TABLE IF NOT EXISTS syllabus_topics (
      id SERIAL PRIMARY KEY,
      unit_id INTEGER NOT NULL REFERENCES syllabus_units(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chapter_title TEXT NOT NULL DEFAULT 'Core Concepts',
      title TEXT NOT NULL,
      subtopics JSONB NOT NULL DEFAULT '[]'::jsonb,
      learning_objectives TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'not_started',
      order_index INTEGER NOT NULL DEFAULT 0,
      estimated_minutes INTEGER NOT NULL DEFAULT 45,
      importance_score INTEGER NOT NULL DEFAULT 5,
      confidence_score INTEGER NOT NULL DEFAULT 0,
      studied_completed BOOLEAN NOT NULL DEFAULT false,
      revision_due_date TEXT,
      last_studied_at TIMESTAMP,
      prerequisites_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      concept_map_json JSONB,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS topics_unit_idx ON syllabus_topics(unit_id)`,
    `CREATE INDEX IF NOT EXISTS topics_subject_idx ON syllabus_topics(subject_id)`,
  ],
  study_materials: [
    `CREATE TABLE IF NOT EXISTS study_materials (
      id SERIAL PRIMARY KEY,
      topic_id INTEGER NOT NULL REFERENCES syllabus_topics(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      simple_explanation TEXT NOT NULL,
      detailed_explanation TEXT NOT NULL,
      definitions JSONB NOT NULL DEFAULT '[]'::jsonb,
      key_concepts JSONB NOT NULL DEFAULT '[]'::jsonb,
      step_by_step JSONB NOT NULL DEFAULT '[]'::jsonb,
      real_world_examples JSONB NOT NULL DEFAULT '[]'::jsonb,
      formulas JSONB NOT NULL DEFAULT '[]'::jsonb,
      diagram_description TEXT NOT NULL DEFAULT '',
      advantages JSONB NOT NULL DEFAULT '[]'::jsonb,
      disadvantages JSONB NOT NULL DEFAULT '[]'::jsonb,
      revision_summary TEXT NOT NULL,
      answer_2_marks TEXT NOT NULL,
      answer_5_marks TEXT NOT NULL,
      answer_10_marks TEXT NOT NULL,
      is_saved BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS materials_topic_idx ON study_materials(topic_id)`,
    `CREATE INDEX IF NOT EXISTS materials_user_idx ON study_materials(user_id)`,
  ],
  questions: [
    `CREATE TABLE IF NOT EXISTS questions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      unit_id INTEGER REFERENCES syllabus_units(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL,
      question_type TEXT NOT NULL DEFAULT 'mcq',
      difficulty TEXT NOT NULL DEFAULT 'medium',
      marks INTEGER NOT NULL DEFAULT 2,
      question_text TEXT NOT NULL,
      options JSONB NOT NULL DEFAULT '[]'::jsonb,
      correct_answer TEXT NOT NULL,
      explanation TEXT NOT NULL DEFAULT '',
      marking_criteria TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'ai_practice',
      source_label TEXT NOT NULL DEFAULT 'AI-Generated Practice',
      is_saved BOOLEAN NOT NULL DEFAULT false,
      is_reported BOOLEAN NOT NULL DEFAULT false,
      report_reason TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS questions_subject_idx ON questions(subject_id)`,
  ],
  ai_conversations: [
    `CREATE TABLE IF NOT EXISTS ai_conversations (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      explanation_mode TEXT NOT NULL DEFAULT 'simple',
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS conv_user_idx ON ai_conversations(user_id)`,
  ],
  ai_messages: [
    `CREATE TABLE IF NOT EXISTS ai_messages (
      id SERIAL PRIMARY KEY,
      conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      attachment_name TEXT,
      follow_ups JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS msg_conv_idx ON ai_messages(conversation_id)`,
  ],
  study_tasks: [
    `CREATE TABLE IF NOT EXISTS study_tasks (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      unit_id INTEGER REFERENCES syllabus_units(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      task_type TEXT NOT NULL DEFAULT 'study',
      scheduled_date TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 45,
      priority TEXT NOT NULL DEFAULT 'medium',
      priority_score INTEGER NOT NULL DEFAULT 50,
      priority_reason TEXT NOT NULL DEFAULT '',
      completed BOOLEAN NOT NULL DEFAULT false,
      completed_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS tasks_user_date_idx ON study_tasks(user_id, scheduled_date)`,
  ],
  exam_patterns: [
    `CREATE TABLE IF NOT EXISTS exam_patterns (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      total_marks INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      negative_marking_pct INTEGER NOT NULL DEFAULT 0,
      sections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      is_auto_detected BOOLEAN NOT NULL DEFAULT false,
      source_note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS patterns_user_idx ON exam_patterns(user_id)`,
  ],
  mock_exams: [
    `CREATE TABLE IF NOT EXISTS mock_exams (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      pattern_id INTEGER REFERENCES exam_patterns(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 30,
      total_marks INTEGER NOT NULL DEFAULT 20,
      negative_marking_pct INTEGER NOT NULL DEFAULT 0,
      question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      sections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      section_scores_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      status TEXT NOT NULL DEFAULT 'in_progress',
      score_marks INTEGER NOT NULL DEFAULT 0,
      percentage INTEGER NOT NULL DEFAULT 0,
      time_spent_seconds INTEGER NOT NULL DEFAULT 0,
      weak_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
      recommendation TEXT NOT NULL DEFAULT '',
      started_at TIMESTAMP NOT NULL DEFAULT NOW(),
      submitted_at TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS exams_user_idx ON mock_exams(user_id)`,
  ],
  mock_exam_answers: [
    `CREATE TABLE IF NOT EXISTS mock_exam_answers (
      id SERIAL PRIMARY KEY,
      exam_id INTEGER NOT NULL REFERENCES mock_exams(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      answer_text TEXT NOT NULL DEFAULT '',
      marked_for_review BOOLEAN NOT NULL DEFAULT false,
      is_visited BOOLEAN NOT NULL DEFAULT false,
      is_correct BOOLEAN,
      marks_awarded INTEGER NOT NULL DEFAULT 0,
      evaluation_notes TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE INDEX IF NOT EXISTS exam_answers_exam_idx ON mock_exam_answers(exam_id)`,
  ],
  viva_sessions: [
    `CREATE TABLE IF NOT EXISTS viva_sessions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      unit_id INTEGER REFERENCES syllabus_units(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      questions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS viva_user_idx ON viva_sessions(user_id)`,
  ],
  notifications: [
    `CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      is_read BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS notif_user_idx ON notifications(user_id)`,
  ],
  flashcards: [
    `CREATE TABLE IF NOT EXISTS flashcards (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL,
      front TEXT NOT NULL,
      back TEXT NOT NULL,
      hint TEXT NOT NULL DEFAULT '',
      card_type TEXT NOT NULL DEFAULT 'concept',
      mastery_level TEXT NOT NULL DEFAULT 'new',
      review_count INTEGER NOT NULL DEFAULT 0,
      interval_days INTEGER NOT NULL DEFAULT 1,
      ease_factor INTEGER NOT NULL DEFAULT 250,
      next_review_date TEXT NOT NULL,
      last_reviewed_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS flashcards_user_idx ON flashcards(user_id)`,
    `CREATE INDEX IF NOT EXISTS flashcards_subject_idx ON flashcards(subject_id)`,
  ],
  mistake_entries: [
    `CREATE TABLE IF NOT EXISTS mistake_entries (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL,
      question_id INTEGER REFERENCES questions(id) ON DELETE SET NULL,
      topic_title TEXT NOT NULL DEFAULT '',
      question_text TEXT NOT NULL,
      user_answer TEXT NOT NULL DEFAULT '',
      correct_answer TEXT NOT NULL DEFAULT '',
      reflection_note TEXT NOT NULL DEFAULT '',
      mistake_category TEXT NOT NULL DEFAULT 'concept_misunderstanding',
      retry_count INTEGER NOT NULL DEFAULT 0,
      next_review_date TEXT,
      source TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS mistakes_user_idx ON mistake_entries(user_id)`,
    `CREATE INDEX IF NOT EXISTS mistakes_subject_idx ON mistake_entries(subject_id)`,
  ],
  focus_sessions: [
    `CREATE TABLE IF NOT EXISTS focus_sessions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL,
      task_id INTEGER REFERENCES study_tasks(id) ON DELETE SET NULL,
      title TEXT NOT NULL DEFAULT 'Focused Study Session',
      duration_minutes INTEGER NOT NULL,
      completed_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS focus_user_idx ON focus_sessions(user_id)`,
  ],
  exam_schedules: [
    `CREATE TABLE IF NOT EXISTS exam_schedules (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      exam_type TEXT NOT NULL DEFAULT 'internal_exam',
      exam_date TEXT NOT NULL,
      start_time TEXT NOT NULL DEFAULT '09:30',
      duration_minutes INTEGER NOT NULL DEFAULT 90,
      location TEXT NOT NULL DEFAULT '',
      syllabus_scope TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS exam_sched_user_idx ON exam_schedules(user_id, exam_date)`,
  ],
  study_availability: [
    `CREATE TABLE IF NOT EXISTS study_availability (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      weekly_days_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      preferred_session_minutes INTEGER NOT NULL DEFAULT 45,
      break_minutes INTEGER NOT NULL DEFAULT 10,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
  ],
  previous_papers: [
    `CREATE TABLE IF NOT EXISTS previous_papers (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      exam_year TEXT NOT NULL DEFAULT '',
      exam_session TEXT NOT NULL DEFAULT '',
      institution_name TEXT NOT NULL DEFAULT '',
      total_marks INTEGER,
      duration_minutes INTEGER,
      extracted_text TEXT NOT NULL DEFAULT '',
      pattern_summary TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending_review',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS papers_user_idx ON previous_papers(user_id)`,
  ],
  extracted_paper_questions: [
    `CREATE TABLE IF NOT EXISTS extracted_paper_questions (
      id SERIAL PRIMARY KEY,
      paper_id INTEGER NOT NULL REFERENCES previous_papers(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      unit_id INTEGER REFERENCES syllabus_units(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL,
      section_name TEXT NOT NULL DEFAULT 'Section A',
      question_number TEXT NOT NULL DEFAULT '1',
      question_text TEXT NOT NULL,
      sub_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
      marks INTEGER NOT NULL DEFAULT 2,
      question_type TEXT NOT NULL DEFAULT 'short_answer',
      difficulty TEXT NOT NULL DEFAULT 'medium',
      origin_label TEXT NOT NULL DEFAULT 'extracted',
      confidence_note TEXT NOT NULL DEFAULT '',
      is_verified BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS paper_q_paper_idx ON extracted_paper_questions(paper_id)`,
    `CREATE INDEX IF NOT EXISTS paper_q_user_idx ON extracted_paper_questions(user_id)`,
  ],
  notebook_entries: [
    `CREATE TABLE IF NOT EXISTS notebook_entries (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      unit_id INTEGER REFERENCES syllabus_units(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      entry_type TEXT NOT NULL DEFAULT 'note',
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      is_bookmarked BOOLEAN NOT NULL DEFAULT false,
      needs_revision BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS notebook_user_idx ON notebook_entries(user_id)`,
  ],
  activity_logs: [
    `CREATE TABLE IF NOT EXISTS activity_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      xp_delta INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS activity_user_idx ON activity_logs(user_id, created_at)`,
  ],
  study_insights: [
    `CREATE TABLE IF NOT EXISTS study_insights (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      insight_type TEXT NOT NULL DEFAULT 'next_study',
      content TEXT NOT NULL,
      recommended_topic_id INTEGER,
      recommended_subject_id INTEGER,
      recommended_path TEXT NOT NULL DEFAULT '/roadmap',
      is_ai_generated BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS insights_user_idx ON study_insights(user_id)`,
  ],
};

const REQUIRED_COLUMNS: Array<{ table: ExpectedTable; column: string; ddl: string }> = [
  {
    table: 'users',
    column: 'gamification_enabled',
    ddl: `ALTER TABLE users ADD COLUMN IF NOT EXISTS gamification_enabled BOOLEAN NOT NULL DEFAULT true`,
  },
  {
    table: 'users',
    column: 'xp_points',
    ddl: `ALTER TABLE users ADD COLUMN IF NOT EXISTS xp_points INTEGER NOT NULL DEFAULT 0`,
  },
  {
    table: 'users',
    column: 'theme_preference',
    ddl: `ALTER TABLE users ADD COLUMN IF NOT EXISTS theme_preference TEXT NOT NULL DEFAULT 'dark'`,
  },
  {
    table: 'users',
    column: 'onboarding_completed',
    ddl: `ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT false`,
  },
  {
    table: 'syllabus_topics',
    column: 'estimated_minutes',
    ddl: `ALTER TABLE syllabus_topics ADD COLUMN IF NOT EXISTS estimated_minutes INTEGER NOT NULL DEFAULT 45`,
  },
  {
    table: 'syllabus_topics',
    column: 'importance_score',
    ddl: `ALTER TABLE syllabus_topics ADD COLUMN IF NOT EXISTS importance_score INTEGER NOT NULL DEFAULT 5`,
  },
  {
    table: 'syllabus_topics',
    column: 'confidence_score',
    ddl: `ALTER TABLE syllabus_topics ADD COLUMN IF NOT EXISTS confidence_score INTEGER NOT NULL DEFAULT 0`,
  },
  {
    table: 'syllabus_topics',
    column: 'studied_completed',
    ddl: `ALTER TABLE syllabus_topics ADD COLUMN IF NOT EXISTS studied_completed BOOLEAN NOT NULL DEFAULT false`,
  },
  {
    table: 'syllabus_topics',
    column: 'revision_due_date',
    ddl: `ALTER TABLE syllabus_topics ADD COLUMN IF NOT EXISTS revision_due_date TEXT`,
  },
  {
    table: 'syllabus_topics',
    column: 'last_studied_at',
    ddl: `ALTER TABLE syllabus_topics ADD COLUMN IF NOT EXISTS last_studied_at TIMESTAMP`,
  },
  {
    table: 'syllabus_topics',
    column: 'prerequisites_json',
    ddl: `ALTER TABLE syllabus_topics ADD COLUMN IF NOT EXISTS prerequisites_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
  },
  {
    table: 'syllabus_topics',
    column: 'concept_map_json',
    ddl: `ALTER TABLE syllabus_topics ADD COLUMN IF NOT EXISTS concept_map_json JSONB`,
  },
  {
    table: 'questions',
    column: 'marking_criteria',
    ddl: `ALTER TABLE questions ADD COLUMN IF NOT EXISTS marking_criteria TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: 'questions',
    column: 'is_reported',
    ddl: `ALTER TABLE questions ADD COLUMN IF NOT EXISTS is_reported BOOLEAN NOT NULL DEFAULT false`,
  },
  {
    table: 'questions',
    column: 'report_reason',
    ddl: `ALTER TABLE questions ADD COLUMN IF NOT EXISTS report_reason TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: 'study_tasks',
    column: 'topic_id',
    ddl: `ALTER TABLE study_tasks ADD COLUMN IF NOT EXISTS topic_id INTEGER REFERENCES syllabus_topics(id) ON DELETE SET NULL`,
  },
  {
    table: 'study_tasks',
    column: 'priority_score',
    ddl: `ALTER TABLE study_tasks ADD COLUMN IF NOT EXISTS priority_score INTEGER NOT NULL DEFAULT 50`,
  },
  {
    table: 'study_tasks',
    column: 'priority_reason',
    ddl: `ALTER TABLE study_tasks ADD COLUMN IF NOT EXISTS priority_reason TEXT NOT NULL DEFAULT ''`,
  },
  {
    table: 'mock_exams',
    column: 'pattern_id',
    ddl: `ALTER TABLE mock_exams ADD COLUMN IF NOT EXISTS pattern_id INTEGER REFERENCES exam_patterns(id) ON DELETE SET NULL`,
  },
  {
    table: 'mock_exams',
    column: 'negative_marking_pct',
    ddl: `ALTER TABLE mock_exams ADD COLUMN IF NOT EXISTS negative_marking_pct INTEGER NOT NULL DEFAULT 0`,
  },
  {
    table: 'mock_exams',
    column: 'sections_json',
    ddl: `ALTER TABLE mock_exams ADD COLUMN IF NOT EXISTS sections_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
  },
  {
    table: 'mock_exams',
    column: 'section_scores_json',
    ddl: `ALTER TABLE mock_exams ADD COLUMN IF NOT EXISTS section_scores_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
  },
  {
    table: 'mock_exam_answers',
    column: 'marked_for_review',
    ddl: `ALTER TABLE mock_exam_answers ADD COLUMN IF NOT EXISTS marked_for_review BOOLEAN NOT NULL DEFAULT false`,
  },
  {
    table: 'mock_exam_answers',
    column: 'is_visited',
    ddl: `ALTER TABLE mock_exam_answers ADD COLUMN IF NOT EXISTS is_visited BOOLEAN NOT NULL DEFAULT false`,
  },
];

let schemaVerified = false;
let schemaEnsureInFlight: Promise<boolean> | null = null;
let lastEnsureAttemptAt = 0;
let lastSchemaWarning: string | null = null;

export function isSchemaVerified(): boolean {
  return schemaVerified;
}

export async function verifySchemaIntegrity(): Promise<{
  ok: boolean;
  existingTableCount: number;
  missingTables: ExpectedTable[];
  missingColumnsCount: number;
  missingColumns: Array<{ table: ExpectedTable; column: string; ddl: string }>;
  schemaWarning?: string;
}> {
  const pool = getDatabasePool();
  const [tableRes, colRes] = await Promise.all([
    pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
    ),
    pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
    ),
  ]);

  const existingTables = new Set(tableRes.rows.map((r) => r.table_name));
  const missingTables = EXPECTED_TABLES.filter((t) => !existingTables.has(t));

  const existingColSet = new Set(colRes.rows.map((r) => `${r.table_name}.${r.column_name}`));
  const missingColumns = REQUIRED_COLUMNS.filter(
    (rc) => existingTables.has(rc.table) && !existingColSet.has(`${rc.table}.${rc.column}`)
  );

  const ok = missingTables.length === 0 && missingColumns.length === 0;
  if (ok) {
    schemaVerified = true;
    lastSchemaWarning = null;
  }

  return {
    ok,
    existingTableCount: existingTables.size,
    missingTables,
    missingColumnsCount: missingColumns.length,
    missingColumns,
    ...(lastSchemaWarning ? { schemaWarning: lastSchemaWarning } : {}),
  };
}

export async function ensureDatabaseSchema(force = false): Promise<boolean> {
  if (schemaVerified && !force) {
    return true;
  }
  if (!force && Date.now() - lastEnsureAttemptAt < 30_000) {
    return schemaVerified;
  }
  if (schemaEnsureInFlight) {
    return schemaEnsureInFlight;
  }

  schemaEnsureInFlight = (async () => {
    lastEnsureAttemptAt = Date.now();
    try {
      const preCheck = await verifySchemaIntegrity();
      if (preCheck.ok) {
        schemaVerified = true;
        return true;
      }

      const pool = getDatabasePool();
      const errors: string[] = [];

      // Only create tables that are actually missing (never run ALTER on pre-existing tables unnecessarily).
      for (const table of preCheck.missingTables) {
        for (const stmt of TABLE_DDL[table]) {
          try {
            await pool.query(stmt);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`${table}: ${msg}`);
          }
        }
      }

      // Only add columns that are actually missing on existing tables.
      for (const col of preCheck.missingColumns) {
        try {
          await pool.query(col.ddl);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${col.table}.${col.column}: ${msg}`);
        }
      }

      lastSchemaWarning = errors.length > 0 ? errors[0] : null;
      const postCheck = await verifySchemaIntegrity();
      schemaVerified = postCheck.ok;
      if (!postCheck.ok && lastSchemaWarning) {
        console.warn('Schema bootstrap warning:', lastSchemaWarning);
      }
      return postCheck.ok;
    } catch (error) {
      schemaVerified = false;
      lastSchemaWarning = error instanceof Error ? error.message : String(error);
      console.warn('Schema verification/bootstrap skipped:', lastSchemaWarning);
      return false;
    } finally {
      schemaEnsureInFlight = null;
    }
  })();

  return schemaEnsureInFlight;
}
