export type CurhatActionMode = "chat" | "draft_message";

export interface CurhatClientMessage {
  role: "user" | "assistant";
  content: string;
}

export type FactSourceType = "game" | "chat";

export interface RetrievedFact {
  factId: string;
  sourceType: FactSourceType;
  sessionId?: number;
  questionId?: number;
  mode?: "kenal" | "jujur";
  messageId?: number;
  remembered?: boolean;
  isNeighborContext?: boolean;
  questionText: string;
  respondentUserId: number;
  respondentNickname: string;
  isCurrentUser: boolean;
  answerText: string;
  createdAt: string;
}

export interface VerifiedCitation {
  factId: string;
  sourceType: FactSourceType;
  questionText: string;
  respondentNickname: string;
  isCurrentUser: boolean;
  answerText: string;
  dateLabel: string;
}

export interface CurhatTurnResult {
  ok: true;
  reply: string;
  citations: VerifiedCitation[];
  isCrisisIntervention: boolean;
}

export interface CurhatTurnError {
  ok: false;
  status: number;
  error: string;
}
