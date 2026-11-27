import { GenerateContentResponse, GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import type {
  ParsedSyllabusStructure,
  ParsedSyllabusUnit,
  VivaQuestionItem,
} from '../db/schema.ts';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_FREE_MODEL = 'gemini-3.1-flash-lite';
const AI_CALL_TIMEOUT_MS = 45_000;
const MAX_SYLLABUS_TEXT_CHARS = 60_000;
const MAX_ATTACHMENT_TEXT_CHARS = 40_000;

export class SyllabusExtractionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyllabusExtractionValidationError';
  }
}

export class AiQuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiQuotaExceededError';
  }
}

export class AiTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiTimeoutError';
  }
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: AI_CALL_TIMEOUT_MS,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isQuotaError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    message.includes('RESOURCE_EXHAUSTED') ||
    message.includes('"code":429') ||
    message.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  );
}

function isTransientError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    message.includes('UNAVAILABLE') ||
    message.includes('"code":503') ||
    message.includes('high demand') ||
    message.includes('ECONNRESET') ||
    message.includes('ETIMEDOUT') ||
    message.includes('fetch failed') ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  );
}

function extractRetryDelayMs(message: string): number | null {
  const secMatch = message.match(/retry in\s+([\d.]+)s/i);
  if (secMatch && secMatch[1]) {
    const ms = Math.ceil(parseFloat(secMatch[1]) * 1000);
    if (Number.isFinite(ms) && ms > 0) {
      return Math.min(Math.max(ms, 1000), 6000);
    }
  }
  return null;
}

