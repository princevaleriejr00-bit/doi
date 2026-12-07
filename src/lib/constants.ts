export const COOKIE_NAME = "session";
export const MAX_LOGIN_ATTEMPTS = 5;
export const LOCK_DURATION_MINUTES = 15;
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 hari
export const PIN_LENGTH = 6;
export const BCRYPT_SALT_ROUNDS = 12;

export const KENAL_SESSION_SIZE = 10;
export const JUJUR_SESSION_SIZE = 5;
export const GAMBAR_ROUNDS_PER_PLAYER = 1;
export const GAMBAR_ROUND_DURATION_SEC = 120;
export const GAMBAR_MAX_HINTS = 2;
export const GAMBAR_MAX_STROKES = 250;
export const GAMBAR_MAX_STROKE_POINTS = 500;
export const GAMBAR_MAX_STROKES_BYTES = 80_000;
export const DRAWING_PROMPT_BATCH_SIZE = 20;
export const DRAWING_MIN_UNUSED_STOCK = 8;
export const QUESTION_BATCH_SIZE = 20;
export const FALLBACK_SEED_COUNT_PER_MODE = 30;

// Chat
export const MAX_CHAT_MESSAGE_LENGTH = 5000;
export const CHAT_POLL_ACTIVE_MS = 1500;
export const CHAT_POLL_IDLE_MS = 12000;
