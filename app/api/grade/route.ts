import { NextRequest, NextResponse } from "next/server";
import { gradeWithRubricFallback } from "@/lib/fallback-grader";
import {
  generateHelperResponse,
  gradeUserAnswer,
  resolveApiKey,
} from "@/lib/gemini";
import type { InterviewQuestion } from "@/lib/types";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  let body: {
    action?: "grade" | "hint" | "clarify" | "follow-up";
    videoTitle?: string;
    question?: InterviewQuestion;
    userAnswer?: string;
    model?: string;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const question = body.question;
  if (!question || !question.question) {
    return NextResponse.json(
      { error: "Missing question context." },
      { status: 400 }
    );
  }

  const action = body.action ?? "grade";
  const videoTitle = body.videoTitle || "YouTube Video";
  const apiKey = resolveApiKey(request.headers.get("x-gemini-api-key"));

  if (action === "hint" || action === "clarify" || action === "follow-up") {
    if (!apiKey) {
      const fallbackText =
        action === "hint"
          ? question.hint
          : action === "clarify"
          ? `In your own words, explain: ${question.question}`
          : `Can you share a concrete example from "${question.topic}" and explain a key trade-off?`;
      return NextResponse.json({ text: fallbackText, source: "fallback" });
    }

    try {
      const text = await generateHelperResponse({
        apiKey,
        model: body.model,
        action,
        question,
        videoTitle,
      });
      return NextResponse.json({ text, source: "gemini" });
    } catch {
      const fallbackText =
        action === "hint"
          ? question.hint
          : action === "clarify"
          ? `In simpler terms: ${question.question}`
          : `How would you apply "${question.topic}" in a real-world scenario?`;
      return NextResponse.json({ text: fallbackText, source: "fallback" });
    }
  }

  const userAnswer = (body.userAnswer ?? "").trim();
  if (!userAnswer) {
    return NextResponse.json(
      { error: "Please write an answer before submitting." },
      { status: 400 }
    );
  }

  if (!apiKey) {
    return NextResponse.json(gradeWithRubricFallback(question, userAnswer));
  }

  try {
    const grade = await gradeUserAnswer({
      apiKey,
      model: body.model,
      question,
      userAnswer,
      videoTitle,
    });
    return NextResponse.json(grade);
  } catch {
    return NextResponse.json(gradeWithRubricFallback(question, userAnswer));
  }
}
