"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChatMessage,
  Difficulty,
  GradeResult,
  InterviewPlan,
  InterviewQuestion,
  QuestionAttempt,
} from "@/lib/types";
import {
  extractVideoId,
  getEmbedUrl,
  getThumbnailUrl,
  getTimestampLink,
  parseTimestampToSeconds,
} from "@/lib/youtube";

type ViewMode = "setup" | "interview" | "summary";

const FOCUS_PRESETS = [
  "Agile & Scrum",
  "System Design",
  "Frontend",
  "Backend APIs",
  "Leadership",
];

const SESSION_KEY_STORAGE = "arunagile_gemini_key";

function uid(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function scoreTone(score: number): "good" | "warn" | "bad" {
  if (score >= 8) return "good";
  if (score >= 5) return "warn";
  return "bad";
}

function buildMarkdownReport(plan: InterviewPlan, attempts: QuestionAttempt[]) {
  const graded = attempts.filter((a) => !a.skipped && a.grade);
  const avg =
    graded.length > 0
      ? (graded.reduce((sum, a) => sum + (a.grade?.score ?? 0), 0) / graded.length).toFixed(1)
      : "N/A";

  const lines: string[] = [
    `# ArunAgile Interview Report: ${plan.videoTitle}`,
    "",
    plan.videoUrl ? `- **Video:** ${plan.videoUrl}` : "",
    `- **Score:** ${avg} / 10 (${graded.length} answered, ${attempts.length - graded.length} skipped)`,
    plan.summary ? `- **Summary:** ${plan.summary}` : "",
    "",
    "## Scorecard",
    "",
    "| # | Topic | Difficulty | Score | Timestamp |",
    "|---|-------|------------|-------|-----------|",
    ...attempts.map((a, i) => {
      const scoreLabel = a.skipped ? "Skipped" : `${a.grade?.score ?? 0} / 10`;
      return `| ${i + 1} | ${a.topic} | ${a.difficulty} | ${scoreLabel} | ${a.timestamp} |`;
    }),
    "",
    "## Detailed Q&A",
    "",
  ];

  attempts.forEach((a, i) => {
    lines.push(`### Q${i + 1}: ${a.question}`);
    lines.push(`- **Topic:** ${a.topic} (${a.difficulty}, \`${a.timestamp}\`)`);
    lines.push(`- **Your Answer:** ${a.skipped ? "_Skipped_" : a.userAnswer}`);
    if (a.grade) {
      lines.push(`- **Score:** ${a.grade.score} / 10 — ${a.grade.verdict}`);
      lines.push(`- **Strengths:** ${a.grade.strengths.join("; ")}`);
      lines.push(`- **Improvements:** ${a.grade.improvements.join("; ")}`);
    }
    lines.push(`- **Ideal Answer:** ${a.idealAnswer}`);
    lines.push("");
  });

  return lines.filter((line) => line !== undefined).join("\n");
}

export default function InterviewApp() {
  // Server config + optional user key (sessionStorage only)
  const [serverKeyConfigured, setServerKeyConfigured] = useState<boolean | null>(null);
  const [defaultModel, setDefaultModel] = useState("gemini-3.5-flash-lite");
  const [customKey, setCustomKey] = useState("");
  const [keyDraft, setKeyDraft] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  // Setup state
  const [urlInput, setUrlInput] = useState("");
  const [transcript, setTranscript] = useState("");
  const [showTranscript, setShowTranscript] = useState(false);
  const [numQuestions, setNumQuestions] = useState(6);
  const [difficulty, setDifficulty] = useState<Difficulty>("mixed");
  const [focus, setFocus] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [startOffset, setStartOffset] = useState("");
  const [endOffset, setEndOffset] = useState("");
  const [setupError, setSetupError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  // Session state
  const [view, setView] = useState<ViewMode>("setup");
  const [plan, setPlan] = useState<InterviewPlan | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [attempts, setAttempts] = useState<QuestionAttempt[]>([]);
  const [answerDraft, setAnswerDraft] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [embedStart, setEmbedStart] = useState<{ seconds: number; nonce: number }>({
    seconds: 0,
    nonce: 0,
  });

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const previewVideoId = useMemo(() => extractVideoId(urlInput), [urlInput]);
  const hasApiKey = Boolean(serverKeyConfigured || customKey.trim());
  const currentQuestion: InterviewQuestion | null =
    plan && currentIndex < plan.questions.length ? plan.questions[currentIndex] : null;

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(SESSION_KEY_STORAGE);
      if (saved) setCustomKey(saved);
    } catch {
      // sessionStorage may be blocked
    }

    fetch("/api/config")
      .then((res) => res.json())
      .then((data) => {
        setServerKeyConfigured(Boolean(data?.serverKeyConfigured));
        if (typeof data?.model === "string" && data.model) {
          setDefaultModel(data.model);
        }
      })
      .catch(() => setServerKeyConfigured(false));
  }, []);

  useEffect(() => {
    if (view === "interview") {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isBusy, view]);

  const gradedAttempts = useMemo(
    () => attempts.filter((a) => !a.skipped && a.grade),
    [attempts]
  );

  const averageScore = useMemo(() => {
    if (gradedAttempts.length === 0) return null;
    const total = gradedAttempts.reduce((sum, a) => sum + (a.grade?.score ?? 0), 0);
    return Number((total / gradedAttempts.length).toFixed(1));
  }, [gradedAttempts]);

  function authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (customKey.trim()) headers["x-gemini-api-key"] = customKey.trim();
    return headers;
  }

  function startSessionWithPlan(nextPlan: InterviewPlan) {
    setPlan(nextPlan);
    setAttempts([]);
    setCurrentIndex(0);
    setAnswerDraft("");
    setEmbedStart({ seconds: 0, nonce: Date.now() });

    const first = nextPlan.questions[0];
    setMessages([
      {
        id: uid("intro"),
        role: "assistant",
        kind: "intro",
        text:
          nextPlan.summary ||
          `I analyzed "${nextPlan.videoTitle}" and prepared ${nextPlan.questions.length} interview questions. Answer each one in your own words — I'll grade it instantly and share the ideal answer with timestamps.`,
        keyTopics: nextPlan.keyTopics,
      },
      {
        id: uid("q"),
        role: "assistant",
        kind: "question",
        question: first,
        index: 0,
        total: nextPlan.questions.length,
      },
    ]);
    setView("interview");
    setTimeout(() => textareaRef.current?.focus(), 120);
  }

  async function handleStart(e?: React.FormEvent, overrides?: { difficulty?: Difficulty; focus?: string }) {
    if (e) e.preventDefault();
    setSetupError(null);

    const trimmedUrl = urlInput.trim();
    const trimmedTranscript = transcript.trim();

    if (!trimmedUrl && !trimmedTranscript) {
      setSetupError("Paste a public YouTube link (or expand transcript mode to paste video text).");
      return;
    }

    if (trimmedUrl && !extractVideoId(trimmedUrl)) {
      setSetupError("Please enter a valid YouTube link (watch?v=, youtu.be/, shorts/, or live/).");
      return;
    }

    if (!hasApiKey) {
      setKeyDraft(customKey);
      setShowSettings(true);
      setSetupError("Add a Gemini API key in Settings (or configure GEMINI_API_KEY on Vercel) to start.");
      return;
    }

    setIsAnalyzing(true);
    try {
      const response = await fetch("/api/interview", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          url: trimmedUrl || undefined,
          transcript: trimmedTranscript || undefined,
          numQuestions,
          difficulty: overrides?.difficulty ?? difficulty,
          focus: (overrides?.focus ?? focus).trim() || undefined,
          startOffset: startOffset.trim() || undefined,
          endOffset: endOffset.trim() || undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data?.code === "MISSING_API_KEY" || data?.code === "INVALID_KEY") {
          setKeyDraft(customKey);
          setShowSettings(true);
        }
        throw new Error(data?.error || "Could not analyze this YouTube video.");
      }
      startSessionWithPlan(data as InterviewPlan);
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : "Something went wrong while analyzing the video.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  function advanceOrFinish(nextIndex: number, currentPlan: InterviewPlan) {
    if (nextIndex >= currentPlan.questions.length) {
      setCurrentIndex(nextIndex);
      setTimeout(() => setView("summary"), 600);
      return;
    }
    const nextQ = currentPlan.questions[nextIndex];
    setCurrentIndex(nextIndex);
    setMessages((prev) => [
      ...prev,
      {
        id: uid("q"),
        role: "assistant",
        kind: "question",
        question: nextQ,
        index: nextIndex,
        total: currentPlan.questions.length,
      },
    ]);
    setTimeout(() => textareaRef.current?.focus(), 80);
  }

  async function handleSubmitAnswer() {
    if (!plan || !currentQuestion || isBusy) return;
    const raw = answerDraft.trim();
    if (!raw) return;

    const lower = raw.toLowerCase();
    if (lower === "hint") {
      setAnswerDraft("");
      await handleHelperAction("hint");
      return;
    }
    if (lower === "skip") {
      setAnswerDraft("");
      handleSkip();
      return;
    }
    if (lower === "clarify" || lower === "repeat") {
      setAnswerDraft("");
      await handleHelperAction("clarify");
      return;
    }
    if (lower === "stop" || lower === "summary" || lower === "end") {
      setAnswerDraft("");
      setView("summary");
      return;
    }

    setAnswerDraft("");
    setIsBusy(true);
    setMessages((prev) => [
      ...prev,
      { id: uid("u"), role: "user", kind: "answer", text: raw },
    ]);

    try {
      const response = await fetch("/api/grade", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "grade",
          videoTitle: plan.videoTitle,
          question: currentQuestion,
          userAnswer: raw,
        }),
      });
      const grade: GradeResult = await response.json();
      if (!response.ok) {
        throw new Error("Could not grade your answer right now.");
      }

      const attempt: QuestionAttempt = {
        questionId: currentQuestion.id,
        topic: currentQuestion.topic,
        difficulty: currentQuestion.difficulty,
        timestamp: currentQuestion.timestamp,
        question: currentQuestion.question,
        userAnswer: raw,
        idealAnswer: currentQuestion.idealAnswer,
        skipped: false,
        grade,
      };
      setAttempts((prev) => [...prev, attempt]);
      setMessages((prev) => [
        ...prev,
        {
          id: uid("fb"),
          role: "assistant",
          kind: "feedback",
          question: currentQuestion,
          grade,
        },
      ]);
      advanceOrFinish(currentIndex + 1, plan);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: uid("err"),
          role: "assistant",
          kind: "error",
          text: err instanceof Error ? err.message : "Failed to evaluate answer. Please try again.",
        },
      ]);
    } finally {
      setIsBusy(false);
    }
  }

  async function handleHelperAction(action: "hint" | "clarify" | "follow-up") {
    if (!plan || !currentQuestion || isBusy) return;
    setIsBusy(true);
    const userLabel =
      action === "hint" ? "hint" : action === "clarify" ? "clarify" : "follow-up";
    setMessages((prev) => [
      ...prev,
      { id: uid("cmd"), role: "user", kind: "command", text: userLabel },
    ]);

    try {
      const response = await fetch("/api/grade", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action,
          videoTitle: plan.videoTitle,
          question: currentQuestion,
        }),
      });
      const data = await response.json();
      const label =
        action === "hint"
          ? "Hint"
          : action === "clarify"
          ? "Clarification"
          : "Follow-up";
      setMessages((prev) => [
        ...prev,
        {
          id: uid("help"),
          role: "assistant",
          kind: "helper",
          label,
          text: data?.text || currentQuestion.hint,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: uid("help"),
          role: "assistant",
          kind: "helper",
          label: "Hint",
          text: currentQuestion.hint,
        },
      ]);
    } finally {
      setIsBusy(false);
      textareaRef.current?.focus();
    }
  }

  function handleSkip() {
    if (!plan || !currentQuestion || isBusy) return;
    setMessages((prev) => [
      ...prev,
      { id: uid("cmd"), role: "user", kind: "command", text: "skip" },
      {
        id: uid("fb"),
        role: "assistant",
        kind: "feedback",
        question: currentQuestion,
        skipped: true,
        grade: {
          score: 0,
          verdict: "Question skipped — review the model answer below.",
          strengths: [],
          improvements: [],
          source: "rubric",
        },
      },
    ]);
    setAttempts((prev) => [
      ...prev,
      {
        questionId: currentQuestion.id,
        topic: currentQuestion.topic,
        difficulty: currentQuestion.difficulty,
        timestamp: currentQuestion.timestamp,
        question: currentQuestion.question,
        userAnswer: "",
        idealAnswer: currentQuestion.idealAnswer,
        skipped: true,
      },
    ]);
    advanceOrFinish(currentIndex + 1, plan);
  }

  function jumpToTimestamp(timestamp: string) {
    if (!plan?.videoId) return;
    const secs = parseTimestampToSeconds(timestamp);
    setEmbedStart({ seconds: secs, nonce: Date.now() });
    if (view === "summary") {
      window.open(getTimestampLink(plan.videoId, timestamp), "_blank", "noopener,noreferrer");
    }
  }

  function handleRetryMissed() {
    if (!plan) return;
    const missedIds = new Set(
      attempts
        .filter((a) => a.skipped || (a.grade && a.grade.score < 7))
        .map((a) => a.questionId)
    );
    const retryQuestions = plan.questions.filter((q) => missedIds.has(q.id));
    if (retryQuestions.length === 0) return;
    startSessionWithPlan({ ...plan, questions: retryQuestions });
  }

  function handleDownloadReport() {
    if (!plan) return;
    const md = buildMarkdownReport(plan, attempts);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `arunagile-interview-report-${plan.videoId || "session"}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function saveApiKey() {
    const trimmed = keyDraft.trim();
    setCustomKey(trimmed);
    try {
      if (trimmed) {
        window.sessionStorage.setItem(SESSION_KEY_STORAGE, trimmed);
      } else {
        window.sessionStorage.removeItem(SESSION_KEY_STORAGE);
      }
    } catch {
      // ignore storage errors
    }
    setShowSettings(false);
    setSetupError(null);
  }

  const allStrengths = useMemo(() => {
    const items: string[] = [];
    attempts.forEach((a) => {
      if (!a.skipped && a.grade) {
        a.grade.strengths.forEach((s) => {
          if (items.length < 5 && !items.includes(s)) items.push(s);
        });
      }
    });
    return items;
  }, [attempts]);

  const allImprovements = useMemo(() => {
    const items: string[] = [];
    attempts.forEach((a) => {
      if (a.skipped) {
        items.push(`Review "${a.topic}" (${a.timestamp})`);
      } else if (a.grade) {
        a.grade.improvements.forEach((s) => {
          if (items.length < 6 && !items.includes(s)) items.push(s);
        });
      }
    });
    return items;
  }, [attempts]);

  const missedCount = attempts.filter(
    (a) => a.skipped || (a.grade && a.grade.score < 7)
  ).length;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <button
            type="button"
            className="brand"
            onClick={() => setView("setup")}
          >
            <span className="brand-mark">A</span>
            <span>
              <div className="brand-title">ArunAgile</div>
              <div className="brand-sub">YouTube Interview Coach</div>
            </span>
          </button>

          <div className="topbar-actions">
            <span className="status-pill" title={`Model: ${defaultModel}`}>
              <span
                className={`status-dot ${
                  serverKeyConfigured === null
                    ? ""
                    : hasApiKey
                    ? "ready"
                    : "missing"
                }`}
              />
              {customKey.trim()
                ? "Using personal API key"
                : serverKeyConfigured
                ? "Gemini ready"
                : "API key needed"}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setKeyDraft(customKey);
                setShowSettings(true);
              }}
            >
              Settings
            </button>
          </div>
        </div>
      </header>

      <main className="shell">
        {view === "setup" && (
          <section className="setup-wrap">
            <div className="hero">
              <h1>Turn any YouTube video into a mock interview.</h1>
              <p>
                Paste a link and our AI interviewer watches the content, asks one
                question at a time, grades every answer with ideal model responses,
                and builds a timestamped scorecard.
              </p>
            </div>

            <form className="card setup-card" onSubmit={handleStart}>
              {setupError && (
                <div className="alert alert-error" role="alert">
                  {setupError}
                </div>
              )}

              {serverKeyConfigured === false && !customKey.trim() && !setupError && (
                <div className="alert alert-warn">
                  No server <code>GEMINI_API_KEY</code> detected yet. Click{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setKeyDraft(customKey);
                      setShowSettings(true);
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      textDecoration: "underline",
                      fontWeight: 600,
                      color: "inherit",
                    }}
                  >
                    Settings
                  </button>{" "}
                  to use your own Gemini key in this browser session.
                </div>
              )}

              <div className="field">
                <label htmlFor="youtube-url" className="field-label">
                  <span>YouTube Video Link</span>
                  <span className="field-hint">Public watch, youtu.be, shorts, or live URL</span>
                </label>
                <input
                  id="youtube-url"
                  type="url"
                  className="input url-input"
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    setSetupError(null);
                  }}
                />

                {previewVideoId && (
                  <div className="video-preview">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={getThumbnailUrl(previewVideoId)}
                      alt="YouTube video preview thumbnail"
                    />
                    <div className="video-preview-meta">
                      <div className="video-preview-title">Valid YouTube video detected</div>
                      <div className="video-preview-id">ID: {previewVideoId}</div>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid-3">
                <div className="field">
                  <label htmlFor="num-questions" className="field-label">
                    Questions
                  </label>
                  <select
                    id="num-questions"
                    className="select"
                    value={numQuestions}
                    onChange={(e) => setNumQuestions(Number(e.target.value))}
                  >
                    {[3, 5, 6, 8, 10].map((n) => (
                      <option key={n} value={n}>
                        {n} questions
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="difficulty" className="field-label">
                    Difficulty
                  </label>
                  <select
                    id="difficulty"
                    className="select"
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value as Difficulty)}
                  >
                    <option value="mixed">Mixed (easy → hard)</option>
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="focus" className="field-label">
                    <span>Focus / Role</span>
                    <span className="field-hint">Optional</span>
                  </label>
                  <input
                    id="focus"
                    type="text"
                    className="input"
                    placeholder="e.g. Scrum Master, System Design"
                    value={focus}
                    onChange={(e) => setFocus(e.target.value)}
                  />
                </div>
              </div>

              <div className="chip-row" style={{ marginTop: "-0.35rem", marginBottom: "1rem" }}>
                {FOCUS_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`chip ${focus === preset ? "active" : ""}`}
                    onClick={() => setFocus(focus === preset ? "" : preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div style={{ display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="disclosure-btn"
                  onClick={() => setShowTranscript((v) => !v)}
                >
                  {showTranscript ? "▾" : "▸"} Paste transcript instead (for private videos)
                </button>
                <button
                  type="button"
                  className="disclosure-btn"
                  onClick={() => setShowAdvanced((v) => !v)}
                >
                  {showAdvanced ? "▾" : "▸"} Time range (optional)
                </button>
              </div>

              {showTranscript && (
                <div className="disclosure-panel">
                  <label htmlFor="transcript" className="field-label">
                    Video Transcript or Study Notes
                  </label>
                  <textarea
                    id="transcript"
                    className="textarea"
                    placeholder="Paste captions or transcript text here. If filled, Gemini generates questions directly from this text."
                    value={transcript}
                    onChange={(e) => setTranscript(e.target.value)}
                  />
                </div>
              )}

              {showAdvanced && (
                <div className="disclosure-panel">
                  <div className="grid-2">
                    <div>
                      <label htmlFor="start-offset" className="field-label">
                        Start time
                      </label>
                      <input
                        id="start-offset"
                        type="text"
                        className="input"
                        placeholder="e.g. 01:30 or 90s"
                        value={startOffset}
                        onChange={(e) => setStartOffset(e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="end-offset" className="field-label">
                        End time
                      </label>
                      <input
                        id="end-offset"
                        type="text"
                        className="input"
                        placeholder="e.g. 12:00 or 720s"
                        value={endOffset}
                        onChange={(e) => setEndOffset(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="setup-footer">
                <span className="setup-footnote">
                  Powered by Gemini API video understanding · Model: {defaultModel}
                </span>
                <button
                  id="start-interview-btn"
                  type="submit"
                  className="btn btn-primary btn-lg"
                  disabled={isAnalyzing}
                >
                  {isAnalyzing ? (
                    <>
                      <span className="spinner" style={{ borderTopColor: "#fff", borderColor: "rgba(255,255,255,0.35)" }} />
                      Analyzing video…
                    </>
                  ) : (
                    "Start Mock Interview →"
                  )}
                </button>
              </div>
            </form>

            <div className="steps-strip">
              <div className="step-item">
                <div className="step-num">STEP 01</div>
                <div className="step-title">Analyzes audio & slides</div>
                <div className="step-desc">
                  Reads explanations, diagrams, and demos directly from the YouTube link.
                </div>
              </div>
              <div className="step-item">
                <div className="step-num">STEP 02</div>
                <div className="step-title">One question at a time</div>
                <div className="step-desc">
                  Practice conversationally with hints, clarifications, and instant feedback.
                </div>
              </div>
              <div className="step-item">
                <div className="step-num">STEP 03</div>
                <div className="step-title">Timestamped scorecard</div>
                <div className="step-desc">
                  Jump back to exact video moments and export your full report as Markdown.
                </div>
              </div>
            </div>
          </section>
        )}

        {view === "interview" && plan && (
          <section>
            <div className="session-bar">
              <div className="session-info">
                <div className="session-title">{plan.videoTitle}</div>
                <div className="session-sub">
                  <span>
                    Q{Math.min(currentIndex + 1, plan.questions.length)} / {plan.questions.length}
                  </span>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round((attempts.length / plan.questions.length) * 100)
                        )}%`,
                      }}
                    />
                  </div>
                  {averageScore !== null && <span>Avg: {averageScore}/10</span>}
                </div>
              </div>

              <div className="session-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setView("summary")}
                >
                  Summary
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setView("setup")}
                >
                  New Video
                </button>
              </div>
            </div>

            <div className="room-grid">
              <aside className="card video-pane">
                {plan.videoId ? (
                  <div className="embed-frame">
                    <iframe
                      key={`${plan.videoId}-${embedStart.nonce}`}
                      src={getEmbedUrl(plan.videoId, embedStart.seconds, embedStart.seconds > 0)}
                      title={plan.videoTitle}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>
                ) : null}

                <div className="pane-heading">Video Overview</div>
                <p className="pane-summary">
                  {plan.summary || "Questions generated from your pasted transcript."}
                </p>

                {plan.keyTopics.length > 0 && (
                  <>
                    <div className="pane-heading">Key Topics</div>
                    <div className="topic-list">
                      {plan.keyTopics.map((topic) => (
                        <span key={topic} className="topic-tag">
                          {topic}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </aside>

              <div className="card chat-pane">
                <div className="chat-stream">
                  {messages.map((msg) => {
                    if (msg.kind === "intro") {
                      return (
                        <div key={msg.id} className="msg assistant">
                          <div className="msg-intro">{msg.text}</div>
                        </div>
                      );
                    }
                    if (msg.kind === "question") {
                      return (
                        <div key={msg.id} className="msg assistant">
                          <div className="msg-question">
                            <div className="q-meta">
                              <span className="q-badge">
                                Question {msg.index + 1} of {msg.total}
                              </span>
                              <span className={`diff-badge ${msg.question.difficulty}`}>
                                {msg.question.difficulty}
                              </span>
                              <span className="q-topic">{msg.question.topic}</span>
                            </div>
                            <div className="q-text">{msg.question.question}</div>
                          </div>
                        </div>
                      );
                    }
                    if (msg.role === "user") {
                      return (
                        <div key={msg.id} className="msg user">
                          <div className={`msg-user ${msg.kind === "command" ? "command" : ""}`}>
                            {msg.text}
                          </div>
                        </div>
                      );
                    }
                    if (msg.kind === "helper") {
                      return (
                        <div key={msg.id} className="msg assistant">
                          <div className="msg-helper">
                            <div className="helper-label">{msg.label}</div>
                            <div>{msg.text}</div>
                          </div>
                        </div>
                      );
                    }
                    if (msg.kind === "error") {
                      return (
                        <div key={msg.id} className="msg assistant">
                          <div className="alert alert-error" style={{ marginBottom: 0 }}>
                            {msg.text}
                          </div>
                        </div>
                      );
                    }
                    if (msg.kind !== "feedback") return null;
                    const tone = msg.skipped ? "skipped" : scoreTone(msg.grade.score);
                    return (
                      <div key={msg.id} className="msg assistant" style={{ maxWidth: "100%" }}>
                        <div className="feedback-card">
                          <div className="feedback-head">
                            <span className={`score-pill ${tone}`}>
                              {msg.skipped ? "Skipped" : `${msg.grade.score} / 10`}
                            </span>
                            {plan.videoId && msg.question.timestamp && (
                              <button
                                type="button"
                                className="ts-btn"
                                onClick={() => jumpToTimestamp(msg.question.timestamp)}
                              >
                                Watch at {msg.question.timestamp}
                              </button>
                            )}
                          </div>

                          <div className="feedback-verdict">{msg.grade.verdict}</div>

                          {!msg.skipped && (
                            <div className="feedback-grid">
                              <div className="fb-block">
                                <h4>What you got right</h4>
                                <ul>
                                  {msg.grade.strengths.map((item, i) => (
                                    <li key={i}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                              <div className="fb-block">
                                <h4>What to improve</h4>
                                <ul>
                                  {msg.grade.improvements.map((item, i) => (
                                    <li key={i}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          )}

                          <div className="ideal-box">
                            <div className="ideal-box-label">
                              <span>Ideal Model Answer</span>
                              <span>{msg.question.topic}</span>
                            </div>
                            <div>{msg.question.idealAnswer}</div>
                          </div>

                          {!msg.skipped && msg.grade.source === "rubric" && (
                            <div className="fb-note">
                              Graded using local rubric fallback while Gemini API was unavailable.
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {isBusy && (
                    <div className="msg assistant">
                      <div className="typing">
                        <span className="spinner" />
                        Evaluating your response…
                      </div>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>

                {currentQuestion && (
                  <div className="composer">
                    <div className="composer-actions">
                      <button
                        type="button"
                        className="chip"
                        disabled={isBusy}
                        onClick={() => handleHelperAction("hint")}
                      >
                        Hint
                      </button>
                      <button
                        type="button"
                        className="chip"
                        disabled={isBusy}
                        onClick={() => handleHelperAction("clarify")}
                      >
                        Clarify
                      </button>
                      <button
                        type="button"
                        className="chip"
                        disabled={isBusy}
                        onClick={() => handleHelperAction("follow-up")}
                      >
                        Follow-up
                      </button>
                      <button
                        type="button"
                        className="chip"
                        disabled={isBusy}
                        onClick={handleSkip}
                      >
                        Skip
                      </button>
                    </div>

                    <div className="composer-row">
                      <textarea
                        ref={textareaRef}
                        id="answer-input"
                        className="composer-input"
                        placeholder="Type your answer… (Enter to submit, Shift+Enter for newline)"
                        value={answerDraft}
                        disabled={isBusy}
                        onChange={(e) => setAnswerDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            handleSubmitAnswer();
                          }
                        }}
                      />
                      <button
                        id="submit-answer-btn"
                        type="button"
                        className="btn btn-primary"
                        disabled={isBusy || !answerDraft.trim()}
                        onClick={handleSubmitAnswer}
                        style={{ height: "46px" }}
                      >
                        Submit
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {view === "summary" && plan && (
          <section className="summary-wrap">
            <div className="card summary-hero">
              <div>
                <h1>Interview Summary</h1>
                <p>
                  {plan.videoTitle} · {gradedAttempts.length} of {plan.questions.length} answered
                  {attempts.length - gradedAttempts.length > 0
                    ? `, ${attempts.length - gradedAttempts.length} skipped`
                    : ""}
                </p>
              </div>
              <div className="score-ring">
                <span className="score-ring-num">
                  {averageScore !== null ? averageScore : "—"}
                </span>
                <span className="score-ring-den">/ 10</span>
              </div>
            </div>

            <div className="card summary-table-card">
              <table className="score-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Topic</th>
                    <th>Difficulty</th>
                    <th>Score</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.questions.map((q, idx) => {
                    const attempt = attempts.find((a) => a.questionId === q.id);
                    const tone = !attempt
                      ? "skipped"
                      : attempt.skipped
                      ? "skipped"
                      : scoreTone(attempt.grade?.score ?? 0);
                    return (
                      <tr key={q.id}>
                        <td style={{ fontFamily: "var(--font-geist-mono), monospace" }}>
                          {idx + 1}
                        </td>
                        <td>
                          <strong>{q.topic}</strong>
                          <div style={{ fontSize: "0.8rem", color: "var(--ink-secondary)", marginTop: "0.15rem" }}>
                            {q.question}
                          </div>
                        </td>
                        <td>
                          <span className={`diff-badge ${q.difficulty}`}>{q.difficulty}</span>
                        </td>
                        <td>
                          <span className={`score-pill ${tone}`} style={{ fontSize: "0.78rem" }}>
                            {!attempt
                              ? "Not answered"
                              : attempt.skipped
                              ? "Skipped"
                              : `${attempt.grade?.score ?? 0} / 10`}
                          </span>
                        </td>
                        <td>
                          {plan.videoId ? (
                            <button
                              type="button"
                              className="ts-btn"
                              onClick={() => jumpToTimestamp(q.timestamp)}
                            >
                              {q.timestamp}
                            </button>
                          ) : (
                            q.timestamp
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="insights-grid">
              <div className="card insight-card">
                <h3>Strengths</h3>
                {allStrengths.length > 0 ? (
                  <ul>
                    {allStrengths.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ fontSize: "0.85rem", color: "var(--ink-tertiary)" }}>
                    Answer questions to see your highlighted strengths here.
                  </p>
                )}
              </div>

              <div className="card insight-card">
                <h3>Areas to Review</h3>
                {allImprovements.length > 0 ? (
                  <ul>
                    {allImprovements.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ fontSize: "0.85rem", color: "var(--ink-tertiary)" }}>
                    Great work — no major gaps flagged yet.
                  </p>
                )}
              </div>
            </div>

            <div className="summary-actions">
              {missedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleRetryMissed}
                >
                  Retry Missed ({missedCount})
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isAnalyzing}
                onClick={() => {
                  setDifficulty("advanced");
                  handleStart(undefined, { difficulty: "advanced" });
                }}
              >
                {isAnalyzing ? "Generating…" : "Try Advanced Round"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleDownloadReport}
              >
                Download Report (.md)
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setView("setup")}
              >
                Start New Video
              </button>
            </div>
          </section>
        )}
      </main>

      {showSettings && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSettings(false);
          }}
        >
          <div className="modal">
            <div className="modal-header">
              <h2 id="settings-title">Gemini API Settings</h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowSettings(false)}
              >
                Close
              </button>
            </div>
            <div className="modal-body">
              <p>
                {serverKeyConfigured
                  ? "This deployment already has a server-side GEMINI_API_KEY configured. Leave this blank to use it, or enter your own key to override it for this browser session."
                  : "No server-side GEMINI_API_KEY is configured yet. Enter a key from Google AI Studio below — it stays in your browser's sessionStorage and is never saved on the server."}
              </p>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="gemini-key-input" className="field-label">
                  Gemini API Key
                </label>
                <input
                  id="gemini-key-input"
                  type="password"
                  className="input"
                  placeholder="Paste your Google AI Studio API key"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                />
              </div>
              <p style={{ marginTop: "0.65rem", marginBottom: 0, fontSize: "0.78rem" }}>
                Need a key? Create one at{" "}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  aistudio.google.com/apikey
                </a>
                .
              </p>
            </div>
            <div className="modal-footer">
              {customKey.trim() && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setKeyDraft("");
                    setCustomKey("");
                    try {
                      window.sessionStorage.removeItem(SESSION_KEY_STORAGE);
                    } catch {
                      // ignore
                    }
                    setShowSettings(false);
                  }}
                >
                  Clear Saved Key
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowSettings(false)}
              >
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={saveApiKey}>
                Save Key
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