function computeBackoffDelayMs(attempt: number): number {
  const base = 1000 * Math.pow(2, Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * 450);
  return Math.min(base + jitter, 5500);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new AiTimeoutError(`AI request timed out while ${label}. Please try again.`));
    }, ms);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function truncateTextInput(text: string | undefined, maxChars: number): string | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars)}\n\n[Content truncated at ${maxChars} characters for reliable processing]`;
}

function formatAiError(error: unknown): Error {
  if (
    error instanceof SyllabusExtractionValidationError ||
    error instanceof AiQuotaExceededError ||
    error instanceof AiTimeoutError
  ) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
    return new Error('AI service configuration error on the server.');
  }
  if (isQuotaError(message)) {
    return new AiQuotaExceededError(
      'AI service quota temporarily reached. Please wait a moment and try again.'
    );
  }
  if (
    message.includes('UNAVAILABLE') ||
    message.includes('"code":503') ||
    message.includes('high demand')
  ) {
    return new Error(
      'AI service is experiencing high demand right now. Please try again in a few seconds.'
    );
  }
  if (
    message.includes('Unable to process input') ||
    message.includes('document has no pages') ||
    message.includes('INVALID_ARGUMENT')
  ) {
    return new Error(
      'Unable to read the uploaded PDF or image. Please ensure the file is not corrupted or password-protected.'
    );
  }
  return new Error(message || 'AI generation request failed.');
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'> & {
    model?: string;
  },
  contextLabel = 'processing request'
): Promise<GenerateContentResponse> {
  const primaryModel = params.model || PRIMARY_MODEL;
  const modelsToTry =
    primaryModel === FALLBACK_FREE_MODEL
      ? [primaryModel]
      : [primaryModel, FALLBACK_FREE_MODEL];

  let lastError: unknown;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const modelName = modelsToTry[mIdx];
    const isFallback = mIdx > 0;

    // Strip gemini-4-specific thinkingConfig when falling back to gemini-3.1-flash-lite
    const config =
      isFallback && params.config && 'thinkingConfig' in params.config
        ? (() => {
            const { thinkingConfig: _removed, ...rest } = params.config;
            return rest;
          })()
        : params.config;

    const maxAttempts = isFallback ? 2 : 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await withTimeout(
          ai.models.generateContent({
            ...params,
            model: modelName,
            config,
          }),
          AI_CALL_TIMEOUT_MS,
          contextLabel
        );
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);

        if (isQuotaError(msg)) {
          if (!isFallback && modelsToTry.length > 1) {
            console.warn(
              `Primary model ${modelName} hit quota/rate-limit; switching to ${FALLBACK_FREE_MODEL}.`
            );
            break;
          }
          if (attempt < maxAttempts) {
            const waitMs = extractRetryDelayMs(msg) ?? computeBackoffDelayMs(attempt);
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            continue;
          }
          throw err;
        }

        if ((err instanceof AiTimeoutError || isTransientError(msg)) && attempt < maxAttempts) {
          const delayMs = computeBackoffDelayMs(attempt);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }

        throw err;
      }
    }
  }

  throw lastError;
}

/**
 * Extracts text safely from @google/genai GenerateContentResponse (^3.6.1).
 * Never assumes response.text is non-empty; checks promptFeedback, finishReason,
 * response.text getter, and candidate parts directly.
 */
export function extractResponseText(
  response: GenerateContentResponse | undefined | null,
  contextLabel = 'generating AI response'
): string {
  if (!response) {
    throw new SyllabusExtractionValidationError(
      `No response received from AI service while ${contextLabel}.`
    );
  }

  const blockReason = response.promptFeedback?.blockReason;
  if (blockReason) {
    const detail = response.promptFeedback?.blockReasonMessage;
    throw new SyllabusExtractionValidationError(
      `AI could not process this content (${blockReason}${detail ? `: ${detail}` : ''}).`
    );
  }

  const firstCandidate = response.candidates?.[0];
  const finishReason = firstCandidate?.finishReason;
  if (
    finishReason &&
    ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(finishReason)
  ) {
    throw new SyllabusExtractionValidationError(
      `AI response was halted (${finishReason}) while ${contextLabel}.`
    );
  }

  let text = typeof response.text === 'string' ? response.text : '';

  if (!text.trim() && Array.isArray(firstCandidate?.content?.parts)) {
    text = firstCandidate.content.parts
      .filter((part) => typeof part?.text === 'string' && !part?.thought)
      .map((part) => part.text as string)
      .join('');
  }

  if (!text.trim()) {
    if (finishReason === 'MAX_TOKENS') {
      throw new SyllabusExtractionValidationError(
        `AI output was cut off before completion while ${contextLabel}. Please upload a smaller section or single subject.`
      );
    }
    throw new SyllabusExtractionValidationError(
      `AI returned an empty response while ${contextLabel}. Please verify the file is readable and try again.`
    );
  }

  return text.trim();
}

function stripJsonFences(raw: string): string {
  let cleaned = raw.trim();
  const fencedMatch = cleaned.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
  if (fencedMatch && fencedMatch[1]) {
    cleaned = fencedMatch[1].trim();
  }
  if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
    const firstObj = cleaned.indexOf('{');
    const firstArr = cleaned.indexOf('[');
    const startIdx =
      firstObj === -1
        ? firstArr
        : firstArr === -1
          ? firstObj
          : Math.min(firstObj, firstArr);
    if (startIdx !== -1) {
      const openChar = cleaned[startIdx];
      const closeChar = openChar === '[' ? ']' : '}';
      const endIdx = cleaned.lastIndexOf(closeChar);
      if (endIdx > startIdx) {
        cleaned = cleaned.slice(startIdx, endIdx + 1).trim();
      }
    }
  }
  return cleaned;
}

export function parseAiJsonResponse<T>(
  rawText: string,
  schema: z.ZodType<T>,
  contextLabel: string
): T {
  const cleaned = stripJsonFences(rawText);
  if (!cleaned) {
    throw new SyllabusExtractionValidationError(
      `AI returned empty JSON output while ${contextLabel}.`
    );
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(cleaned);
  } catch (err) {
    console.error(`Invalid JSON while ${contextLabel}:`, {
      error: err instanceof Error ? err.message : String(err),
      preview: cleaned.slice(0, 400),
    });
    throw new SyllabusExtractionValidationError(
      `AI returned malformed JSON while ${contextLabel}. Please try again.`
    );
  }

  const validated = schema.safeParse(parsedUnknown);
  if (!validated.success) {
    console.error(`Schema validation failed while ${contextLabel}:`, validated.error.issues);
    throw new SyllabusExtractionValidationError(
      `AI response did not match the expected structure while ${contextLabel}. Please try again.`
    );
  }

  return validated.data;
}

// ==========================================
// Syllabus Extraction Schemas & Normalizer
// ==========================================
const rawTopicSchema = z.object({
  topicName: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).optional(),
  subtopics: z.array(z.string().trim()).nullable().optional(),
  chapterTitle: z.string().trim().nullable().optional(),
  learningObjectives: z.string().trim().nullable().optional(),
});

const rawChapterSchema = z.object({
  chapterTitle: z.string().trim().min(1).optional(),
  topics: z.array(rawTopicSchema).default([]),
});

const rawUnitSchema = z.object({
  unitNumber: z.union([z.number(), z.string()]).nullable().optional(),
  unitTitle: z.string().trim().optional(),
  title: z.string().trim().optional(),
  description: z.string().trim().nullable().optional(),
  weightageMarks: z.number().int().nullable().optional(),
  topics: z.array(rawTopicSchema).optional(),
  chapters: z.array(rawChapterSchema).optional(),
});

const rawSubjectSchema = z.object({
  subjectName: z.string().trim().min(1),
  subjectCode: z.string().trim().nullable().optional(),
  credits: z.number().int().nullable().optional(),
  institution: z.string().trim().nullable().optional(),
  university: z.string().trim().nullable().optional(),
  program: z.string().trim().nullable().optional(),
  semester: z.string().trim().nullable().optional(),
  examPatternNotes: z.string().trim().nullable().optional(),
  units: z.array(rawUnitSchema).min(1),
});

const rawSyllabusPayloadSchema = z.union([
  z.object({
    extractedText: z.string().optional(),
    subjects: z.array(rawSubjectSchema).min(1),
  }),
  z.object({
    extractedText: z.string().optional(),
    parsed: rawSubjectSchema,
  }),
  rawSubjectSchema,
]);

type RawSubject = z.infer<typeof rawSubjectSchema>;

function formatUnitNumber(raw: string | number | null | undefined, index: number): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return `Unit ${raw}`;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    return /^\d+$/.test(trimmed) ? `Unit ${trimmed}` : trimmed;
  }
  return `Unit ${index + 1}`;
}

function normalizeSubjectToStructure(raw: RawSubject): ParsedSyllabusStructure {
  const units: ParsedSyllabusUnit[] = raw.units.map((u, idx) => {
    const unitTitle = (u.unitTitle || u.title || '').trim() || `Unit ${idx + 1}`;
    const unitNumber = formatUnitNumber(u.unitNumber, idx);

    let chapters: ParsedSyllabusUnit['chapters'] = [];
    if (Array.isArray(u.chapters) && u.chapters.length > 0) {
      chapters = u.chapters
        .map((ch, cIdx) => ({
          chapterTitle: (ch.chapterTitle || '').trim() || `Chapter ${cIdx + 1}`,
          topics: (Array.isArray(ch.topics) ? ch.topics : [])
            .map((t) => {
              const title = (t.topicName || t.title || '').trim();
              if (!title) return null;
              return {
                title,
                subtopics: Array.isArray(t.subtopics)
                  ? t.subtopics.map((s) => s.trim()).filter(Boolean)
                  : [],
                ...(t.learningObjectives ? { learningObjectives: t.learningObjectives } : {}),
              };
            })
            .filter((t): t is NonNullable<typeof t> => t !== null),
        }))
        .filter((ch) => ch.topics.length > 0);
    } else if (Array.isArray(u.topics) && u.topics.length > 0) {
      const grouped = new Map<string, ParsedSyllabusUnit['chapters'][number]['topics']>();
      for (const t of u.topics) {
        const title = (t.topicName || t.title || '').trim();
        if (!title) continue;
        const chapterKey = (t.chapterTitle || '').trim() || 'Core Concepts';
        const list = grouped.get(chapterKey) || [];
        list.push({
          title,
          subtopics: Array.isArray(t.subtopics)
            ? t.subtopics.map((s) => s.trim()).filter(Boolean)
            : [],
          ...(t.learningObjectives ? { learningObjectives: t.learningObjectives } : {}),
        });
        grouped.set(chapterKey, list);
      }
      chapters = Array.from(grouped.entries()).map(([chapterTitle, topics]) => ({
        chapterTitle,
        topics,
      }));
    }

    if (chapters.length === 0) {
      chapters = [
        {
          chapterTitle: 'Core Concepts',
          topics: [{ title: unitTitle, subtopics: [] }],
        },
      ];
    }

    return {
      unitNumber,
      title: unitTitle,
      description: u.description || '',
      weightageMarks: u.weightageMarks ?? null,
      chapters,
    };
  });

  return {
    institution: raw.institution ?? null,
    university: raw.university ?? null,
    program: raw.program ?? null,
    semester: raw.semester ?? null,
    subjectName: raw.subjectName.trim(),
    subjectCode: raw.subjectCode ?? null,
    credits: raw.credits ?? null,
    examPatternNotes: raw.examPatternNotes ?? null,
    units,
  };
}

export function normalizeAndValidateSyllabus(
  rawJsonText: string,
  fallbackExtractedText = ''
): {
  extractedText: string;
  parsed: ParsedSyllabusStructure;
  subjects: ParsedSyllabusStructure[];
} {
  const preCheck = parseAiJsonResponse(
    rawJsonText,
    z.unknown(),
    'analyzing syllabus structure'
  );
  if (
    preCheck &&
    typeof preCheck === 'object' &&
    'subjects' in preCheck &&
    Array.isArray((preCheck as { subjects: unknown[] }).subjects) &&
    (preCheck as { subjects: unknown[] }).subjects.length === 0
  ) {
    throw new SyllabusExtractionValidationError(
      'No academic subjects, units, or topics could be detected in the uploaded content. Please upload a clear syllabus document or paste the syllabus text directly.'
    );
  }

  const validated = parseAiJsonResponse(
    rawJsonText,
    rawSyllabusPayloadSchema,
    'analyzing syllabus structure'
  );

  let rawSubjects: RawSubject[];
  let extractedText = fallbackExtractedText;

  if ('subjects' in validated) {
    rawSubjects = validated.subjects;
    if (validated.extractedText) extractedText = validated.extractedText;
  } else if ('parsed' in validated) {
    rawSubjects = [validated.parsed];
    if (validated.extractedText) extractedText = validated.extractedText;
  } else {
    rawSubjects = [validated];
  }

  const normalizedSubjects = rawSubjects.map(normalizeSubjectToStructure);
  const primary = normalizedSubjects[0];
  if (!primary || !primary.subjectName || primary.units.length === 0) {
    throw new SyllabusExtractionValidationError(
      'Could not extract any valid subject units or topics from this syllabus.'
    );
  }

  const parsed: ParsedSyllabusStructure =
    normalizedSubjects.length > 1
      ? { ...primary, subjects: normalizedSubjects }
      : primary;

  return {
    extractedText: extractedText.trim() || fallbackExtractedText,
    parsed,
    subjects: normalizedSubjects,
  };
}

export async function extractAndParseSyllabus(params: {
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  fileName: string;
}): Promise<{
  extractedText: string;
  parsed: ParsedSyllabusStructure;
  subjects: ParsedSyllabusStructure[];
}> {
  try {
    const ai = getAiClient();
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    if (params.fileBase64 && params.mimeType) {
      parts.push({
        inlineData: {
          mimeType: params.mimeType,
          data: params.fileBase64,
        },
      });
    }

    const safeRawText = truncateTextInput(params.rawText, MAX_SYLLABUS_TEXT_CHARS);

    const prompt = [
      'You are an academic curriculum analyst.',
      'Extract and structure the syllabus content accurately from the provided document or text.',
      'Return valid JSON matching the required schema with:',
      '- "extractedText": clean plain-text transcript of the syllabus.',
      '- "subjects": an array of extracted subjects, each having "subjectName", optional metadata ("subjectCode", "credits", "institution", "university", "program", "semester", "examPatternNotes"), and "units".',
      '- Each unit must include "unitNumber" (integer starting from 1), "unitTitle", optional "description" and "weightageMarks", and "topics" array.',
      '- Each topic must include "topicName" and "subtopics" (array of strings, [] if none), and optional "chapterTitle" if chapters exist.',
      'RULES:',
      '1. Never invent subjects, units, topics, institution names, or marks that are not present in the source.',
      '2. If metadata fields (institution, university, program, semester, subjectCode, credits, weightageMarks) are not specified, return null for those fields.',
      '3. Preserve exact academic terminology across any stream (Science, Engineering, Commerce, Humanities, Management, Medicine, Law, Arts, etc.).',
      '4. If the uploaded document is unreadable, blank, or not an academic syllabus, return an empty "subjects" array.',
      safeRawText ? `\nSource syllabus text (${params.fileName}):\n${safeRawText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    parts.push({ text: prompt });

    const response = await generateContentWithRetry(
      ai,
      {
        contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            extractedText: { type: Type.STRING },
            subjects: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  institution: { type: Type.STRING, nullable: true },
                  university: { type: Type.STRING, nullable: true },
                  program: { type: Type.STRING, nullable: true },
                  semester: { type: Type.STRING, nullable: true },
                  subjectName: { type: Type.STRING },
                  subjectCode: { type: Type.STRING, nullable: true },
                  credits: { type: Type.INTEGER, nullable: true },
                  examPatternNotes: { type: Type.STRING, nullable: true },
                  units: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        unitNumber: { type: Type.INTEGER },
                        unitTitle: { type: Type.STRING },
                        description: { type: Type.STRING },
                        weightageMarks: { type: Type.INTEGER, nullable: true },
                        topics: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              topicName: { type: Type.STRING },
                              subtopics: {
                                type: Type.ARRAY,
                                items: { type: Type.STRING },
                              },
                              chapterTitle: { type: Type.STRING, nullable: true },
                            },
                            required: ['topicName', 'subtopics'],
                          },
                        },
                      },
                      required: ['unitNumber', 'unitTitle', 'topics'],
                    },
                  },
                },
                required: ['subjectName', 'units'],
              },
            },
          },
          required: ['extractedText', 'subjects'],
        },
      },
      },
      'extracting syllabus structure'
    );

    const rawText = extractResponseText(response, 'extracting syllabus structure');
    return normalizeAndValidateSyllabus(rawText, safeRawText || '');
  } catch (error) {
    const formatted = formatAiError(error);
    if (formatted.message.startsWith('Unable to read the uploaded PDF or image')) {
      throw new SyllabusExtractionValidationError(formatted.message);
    }
    throw formatted;
  }
}

