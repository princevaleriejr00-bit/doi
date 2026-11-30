import type { QuestionMode } from "@/lib/questions/validator";

export type SessionStatus = "waiting" | "playing" | "finished";

export type QuestionPhase = "answering" | "revealed";

export interface PlayerView {
  userId: number;
  nickname: string;
  theme: "blue" | "pink";
  ready: boolean;
  online: boolean;
  left: boolean;
}

export interface ActiveQuestionView {
  position: number;
  questionId: number;
  text: string;
  options: string[] | null;
  level: number | null;
  phase: QuestionPhase;
  myAnswer: string | null;
  myGuess: string | null;
  myDone: boolean;
  partnerAnswered: boolean;
  partnerDone: boolean;
  // PRIVASI: selalu null sampai kedua jawaban masuk!
  partnerAnswer: string | null;
  partnerGuess: string | null;
}

export interface SessionHistoryItem {
  position: number;
  questionId: number;
  text: string;
  options: string[] | null;
  level: number | null;
  skipped: boolean;
  myAnswer: string | null;
  myGuess: string | null;
  partnerAnswer: string | null;
  partnerGuess: string | null;
  myPoint: number;
  partnerPoint: number;
}

export interface SessionStateView {
  session: {
    id: number;
    mode: QuestionMode;
    status: SessionStatus;
    currentPosition: number;
    totalQuestions: number;
    createdAt: string;
  };
  me: PlayerView;
  partner: PlayerView | null;
  currentQuestion: ActiveQuestionView | null;
  skippedPositions: number[];
  scores: {
    myScore: number;
    partnerScore: number;
    maxScore: number;
  };
  history: SessionHistoryItem[];
}
