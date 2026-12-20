import type { GradeResult, InterviewQuestion } from "./types";

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "when", "what",
  "where", "which", "while", "about", "because", "would", "could", "should",
  "have", "has", "had", "been", "being", "will", "their", "there", "these",
  "those", "then", "than", "also", "more", "most", "some", "such", "only",
  "over", "under", "very", "just", "like", "make", "used", "using", "each",
  "both", "does", "done", "your", "they", "them", "were", "are", "was", "not",
]);

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
  );
}

/**
 * Deterministic rubric-based fallback grader used only if Gemini API fails
 * mid-interview, keeping the session smooth and uninterrupted.
 */
export function gradeWithRubricFallback(
  question: InterviewQuestion,
  userAnswer: string
): GradeResult {
  const answerTokens = tokenize(userAnswer);
  const wordCount = userAnswer.trim().split(/\s+/).filter(Boolean).length;

  const matchedPoints: string[] = [];
  const missedPoints: string[] = [];

  for (const point of question.keyPoints) {
    const pointTokens = Array.from(tokenize(point));
    if (pointTokens.length === 0) continue;
    const overlap = pointTokens.filter((t) => answerTokens.has(t)).length;
    const ratio = overlap / pointTokens.length;
    if (ratio >= 0.3) {
      matchedPoints.push(point);
    } else {
      missedPoints.push(point);
    }
  }

  const totalPoints = Math.max(1, question.keyPoints.length);
  const coverage = matchedPoints.length / totalPoints;
  const depthBonus = wordCount >= 35 ? 1.5 : wordCount >= 18 ? 0.8 : 0;
  const rawScore = Math.round(Math.min(10, Math.max(1, coverage * 8 + depthBonus)));

  const strengths =
    matchedPoints.length > 0
      ? matchedPoints.slice(0, 2).map((p) => `Covered: ${p}`)
      : ["Attempted the question directly."];

  const improvements =
    missedPoints.length > 0
      ? missedPoints.slice(0, 3).map((p) => `Consider addressing: ${p}`)
      : ["Add a concrete example from the video or your own experience to make it stronger."];

  const verdict =
    rawScore >= 8
      ? "Strong answer covering the key concepts."
      : rawScore >= 5
      ? "Solid foundation with a few missing details."
      : "Needs more depth on the core points from the video.";

  return {
    score: rawScore,
    verdict,
    strengths,
    improvements,
    source: "rubric",
  };
}