export interface GeneratedStudyMaterialPayload {
  simpleExplanation: string;
  detailedExplanation: string;
  definitions: Array<{ term: string; definition: string }>;
  keyConcepts: string[];
  stepByStep: string[];
  realWorldExamples: string[];
  formulas: string[];
  diagramDescription: string;
  advantages: string[];
  disadvantages: string[];
  revisionSummary: string;
  answer2Marks: string;
  answer5Marks: string;
  answer10Marks: string;
}

const studyMaterialSchema = z.object({
  simpleExplanation: z.string().default(''),
  detailedExplanation: z.string().default(''),
  definitions: z
    .array(z.object({ term: z.string(), definition: z.string() }))
    .default([]),
  keyConcepts: z.array(z.string()).default([]),
  stepByStep: z.array(z.string()).default([]),
  realWorldExamples: z.array(z.string()).default([]),
  formulas: z.array(z.string()).default([]),
  diagramDescription: z.string().default(''),
  advantages: z.array(z.string()).default([]),
  disadvantages: z.array(z.string()).default([]),
  revisionSummary: z.string().default(''),
  answer2Marks: z.string().default(''),
  answer5Marks: z.string().default(''),
  answer10Marks: z.string().default(''),
});

const HUMAN_TEACHER_PERSONA = [
  'Voice & Persona: Speak like an experienced, patient human professor sitting beside the student.',
  'Be clear, direct, accurate, and natural — never robotic, generic, or overly formal.',
  'FORBIDDEN: Never start with filler praise like "Great question!", "Certainly!", "Sure thing!", or "Let\'s dive in!". Never end with cliché sign-offs like "Feel free to ask more!", "Happy studying!", or "In summary, we can conclude...".',
  'Adaptive formatting: Match your length and structure to what the student actually needs. Give crisp direct answers for simple questions, and clean Markdown headings, bullet lists, numbered steps, or fenced code blocks only when clarity benefits from them.',
  'Grounding rule: Never fabricate institutional exam years, unseen university rules, or syllabus units/topics not present in the provided academic context.',
].join('\n');

