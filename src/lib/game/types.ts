import type { GameMode } from "@/lib/questions/validator";

export type SessionStatus = "waiting" | "playing" | "finished";

export type QuestionPhase = "answering" | "revealed";

export type DrawingTool = "pen" | "eraser" | "rect" | "circle" | "triangle";

export interface DrawingPoint {
  x: number;
  y: number;
}

export interface DrawingStroke {
  id: string;
  tool: DrawingTool;
  color: string;
  size: number;
  points: DrawingPoint[];
}

export interface DrawingGuessItem {
  userId: number;
  nickname: string;
  text: string;
  correct: boolean;
  createdAt: string;
}

export interface ActiveDrawingRoundView {
  position: number;
  drawerUserId: number;
  guesserUserId: number;
  isDrawer: boolean;
  category: string;
  phase: "drawing" | "revealed";
  // PRIVASI: selalu null untuk penebak sebelum ronde selesai (revealed)!
  secretWord: string | null;
  wordMask: string;
  wordLength: number;
  strokes: DrawingStroke[];
  strokesVersion: number;
  guesses: DrawingGuessItem[];
  hintsUsed: number;
  maxHints: number;
  solved: boolean;
  solvedByUserId: number | null;
  timedOut: boolean;
  myDone: boolean;
  partnerDone: boolean;
  deadlineAt: string | null;
  serverNow: string;
}

export interface DrawingHistoryItem {
  position: number;
  drawerUserId: number;
  drawerNickname: string;
  guesserUserId: number;
  guesserNickname: string;
  category: string;
  word: string;
  strokes: DrawingStroke[];
  solved: boolean;
  timedOut: boolean;
  guesserPoint: number;
}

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
    mode: GameMode;
    status: SessionStatus;
    currentPosition: number;
    totalQuestions: number;
    createdAt: string;
  };
  me: PlayerView;
  partner: PlayerView | null;
  currentQuestion: ActiveQuestionView | null;
  currentDrawingRound?: ActiveDrawingRoundView | null;
  skippedPositions: number[];
  scores: {
    myScore: number;
    partnerScore: number;
    maxScore: number;
  };
  history: SessionHistoryItem[];
  drawingHistory?: DrawingHistoryItem[];
}
