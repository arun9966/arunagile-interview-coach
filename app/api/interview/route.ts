import { NextRequest, NextResponse } from "next/server";
import {
  GeminiApiError,
  generateInterviewPlan,
  resolveApiKey,
} from "@/lib/gemini";
import type { Difficulty } from "@/lib/types";
import { formatOffsetParam, normalizeYouTubeUrl } from "@/lib/youtube";

export const maxDuration = 60;

const ALLOWED_DIFFICULTIES = new Set<Difficulty>([
  "mixed",
  "beginner",
  "intermediate",
  "advanced",
]);

export async function POST(request: NextRequest) {
  let body: {
    url?: string;
    transcript?: string;
    numQuestions?: number;
    difficulty?: string;
    focus?: string;
    startOffset?: string;
    endOffset?: string;
    fps?: number;
    model?: string;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body.", code: "INVALID_JSON" },
      { status: 400 }
    );
  }

  const apiKey = resolveApiKey(request.headers.get("x-gemini-api-key"));
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "No Gemini API key configured. Add GEMINI_API_KEY in Vercel Environment Variables or enter your own key in Settings.",
        code: "MISSING_API_KEY",
      },
      { status: 401 }
    );
  }

  const rawUrl = (body.url ?? "").trim();
  const transcript = (body.transcript ?? "").trim();

  if (!rawUrl && !transcript) {
    return NextResponse.json(
      {
        error: "Please provide a YouTube video link or paste a video transcript.",
        code: "MISSING_INPUT",
      },
      { status: 400 }
    );
  }

  let videoId: string | null = null;
  let canonicalUrl: string | null = null;
  if (rawUrl) {
    const normalized = normalizeYouTubeUrl(rawUrl);
    if (!normalized) {
      return NextResponse.json(
        {
          error:
            "That doesn't look like a valid YouTube link. Try a watch, youtu.be, shorts, or live URL.",
          code: "INVALID_URL",
        },
        { status: 400 }
      );
    }
    videoId = normalized.videoId;
    canonicalUrl = normalized.canonicalUrl;
  }

  const rawCount = Number(body.numQuestions ?? 6);
  const numQuestions = Number.isFinite(rawCount)
    ? Math.max(2, Math.min(12, Math.round(rawCount)))
    : 6;

  const rawDifficulty = String(body.difficulty ?? "mixed").toLowerCase() as Difficulty;
  const difficulty: Difficulty = ALLOWED_DIFFICULTIES.has(rawDifficulty)
    ? rawDifficulty
    : "mixed";

  const startOffset = formatOffsetParam(body.startOffset);
  const endOffset = formatOffsetParam(body.endOffset);
  const fps =
    typeof body.fps === "number" && body.fps > 0 && body.fps <= 2
      ? body.fps
      : null;

  try {
    const plan = await generateInterviewPlan({
      apiKey,
      model: body.model,
      videoId,
      canonicalUrl,
      transcript: transcript || null,
      numQuestions,
      difficulty,
      focus: body.focus,
      startOffset,
      endOffset,
      fps,
    });
    return NextResponse.json(plan);
  } catch (err) {
    if (err instanceof GeminiApiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to analyze video.",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