export async function generateTopicStudyMaterial(params: {
  subjectName: string;
  unitTitle: string;
  topicTitle: string;
  subtopics: string[];
  degree?: string;
  department?: string;
  examType?: string;
  mode?: 'standard' | 'simplify' | 'expand';
}): Promise<GeneratedStudyMaterialPayload> {
  try {
    const ai = getAiClient();
    const toneInstruction =
      params.mode === 'simplify'
        ? 'Make explanations exceptionally intuitive and beginner-friendly using everyday analogies while preserving technical accuracy.'
        : params.mode === 'expand'
          ? 'Provide deep academic rigor, thorough derivations or theoretical analysis, and comprehensive exam-ready detail.'
          : 'Balance intuitive clarity with internal examination precision.';

    const prompt = [
      HUMAN_TEACHER_PERSONA,
      `Subject: ${params.subjectName}`,
      `Unit: ${params.unitTitle}`,
      `Topic: ${params.topicTitle}`,
      params.subtopics.length ? `Subtopics: ${params.subtopics.join(', ')}` : '',
      params.degree ? `Program/Stream: ${params.degree} (${params.department || 'General'})` : '',
      params.examType ? `Target Examination: ${params.examType}` : '',
      toneInstruction,
      'Write natural, high-clarity notes that read like well-crafted lecture handouts rather than repetitive templates.',
      'Tailor exam answers authentically by mark weight: 2-mark (2-4 crisp sentences + key terms), 5-mark (clear definition + explanation + concrete example), 10-mark (structured headings + deep explanation + diagram/workflow notes + applications).',
      'If formulas or advantages/disadvantages do not genuinely fit this topic or discipline, return empty arrays rather than forcing filler.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await generateContentWithRetry(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            simpleExplanation: { type: Type.STRING },
            detailedExplanation: { type: Type.STRING },
            definitions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  term: { type: Type.STRING },
                  definition: { type: Type.STRING },
                },
                required: ['term', 'definition'],
              },
            },
            keyConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
            stepByStep: { type: Type.ARRAY, items: { type: Type.STRING } },
            realWorldExamples: { type: Type.ARRAY, items: { type: Type.STRING } },
            formulas: { type: Type.ARRAY, items: { type: Type.STRING } },
            diagramDescription: { type: Type.STRING },
            advantages: { type: Type.ARRAY, items: { type: Type.STRING } },
            disadvantages: { type: Type.ARRAY, items: { type: Type.STRING } },
            revisionSummary: { type: Type.STRING },
            answer2Marks: { type: Type.STRING },
            answer5Marks: { type: Type.STRING },
            answer10Marks: { type: Type.STRING },
          },
          required: [
            'simpleExplanation',
            'detailedExplanation',
            'definitions',
            'keyConcepts',
            'stepByStep',
            'realWorldExamples',
            'formulas',
            'diagramDescription',
            'advantages',
            'disadvantages',
            'revisionSummary',
            'answer2Marks',
            'answer5Marks',
            'answer10Marks',
          ],
        },
      },
    });

    const rawText = extractResponseText(response, 'generating topic study material');
    return parseAiJsonResponse(rawText, studyMaterialSchema, 'generating topic study material');
  } catch (error) {
    throw formatAiError(error);
  }
}

const doubtResponseSchema = z.object({
  answer: z.string().min(1),
  followUps: z.array(z.string()).default([]),
});

