export type Difficulty = "mixed" | "beginner" | "intermediate" | "advanced";

export type QuestionDifficulty = "beginner" | "intermediate" | "advanced";

export interface InterviewQuestion {
  id: number;
  difficulty: QuestionDifficulty;
  topic: string;
  timestamp: string;
  question: string;
  hint: string;
  idealAnswer: string;
  keyPoints: string[];
}

export interface InterviewPlan {
  source: "gemini-video" | "gemini-transcript";
  model: string;
  videoId: string | null;
  videoUrl: string | null;
  videoTitle: string;
  summary: string;
  keyTopics: string[];
  questions: InterviewQuestion[];
}

export interface GradeResult {
  score: number;
  verdict: string;
  strengths: string[];
  improvements: string[];
  followUpQuestion?: string;
  source: "gemini" | "rubric";
}

export interface QuestionAttempt {
  questionId: number;
  topic: string;
  difficulty: QuestionDifficulty;
  timestamp: string;
  question: string;
  userAnswer: string;
  idealAnswer: string;
  skipped: boolean;
  grade?: GradeResult;
}

export type ChatMessage =
  | {
      id: string;
      role: "assistant";
      kind: "intro";
      text: string;
      keyTopics: string[];
    }
  | {
      id: string;
      role: "assistant";
      kind: "question";
      question: InterviewQuestion;
      index: number;
      total: number;
    }
  | {
      id: string;
      role: "user";
      kind: "answer" | "command";
      text: string;
    }
  | {
      id: string;
      role: "assistant";
      kind: "feedback";
      question: InterviewQuestion;
      grade: GradeResult;
      skipped?: boolean;
    }
  | {
      id: string;
      role: "assistant";
      kind: "helper";
      label: "Hint" | "Clarification" | "Follow-up";
      text: string;
    }
  | {
      id: string;
      role: "assistant";
      kind: "error";
      text: string;
    };
