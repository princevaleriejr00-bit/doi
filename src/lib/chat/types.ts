/** Maximum length of a chat message body (in Unicode characters). */
export const MAX_MESSAGE_LENGTH = 1000;

/** Number of messages per page in cursor pagination. */
export const MESSAGES_PAGE_SIZE = 30;

/** Stored message row from DB. */
export interface DbMessage {
  id: number;
  senderId: number;
  senderNickname: string;
  clientId: string;
  body: string;
  remembered: boolean;
  createdAt: string;
  deletedAt: string | null;
}

/** Message as returned by the API. */
export interface ApiMessage {
  id: number;
  senderId: number;
  senderNickname: string;
  clientId: string;
  body: string;
  remembered: boolean;
  createdAt: string;
  isDeleted: boolean;
  isOwn: boolean;
}

/** Request body for POST /api/chat/messages. */
export interface SendMessageInput {
  clientId: string;
  body: string;
}

/** Response from GET /api/chat/messages. */
export interface ChatMessagesResponse {
  messages: ApiMessage[];
  hasMore: boolean;
  unreadCount: number;
  lastReadByPartner: number;
  deletedIds?: number[];
  rememberedIds?: number[];
}

/** Response from GET /api/sync. */
export interface SyncResponse {
  messages: ApiMessage[];
  unreadCount: number;
  lastReadByPartner: number;
  deletedIds: number[];
  rememberedIds: number[];
  /** If a game session is active, include its state too. */
  gameState?: unknown;
}