export async function solveAcademicDoubt(params: {
  question: string;
  explanationMode: string;
  subjectContext?: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachmentText?: string;
  attachmentBase64?: string;
  attachmentMimeType?: string;
}): Promise<{ answer: string; followUps: string[] }> {
  try {
    const ai = getAiClient();

    const modeMap: Record<string, string> = {
      teach:
        'Teach this naturally from first principles as a calm mentor: intuition first, then mechanics, then a concrete example.',
      simple:
        'Give a crisp, intuitive explanation in plain language. Keep it concise unless depth is asked for.',
      beginner:
        'Explain as if to a first-time learner using everyday analogies and minimal jargon.',
      deep:
        'Go deep into underlying mechanisms, edge cases, derivations/proofs, or nuances expected at honors/university level.',
      detailed:
        'Provide an in-depth academic explanation with technical precision, context, and trade-offs.',
      socratic:
        'Guide the student step-by-step using Socratic questioning — clarify one piece, then ask a thoughtful check question so they build the insight themselves.',
      hint:
        'Give a targeted hint or nudge without spoiling the full solution, helping the student take the next step on their own.',
      exam:
        'Write a crisp, high-scoring university exam answer structured clearly with exact terminology, key definitions, and mark-earning points.',
      revision:
        'Condense into rapid high-yield revision cues, memory hooks, formulas/syntax, and common exam traps.',
      viva:
        'Prepare the student for an oral viva examiner: give a confident 20-second spoken answer, then common viva counter-questions.',
      doubt:
        'Pinpoint the exact misconception or bottleneck in the student’s question and resolve it cleanly.',
      compare:
        'Contrast the concepts cleanly (using a Markdown comparison table when helpful) highlighting when to use each and how examiners test the difference.',
      step_by_step:
        'Break the solution down into numbered logical steps, showing intermediate reasoning or calculations clearly.',
    };

    const systemInstruction = [
      HUMAN_TEACHER_PERSONA,
      'You are the student’s personal StudyAI Academic Mentor across Sciences, Engineering, Computing, Mathematics, Commerce, Management, Law, Medicine, and Humanities.',
      modeMap[params.explanationMode] || modeMap.simple,
      params.subjectContext ? `Student academic context:\n${params.subjectContext}` : '',
      'Use clean Markdown only where useful: fenced code blocks with language tags for code, Markdown tables for comparisons, and clean inline math notation.',
      'Propose 3 concise, natural follow-up questions the student would genuinely ask next.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const historyText = params.history
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'Student' : 'Mentor'}: ${m.content}`)
      .join('\n\n');

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    if (params.attachmentBase64 && params.attachmentMimeType) {
      parts.push({
        inlineData: {
          mimeType: params.attachmentMimeType,
          data: params.attachmentBase64,
        },
      });
    }

    const safeAttachmentText = truncateTextInput(params.attachmentText, MAX_ATTACHMENT_TEXT_CHARS);

    const userPrompt = [
      historyText ? `Recent conversation:\n${historyText}\n` : '',
      safeAttachmentText ? `Uploaded document text:\n${safeAttachmentText}\n` : '',
      `Student message:\n${params.question}`,
    ]
      .filter(Boolean)
      .join('\n');

    parts.push({ text: userPrompt });

    const response = await generateContentWithRetry(
      ai,
      {
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: { type: Type.STRING },
              followUps: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['answer', 'followUps'],
          },
        },
      },
      'answering your question'
    );

    const rawText = extractResponseText(response, 'answering your question');
    return parseAiJsonResponse(rawText, doubtResponseSchema, 'answering your question');
  } catch (error) {
    throw formatAiError(error);
  }
}

const practiceQuestionsSchema = z.array(
  z.object({
    questionType: z.string(),
    difficulty: z.string(),
    marks: z.number().int(),
    questionText: z.string().min(1),
    options: z.array(z.string()).default([]),
    correctAnswer: z.string().default(''),
    explanation: z.string().default(''),
  })
);

export async function generatePracticeQuestions(params: {
  subjectName: string;
  unitTitle?: string;
  topicTitles: string[];
  questionType: string;
  difficulty: string;
  count: number;
  marks: number;
}): Promise<
  Array<{
    questionType: string;
    difficulty: string;
    marks: number;
    questionText: string;
    options: string[];
    correctAnswer: string;
    explanation: string;
  }>
> {
  try {
    const ai = getAiClient();
    const isMixed = params.questionType === 'mixed';
    const objCount = isMixed ? Math.max(2, Math.ceil(params.count * 0.6)) : 0;
    const descCount = isMixed ? Math.max(1, params.count - objCount) : 0;

    const prompt = [
      HUMAN_TEACHER_PERSONA,
      `Generate ${params.count} academic practice questions for Subject: ${params.subjectName}.`,
      params.unitTitle ? `Unit: ${params.unitTitle}.` : '',
      params.topicTitles.length ? `Topics covered: ${params.topicTitles.join('; ')}.` : '',
      isMixed
        ? `Mix: ${objCount} "mcq" questions (2 marks each, 4 options, exact matching correctAnswer) and ${descCount} "short_answer" questions (5 marks each, options: [], model answer in correctAnswer). Difficulty: ${params.difficulty}.`
        : `Question type: ${params.questionType}. Difficulty: ${params.difficulty}. Marks each: ${params.marks}.`,
      'For mcq, provide exactly 4 distinct plausible options and set correctAnswer to the exact matching option text.',
      'For true_false, provide ["True", "False"] in options.',
      'For short_answer, long_answer, fill_blank, numerical, or programming, set options to [] and provide a clear, direct model answer in correctAnswer.',
      'Never claim these are verified previous-year university questions.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await generateContentWithRetry(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              questionType: { type: Type.STRING },
              difficulty: { type: Type.STRING },
              marks: { type: Type.INTEGER },
              questionText: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } },
              correctAnswer: { type: Type.STRING },
              explanation: { type: Type.STRING },
            },
            required: [
              'questionType',
              'difficulty',
              'marks',
              'questionText',
              'options',
              'correctAnswer',
              'explanation',
            ],
          },
        },
      },
    });

    const rawText = extractResponseText(response, 'generating practice questions');
    const parsedQuestions = parseAiJsonResponse(
      rawText,
      practiceQuestionsSchema,
      'generating practice questions'
    );
    const seen = new Set<string>();
    return parsedQuestions
      .filter((q) => {
        const key = q.questionText.trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((q) => ({
        ...q,
        marks: Math.max(1, Math.min(20, q.marks || params.marks)),
      }));
  } catch (error) {
    throw formatAiError(error);
  }
}

const descriptiveEvalSchema = z.object({
  evaluations: z.array(
    z.object({
      questionId: z.number().int(),
      estimatedMarks: z.number(),
      isCorrect: z.boolean(),
      criteriaFeedback: z.string(),
    })
  ),
  weakTopics: z.array(z.string()).default([]),
  recommendation: z.string().default(''),
});

export async function evaluateDescriptiveAnswers(params: {
  subjectName: string;
  items: Array<{
    questionId: number;
    questionText: string;
    modelAnswer: string;
    maxMarks: number;
    studentAnswer: string;
  }>;
}): Promise<{
  evaluations: Array<{
    questionId: number;
    estimatedMarks: number;
    isCorrect: boolean;
    criteriaFeedback: string;
  }>;
  weakTopics: string[];
  recommendation: string;
}> {
  try {
    const ai = getAiClient();
    const prompt = [
      HUMAN_TEACHER_PERSONA,
      `Evaluate the student's descriptive answers for ${params.subjectName} like a constructive examiner.`,
      'Give specific marking feedback showing what earned credit and what key idea or step was missed. Remind gently that descriptive marks are AI rubric estimates.',
      JSON.stringify(params.items),
    ].join('\n');

    const response = await generateContentWithRetry(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            evaluations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  questionId: { type: Type.INTEGER },
                  estimatedMarks: { type: Type.INTEGER },
                  isCorrect: { type: Type.BOOLEAN },
                  criteriaFeedback: { type: Type.STRING },
                },
                required: ['questionId', 'estimatedMarks', 'isCorrect', 'criteriaFeedback'],
              },
            },
            weakTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendation: { type: Type.STRING },
          },
          required: ['evaluations', 'weakTopics', 'recommendation'],
        },
      },
    });

    const rawText = extractResponseText(response, 'evaluating answers');
    return parseAiJsonResponse(rawText, descriptiveEvalSchema, 'evaluating answers');
  } catch (error) {
    throw formatAiError(error);
  }
}

