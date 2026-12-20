import type {
  Difficulty,
  GradeResult,
  InterviewPlan,
  InterviewQuestion,
  QuestionDifficulty,
} from "./types";

export const DEFAULT_GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

const GEMINI_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/models";

export class GeminiApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = "GEMINI_ERROR") {
    super(message);
    this.name = "GeminiApiError";
    this.status = status;
    this.code = code;
  }
}

export function resolveApiKey(requestHeaderKey?: string | null): string | null {
  const clientKey = requestHeaderKey?.trim();
  if (clientKey) return clientKey;
  const envKey = process.env.GEMINI_API_KEY?.trim();
  return envKey || null;
}

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

async function generateJson<T>(
  apiKey: string,
  model: string,
  parts: Array<Record<string, unknown>>,
  temperature = 0.4
): Promise<T> {
  const endpoint = `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature,
        },
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new GeminiApiError(
        "Gemini API timed out while analyzing this video. Try a shorter time range (Start / End) or fewer questions.",
        504,
        "TIMEOUT"
      );
    }
    throw new GeminiApiError(
      `Network error contacting Gemini API: ${err instanceof Error ? err.message : "Unknown error"}`,
      502,
      "NETWORK_ERROR"
    );
  } finally {
    clearTimeout(timeout);
  }

  const rawText = await response.text();
  if (!response.ok) {
    let message = rawText;
    let reason = "";
    try {
      const parsed = JSON.parse(rawText);
      message = parsed?.error?.message || rawText;
      reason = parsed?.error?.details?.[0]?.reason || "";
    } catch {
      // Keep rawText
    }
    if (response.status === 400 && reason === "API_KEY_INVALID") {
      throw new GeminiApiError(
        "Your Gemini API key was rejected (API_KEY_INVALID). Double-check the key in Settings or Vercel Environment Variables.",
        401,
        "INVALID_KEY"
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new GeminiApiError(
        `Gemini API authentication failed: ${message}`,
        response.status,
        "AUTH_ERROR"
      );
    }
    if (response.status === 429) {
      throw new GeminiApiError(
        "Gemini API rate limit reached. Wait a moment and try again.",
        429,
        "RATE_LIMITED"
      );
    }
    if (response.status === 503) {
      throw new GeminiApiError(
        "Gemini API is temporarily busy. Please retry in a few seconds.",
        503,
        "SERVICE_UNAVAILABLE"
      );
    }
    throw new GeminiApiError(
      `Gemini API error (${response.status}): ${message.slice(0, 260)}`,
      response.status,
      "API_ERROR"
    );
  }

  let data: {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    promptFeedback?: { blockReason?: string };
  };
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new GeminiApiError("Invalid JSON response from Gemini API.", 502, "BAD_RESPONSE");
  }

  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("")
    .trim();

  if (!text) {
    const reason = data.promptFeedback?.blockReason || "no content returned";
    throw new GeminiApiError(
      `Gemini could not analyze this video (${reason}). Make sure the YouTube video is public, or paste its transcript instead.`,
      422,
      "EMPTY_RESPONSE"
    );
  }

  try {
    return JSON.parse(stripCodeFences(text)) as T;
  } catch {
    throw new GeminiApiError(
      "Gemini returned malformed JSON for the interview pack. Please try again.",
      502,
      "PARSE_ERROR"
    );
  }
}

function normalizeDifficulty(value: unknown): QuestionDifficulty {
  const lower = String(value ?? "").toLowerCase();
  if (lower.includes("begin") || lower.includes("easy")) return "beginner";
  if (lower.includes("adv") || lower.includes("hard")) return "advanced";
  return "intermediate";
}

interface RawPlanResponse {
  video_title?: string;
  summary?: string;
  key_topics?: string[];
  questions?: Array<{
    id?: number;
    difficulty?: string;
    topic?: string;
    timestamp?: string;
    question?: string;
    hint?: string;
    ideal_answer?: string;
    key_points?: string[];
  }>;
}

export async function generateInterviewPlan(options: {
  apiKey: string;
  model?: string;
  videoId: string | null;
  canonicalUrl: string | null;
  transcript?: string | null;
  numQuestions: number;
  difficulty: Difficulty;
  focus?: string | null;
  startOffset?: string | null;
  endOffset?: string | null;
  fps?: number | null;
}): Promise<InterviewPlan> {
  const model = options.model?.trim() || DEFAULT_GEMINI_MODEL;
  const focusLine = options.focus?.trim()
    ? `- Focus specifically on: ${options.focus.trim()}\n`
    : "";
  const difficultyRule =
    options.difficulty === "mixed"
      ? "Progress smoothly from beginner to intermediate to advanced."
      : `Target ${options.difficulty} difficulty for every question.`;

  const sourceHint = options.transcript
    ? "Read the provided video transcript carefully"
    : "Watch and listen carefully to the provided YouTube video (including slides, diagrams, code, or demos on screen)";

  const prompt = `${sourceHint} and generate an interactive mock interview pack strictly grounded in its content.

Requirements:
- Generate exactly ${options.numQuestions} distinct, realistic interview questions.
- ${difficultyRule}
${focusLine}- Mix conceptual understanding, practical application, and scenario/trade-off questions.
- Do not invent facts outside the video content.
- Include accurate MM:SS timestamps referencing where each answer is covered (use "00:00" if a transcript lacks timestamps).

Return ONLY valid JSON matching this exact schema:
{
  "video_title": "concise title or topic of the video",
  "summary": "2-3 sentence overview of what the video covers",
  "key_topics": ["topic 1", "topic 2", "topic 3", "topic 4"],
  "questions": [
    {
      "id": 1,
      "difficulty": "beginner | intermediate | advanced",
      "topic": "2-4 word topic label",
      "timestamp": "MM:SS",
      "question": "clear, interview-style question",
      "hint": "1 sentence nudge without giving away the answer",
      "ideal_answer": "concise, interview-ready model answer grounded in the video",
      "key_points": ["required concept 1", "required concept 2", "required concept 3"]
    }
  ]
}`;

  const parts: Array<Record<string, unknown>> = [];
  if (options.canonicalUrl && !options.transcript) {
    const videoPart: Record<string, unknown> = {
      file_data: {
        file_uri: options.canonicalUrl,
      },
    };
    const meta: Record<string, unknown> = {};
    if (options.startOffset) meta.start_offset = options.startOffset;
    if (options.endOffset) meta.end_offset = options.endOffset;
    if (options.fps && options.fps > 0) meta.fps = options.fps;
    if (Object.keys(meta).length > 0) {
      videoPart.video_metadata = meta;
    }
    parts.push(videoPart);
  }

  parts.push({
    text: options.transcript
      ? `${prompt}\n\nTRANSCRIPT:\n${options.transcript.slice(0, 80_000)}`
      : prompt,
  });

  const raw = await generateJson<RawPlanResponse>(options.apiKey, model, parts, 0.4);
  const questions: InterviewQuestion[] = (raw.questions ?? [])
    .filter((q) => q && typeof q.question === "string" && q.question.trim().length > 0)
    .map((q, idx) => ({
      id: typeof q.id === "number" ? q.id : idx + 1,
      difficulty: normalizeDifficulty(q.difficulty),
      topic: String(q.topic || `Topic ${idx + 1}`).trim(),
      timestamp: String(q.timestamp || "00:00").trim(),
      question: String(q.question).trim(),
      hint: String(q.hint || "Think back to the core example explained in this section.").trim(),
      idealAnswer: String(q.ideal_answer || "").trim(),
      keyPoints: Array.isArray(q.key_points)
        ? q.key_points.map((p) => String(p).trim()).filter(Boolean)
        : [],
    }));

  if (questions.length === 0) {
    throw new GeminiApiError(
      "Could not generate interview questions from this video. Ensure it is public with spoken content, or paste its transcript.",
      422,
      "NO_QUESTIONS"
    );
  }

  return {
    source: options.transcript ? "gemini-transcript" : "gemini-video",
    model,
    videoId: options.videoId,
    videoUrl: options.canonicalUrl,
    videoTitle: String(raw.video_title || "YouTube Interview Session").trim(),
    summary: String(raw.summary || "").trim(),
    keyTopics: Array.isArray(raw.key_topics)
      ? raw.key_topics.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
      : [],
    questions,
  };
}

export async function gradeUserAnswer(options: {
  apiKey: string;
  model?: string;
  question: InterviewQuestion;
  userAnswer: string;
  videoTitle: string;
}): Promise<GradeResult> {
  const model = options.model?.trim() || DEFAULT_GEMINI_MODEL;
  const prompt = `You are an encouraging yet rigorous interviewer grading a candidate's answer for a mock interview based on the video "${options.videoTitle}".

Question (${options.question.difficulty} — ${options.question.topic}, timestamp ${options.question.timestamp}):
${options.question.question}

Reference Model Answer:
${options.question.idealAnswer}

Required Key Points:
${options.question.keyPoints.map((p) => `- ${p}`).join("\n")}

Candidate's Answer:
${options.userAnswer}

Grade fairly from 0 to 10 (integer).
Return ONLY valid JSON matching this schema:
{
  "score": 0,
  "verdict": "one crisp sentence summarizing performance",
  "strengths": ["1-2 concrete bullets of what the candidate got right"],
  "improvements": ["1-3 specific, constructive bullets of missing points or inaccuracies"],
  "follow_up_question": "one short probing follow-up question to deepen understanding"
}`;

  const raw = await generateJson<{
    score?: number;
    verdict?: string;
    strengths?: string[];
    improvements?: string[];
    follow_up_question?: string;
  }>(options.apiKey, model, [{ text: prompt }], 0.2);

  const numericScore = Number(raw.score);
  const clampedScore = Number.isFinite(numericScore)
    ? Math.max(0, Math.min(10, Math.round(numericScore)))
    : 5;

  return {
    score: clampedScore,
    verdict: String(raw.verdict || "Evaluated against the video's key points.").trim(),
    strengths: Array.isArray(raw.strengths) && raw.strengths.length > 0
      ? raw.strengths.map((s) => String(s).trim()).filter(Boolean)
      : ["Addressed the question prompt."],
    improvements: Array.isArray(raw.improvements) && raw.improvements.length > 0
      ? raw.improvements.map((s) => String(s).trim()).filter(Boolean)
      : ["Tie your explanation back to a specific example for extra clarity."],
    followUpQuestion: raw.follow_up_question
      ? String(raw.follow_up_question).trim()
      : undefined,
    source: "gemini",
  };
}

export async function generateHelperResponse(options: {
  apiKey: string;
  model?: string;
  action: "hint" | "clarify" | "follow-up";
  question: InterviewQuestion;
  videoTitle: string;
}): Promise<string> {
  const model = options.model?.trim() || DEFAULT_GEMINI_MODEL;
  const instruction =
    options.action === "hint"
      ? "Give a concise 1-2 sentence hint that nudges the candidate toward the right concept without revealing the full answer."
      : options.action === "clarify"
      ? "Rephrase the interview question clearly in plain language without giving away the answer."
      : "Ask one sharp, probing follow-up interview question related to the same concept and video.";

  const prompt = `Video: "${options.videoTitle}"
Original Question (${options.question.topic}): ${options.question.question}
Ideal Answer context (do NOT reveal directly): ${options.question.idealAnswer}

Task: ${instruction}

Return ONLY valid JSON: { "text": "..." }`;

  const raw = await generateJson<{ text?: string }>(
    options.apiKey,
    model,
    [{ text: prompt }],
    0.5
  );
  return String(raw.text || options.question.hint).trim();
}