const scheduleSchema = z.array(
  z.object({
    subjectId: z.number().int().nullable().optional().transform((v) => v ?? null),
    title: z.string().min(1),
    taskType: z.enum(['study', 'revision', 'practice', 'break']).catch('study'),
    scheduledDate: z.string().min(1),
    durationMinutes: z.number().int().min(5),
    priority: z.enum(['high', 'medium', 'low']).catch('medium'),
  })
);

export async function generateStudySchedule(params: {
  subjects: Array<{
    id: number;
    name: string;
    examDate: string | null;
    difficulty: string;
    pendingTopics: string[];
  }>;
  dailyHours: number;
  startDate: string;
  daysCount: number;
}): Promise<
  Array<{
    subjectId: number | null;
    title: string;
    taskType: 'study' | 'revision' | 'practice' | 'break';
    scheduledDate: string;
    durationMinutes: number;
    priority: 'high' | 'medium' | 'low';
  }>
> {
  try {
    const ai = getAiClient();
    const prompt = [
      `Create a realistic ${params.daysCount}-day internal exam preparation schedule starting ${params.startDate}.`,
      `Daily available study time: ${params.dailyHours} hours (${Math.round(params.dailyHours * 60)} minutes/day).`,
      'Prioritize subjects with closer exam dates, higher difficulty, and pending topics. Include focused study sessions, practice, revision, and short recovery breaks.',
      `Subjects JSON:\n${JSON.stringify(params.subjects)}`,
    ].join('\n');

    const response = await generateContentWithRetry(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              subjectId: { type: Type.INTEGER, nullable: true },
              title: { type: Type.STRING },
              taskType: { type: Type.STRING },
              scheduledDate: { type: Type.STRING },
              durationMinutes: { type: Type.INTEGER },
              priority: { type: Type.STRING },
            },
            required: ['title', 'taskType', 'scheduledDate', 'durationMinutes', 'priority'],
          },
        },
      },
    });

    const rawText = extractResponseText(response, 'generating study schedule');
    return parseAiJsonResponse(rawText, scheduleSchema, 'generating study schedule');
  } catch (error) {
    throw formatAiError(error);
  }
}

const vivaSchema = z.array(
  z.object({
    id: z.string().min(1),
    question: z.string().min(1),
    shortAnswer: z.string().min(1),
    detailedExplanation: z.string().default(''),
    followUpQuestions: z.array(z.string()).default([]),
    practicalConcept: z.string().default(''),
  })
);

export async function generateVivaQuestions(params: {
  subjectName: string;
  unitTitle?: string;
  topics: string[];
  count: number;
}): Promise<VivaQuestionItem[]> {
  try {
    const ai = getAiClient();
    const prompt = [
      HUMAN_TEACHER_PERSONA,
      `Generate ${params.count} realistic oral viva / practical examination questions for Subject: ${params.subjectName}.`,
      params.unitTitle ? `Unit: ${params.unitTitle}.` : '',
      params.topics.length ? `Topics: ${params.topics.join(', ')}.` : '',
      'Provide crisp short spoken answers (15-25 seconds), clear deeper explanations, 2 realistic examiner counter-questions, and the core concept being tested.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await generateContentWithRetry(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              question: { type: Type.STRING },
              shortAnswer: { type: Type.STRING },
              detailedExplanation: { type: Type.STRING },
              followUpQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              practicalConcept: { type: Type.STRING },
            },
            required: [
              'id',
              'question',
              'shortAnswer',
              'detailedExplanation',
              'followUpQuestions',
              'practicalConcept',
            ],
          },
        },
      },
    });

    const rawText = extractResponseText(response, 'generating viva questions');
    return parseAiJsonResponse(rawText, vivaSchema, 'generating viva questions');
  } catch (error) {
    throw formatAiError(error);
  }
}

const flashcardListSchema = z.array(
  z.object({
    front: z.string().trim().min(1),
    back: z.string().trim().min(1),
    hint: z.string().trim().default(''),
    cardType: z.enum(['concept', 'definition', 'formula', 'qa']).catch('concept'),
  })
);

export async function generateFlashcards(params: {
  subjectName: string;
  topicTitle?: string;
  topics: string[];
  notesSnippet?: string;
  count: number;
}): Promise<Array<{ front: string; back: string; hint: string; cardType: string }>> {
  try {
    const ai = getAiClient();
    const safeNotes = truncateTextInput(params.notesSnippet, 8000);
    const prompt = [
      HUMAN_TEACHER_PERSONA,
      `Generate ${params.count} high-yield active-recall flashcards for Subject: ${params.subjectName}.`,
      params.topicTitle ? `Focus Topic: ${params.topicTitle}.` : '',
      params.topics.length ? `Syllabus topics: ${params.topics.slice(0, 15).join('; ')}.` : '',
      safeNotes ? `Reference notes:\n${safeNotes}` : '',
      'Each flashcard must have:',
      '- "front": a crisp, unambiguous prompt, term, formula check, or conceptual question.',
      '- "back": a concise, natural, exam-ready answer.',
      '- "hint": a brief memory cue (or "" if none).',
      '- "cardType": one of "concept", "definition", "formula", or "qa".',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await generateContentWithRetry(
      ai,
      {
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                front: { type: Type.STRING },
                back: { type: Type.STRING },
                hint: { type: Type.STRING },
                cardType: { type: Type.STRING },
              },
              required: ['front', 'back', 'hint', 'cardType'],
            },
          },
        },
      },
      'generating flashcards'
    );

    const rawText = extractResponseText(response, 'generating flashcards');
    const cards = parseAiJsonResponse(rawText, flashcardListSchema, 'generating flashcards');
    const seen = new Set<string>();
    return cards.filter((c) => {
      const k = c.front.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  } catch (error) {
    throw formatAiError(error);
  }
}

const conceptMapSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string().min(1),
      label: z.string().min(1),
      kind: z.enum(['core', 'subtopic', 'formula', 'application', 'prerequisite']).catch('subtopic'),
      summary: z.string().default(''),
    })
  ),
  edges: z.array(
    z.object({
      from: z.string().min(1),
      to: z.string().min(1),
      relation: z.string().min(1),
      isAiInferred: z.boolean().default(true),
    })
  ),
});

export async function generateConceptMap(params: {
  subjectName: string;
  unitTitle: string;
  topicTitle: string;
  subtopics: string[];
  siblingTopics: string[];
}) {
  try {
    const ai = getAiClient();
    const prompt = [
      HUMAN_TEACHER_PERSONA,
      `Build a clear Concept Map for "${params.topicTitle}" (${params.subjectName} — ${params.unitTitle}).`,
      params.subtopics.length ? `Official syllabus subtopics: ${params.subtopics.join(', ')}` : '',
      params.siblingTopics.length
        ? `Related unit topics: ${params.siblingTopics.slice(0, 10).join(', ')}`
        : '',
      'Return 6 to 10 focused nodes and clean directed edges showing how subtopics, prerequisites, formulas/methods, and real applications connect.',
      'Set "isAiInferred": false ONLY when the link directly reflects the listed syllabus subtopics; set "isAiInferred": true for conceptual connections you added for clarity.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await generateContentWithRetry(
      ai,
      {
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              nodes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    kind: { type: Type.STRING },
                    summary: { type: Type.STRING },
                  },
                  required: ['id', 'label', 'kind', 'summary'],
                },
              },
              edges: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    from: { type: Type.STRING },
                    to: { type: Type.STRING },
                    relation: { type: Type.STRING },
                    isAiInferred: { type: Type.BOOLEAN },
                  },
                  required: ['from', 'to', 'relation', 'isAiInferred'],
                },
              },
            },
            required: ['nodes', 'edges'],
          },
        },
      },
      'generating concept map'
    );

    const rawText = extractResponseText(response, 'generating concept map');
    const parsed = parseAiJsonResponse(rawText, conceptMapSchema, 'generating concept map');
    return {
      ...parsed,
      generatedAt: new Date().toISOString(),
    };
  } catch (error) {
    throw formatAiError(error);
  }
}

const nextStudySchema = z.object({
  advice: z.string().min(1),
});

export async function generateNaturalNextStudyAdvice(params: {
  studentName: string;
  contextSnapshot: Record<string, unknown>;
}): Promise<string> {
  try {
    const ai = getAiClient();
    const prompt = [
      HUMAN_TEACHER_PERSONA,
      `You are mentoring ${params.studentName || 'this student'} on what to focus on right now.`,
      'Using ONLY the verified study telemetry JSON below, write 2 to 4 warm, direct, grounded sentences advising what to study next and why.',
      'Reference exact topic names, exam countdowns, or mistake/flashcard counts from the JSON. Do NOT invent any scores or dates.',
      `Telemetry:\n${JSON.stringify(params.contextSnapshot)}`,
    ].join('\n\n');

    const response = await generateContentWithRetry(
      ai,
      {
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              advice: { type: Type.STRING },
            },
            required: ['advice'],
          },
        },
      },
      'personalizing your next study step'
    );

    const rawText = extractResponseText(response, 'personalizing your next study step');
    const parsed = parseAiJsonResponse(
      rawText,
      nextStudySchema,
      'personalizing your next study step'
    );
    return parsed.advice.trim();
  } catch (error) {
    throw formatAiError(error);
  }
}

const extractedPaperSchema = z.object({
  extractedText: z.string().default(''),
  examYear: z.string().default(''),
  examSession: z.string().default(''),
  institutionName: z.string().default(''),
  totalMarks: z.number().int().nullable().optional(),
  durationMinutes: z.number().int().nullable().optional(),
  patternSummary: z.string().default(''),
  detectedSections: z
    .array(
      z.object({
        name: z.string().min(1),
        questionType: z.string().default('short_answer'),
        totalQuestions: z.number().int().min(1),
        attemptRequired: z.number().int().min(1),
        marksPerQuestion: z.number().int().min(1),
        instructions: z.string().default(''),
      })
    )
    .default([]),
  questions: z
    .array(
      z.object({
        sectionName: z.string().default('Section A'),
        questionNumber: z.string().default('1'),
        questionText: z.string().min(1),
        subQuestions: z.array(z.string()).default([]),
        marks: z.number().int().min(1).catch(2),
        questionType: z
          .enum(['mcq', 'true_false', 'short_answer', 'long_answer', 'numerical', 'programming', 'fill_blank'])
          .catch('short_answer'),
        difficulty: z.enum(['easy', 'medium', 'hard']).catch('medium'),
        originLabel: z.enum(['extracted', 'ai_inferred']).catch('extracted'),
        confidenceNote: z.string().default(''),
        suggestedUnitTitle: z.string().default(''),
      })
    )
    .default([]),
});

export async function extractPreviousPaperQuestions(params: {
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  fileName: string;
  subjectName?: string;
  unitTitles?: string[];
}) {
  try {
    const ai = getAiClient();
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (params.fileBase64 && params.mimeType) {
      parts.push({
        inlineData: { mimeType: params.mimeType, data: params.fileBase64 },
      });
    }

    const safeRawText = truncateTextInput(params.rawText, MAX_SYLLABUS_TEXT_CHARS);
    const prompt = [
      'You are an academic exam paper parser.',
      'Extract exact questions, sections, marks, instructions, exam year, and duration from the uploaded previous examination paper.',
      params.subjectName ? `Subject hint: ${params.subjectName}` : '',
      params.unitTitles?.length ? `Known syllabus units: ${params.unitTitles.join('; ')}` : '',
      'CRITICAL RULES:',
      '1. Never invent questions, marks, or years not visible in the document. If a year or mark is unclear, leave examYear empty or mark originLabel as "ai_inferred" with a clear confidenceNote.',
      '2. Preserve exact question numbering and sub-questions ((a), (b), OR choices).',
      '3. Detect section pattern rules into detectedSections (name, questionType, totalQuestions, attemptRequired, marksPerQuestion, instructions).',
      '4. If unreadable or blank, return an empty questions array.',
      safeRawText ? `\nPaper text (${params.fileName}):\n${safeRawText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    parts.push({ text: prompt });

    const response = await generateContentWithRetry(
      ai,
      {
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              extractedText: { type: Type.STRING },
              examYear: { type: Type.STRING },
              examSession: { type: Type.STRING },
              institutionName: { type: Type.STRING },
              totalMarks: { type: Type.INTEGER, nullable: true },
              durationMinutes: { type: Type.INTEGER, nullable: true },
              patternSummary: { type: Type.STRING },
              detectedSections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    questionType: { type: Type.STRING },
                    totalQuestions: { type: Type.INTEGER },
                    attemptRequired: { type: Type.INTEGER },
                    marksPerQuestion: { type: Type.INTEGER },
                    instructions: { type: Type.STRING },
                  },
                  required: ['name', 'questionType', 'totalQuestions', 'attemptRequired', 'marksPerQuestion'],
                },
              },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sectionName: { type: Type.STRING },
                    questionNumber: { type: Type.STRING },
                    questionText: { type: Type.STRING },
                    subQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
                    marks: { type: Type.INTEGER },
                    questionType: { type: Type.STRING },
                    difficulty: { type: Type.STRING },
                    originLabel: { type: Type.STRING },
                    confidenceNote: { type: Type.STRING },
                    suggestedUnitTitle: { type: Type.STRING },
                  },
                  required: ['sectionName', 'questionNumber', 'questionText', 'marks', 'questionType', 'difficulty', 'originLabel'],
                },
              },
            },
            required: ['extractedText', 'questions'],
          },
        },
      },
      'extracting previous paper questions'
    );

    const rawText = extractResponseText(response, 'extracting previous paper questions');
    return parseAiJsonResponse(rawText, extractedPaperSchema, 'extracting previous paper questions');
  } catch (error) {
    throw formatAiError(error);
  }
}

const sectionedExamSchema = z.array(
  z.object({
    sectionId: z.string().min(1),
    questionType: z.string(),
    difficulty: z.string(),
    marks: z.number().int(),
    questionText: z.string().min(1),
    options: z.array(z.string()).default([]),
    correctAnswer: z.string().default(''),
    explanation: z.string().default(''),
    markingCriteria: z.string().default(''),
  })
);

export async function generateSectionedExamQuestions(params: {
  subjectName: string;
  topicTitles: string[];
  sections: Array<{
    id: string;
    name: string;
    questionType: string;
    difficulty: string;
    totalQuestions: number;
    marksPerQuestion: number;
  }>;
}) {
  try {
    const ai = getAiClient();
    const prompt = [
      HUMAN_TEACHER_PERSONA,
      `Generate a structured mock examination paper for Subject: ${params.subjectName}.`,
      params.topicTitles.length ? `Syllabus topics to cover evenly: ${params.topicTitles.join('; ')}` : '',
      `Generate questions strictly matching these sections:\n${JSON.stringify(params.sections)}`,
      'Rules:',
      '- Output exact sectionId, marks, and questionType matching each section.',
      '- For mcq: exactly 4 plausible options and exact matching option text in correctAnswer.',
      '- For true_false: options ["True", "False"].',
      '- For descriptive/numerical/programming: options [], clear model answer in correctAnswer, and concise rubric points in markingCriteria.',
      '- Ensure all questions are unique and clearly labeled as practice simulation questions.',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await generateContentWithRetry(
      ai,
      {
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sectionId: { type: Type.STRING },
                questionType: { type: Type.STRING },
                difficulty: { type: Type.STRING },
                marks: { type: Type.INTEGER },
                questionText: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctAnswer: { type: Type.STRING },
                explanation: { type: Type.STRING },
                markingCriteria: { type: Type.STRING },
              },
              required: ['sectionId', 'questionType', 'difficulty', 'marks', 'questionText', 'options', 'correctAnswer', 'explanation'],
            },
          },
        },
      },
      'generating sectioned mock examination'
    );

    const rawText = extractResponseText(response, 'generating sectioned mock examination');
    return parseAiJsonResponse(rawText, sectionedExamSchema, 'generating sectioned mock examination');
  } catch (error) {
    throw formatAiError(error);
  }
}


