"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import type { ApiMessage } from "@/lib/chat/types";

export interface ChatUser {
  userId: number;
  nickname: string;
  theme: "blue" | "pink";
}

export type LocalSendStatus = "sending" | "queued" | "sent" | "read" | "failed";

export interface UiChatMessage extends ApiMessage {
  localStatus?: LocalSendStatus;
}

export interface ChatToastItem {
  id: string;
  senderNickname: string;
  preview: string;
}

interface ChatContextValue {
  user: ChatUser | null;
  messages: UiChatMessage[];
  unreadCount: number;
  lastReadByPartner: number;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  sendMessage: (body: string) => Promise<void>;
  retryMessage: (clientId: string) => Promise<void>;
  deleteMessage: (messageId: number) => Promise<boolean>;
  toggleRemembered: (messageId: number, remembered: boolean) => Promise<boolean>;
  loadOlderMessages: () => Promise<boolean>;
  hasOlderMessages: boolean;
  loadingInitial: boolean;
  loadingOlder: boolean;
  connectionError: string | null;
  isOffline: boolean;
  offlineQueueLength: number;
  notificationsEnabled: boolean;
  setNotificationsEnabled: (enabled: boolean) => void;
  toast: ChatToastItem | null;
  dismissToast: () => void;
  draftText: string;
  setDraftText: (text: string) => void;
  insertDraft: (text: string) => void;
  clearDraft: () => void;
  refreshAuth: () => Promise<void>;
  /** Koordinasi game session untuk polling gabungan di /api/sync */
  registerActiveGameSession: (
    sessionId: number | null,
    onGameState?: (state: unknown) => void
  ) => void;
  applyExternalGameSync: (state: unknown) => void;
  triggerSyncNow: () => Promise<void>;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function useChatContext(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) {
    throw new Error("useChatContext must be used within ChatProvider");
  }
  return ctx;
}

export function useOptionalChatContext(): ChatContextValue | null {
  return useContext(ChatContext);
}

const ACTIVE_POLL_MS = 1500;
const IDLE_POLL_MS = 12000;
const MAX_BACKOFF_MS = 30000;
const SOUND_PREF_KEY = "berdua:chat-sound";

interface QueuedMessage {
  clientId: string;
  body: string;
}

function playNotificationTone() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 784;
    gain.gain.value = 0.12;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.stop(ctx.currentTime + 0.17);
  } catch {
    // Abaikan jika browser memblokir AudioContext sebelum interaksi
  }
}

function mergeSortedMessages(
  existing: UiChatMessage[],
  incoming: ApiMessage[],
  deletedIds?: number[],
  rememberedIds?: number[]
): UiChatMessage[] {
  const deletedSet = deletedIds ? new Set(deletedIds) : null;
  const rememberedSet = rememberedIds ? new Set(rememberedIds) : null;

  const byClientId = new Map<string, UiChatMessage>();
  for (const m of existing) {
    let next = m;
    if (m.id > 0) {
      if (deletedSet?.has(m.id) && !m.isDeleted) {
        next = { ...next, body: "", isDeleted: true, remembered: false };
      } else if (rememberedSet && !m.isDeleted) {
        const shouldRemember = rememberedSet.has(m.id);
        if (next.remembered !== shouldRemember) {
          next = { ...next, remembered: shouldRemember };
        }
      }
    }
    byClientId.set(next.clientId, next);
  }

  for (const inc of incoming) {
    byClientId.set(inc.clientId, {
      ...inc,
      localStatus: undefined,
    });
  }

  const list = Array.from(byClientId.values());
  list.sort((a, b) => {
    // Pesan server (>0) diurutkan berdasarkan id server; pesan lokal (<0) ditaruh paling bawah
    if (a.id > 0 && b.id > 0) return a.id - b.id;
    if (a.id > 0) return -1;
    if (b.id > 0) return 1;
    return a.createdAt.localeCompare(b.createdAt);
  });
  return list;
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<ChatUser | null>(null);
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [lastReadByPartner, setLastReadByPartner] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [notificationsEnabled, setNotificationsEnabledState] = useState(true);
  const [toast, setToast] = useState<ChatToastItem | null>(null);
  const [draftText, setDraftText] = useState("");
  const [offlineQueueLength, setOfflineQueueLength] = useState(0);

  const offlineQueueRef = useRef<QueuedMessage[]>([]);
  const lastKnownIdRef = useRef(0);
  const initialLoadedRef = useRef(false);
  const panelOpenRef = useRef(false);
  const notifEnabledRef = useRef(true);
  const activeSessionRef = useRef<{
    id: number | null;
    onGameState?: (state: unknown) => void;
  }>({ id: null });
  const backoffRef = useRef(IDLE_POLL_MS);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const rescheduleFnRef = useRef<((immediate?: boolean) => void) | null>(null);

  useEffect(() => {
    panelOpenRef.current = panelOpen;
  }, [panelOpen]);

  useEffect(() => {
    notifEnabledRef.current = notificationsEnabled;
  }, [notificationsEnabled]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const timer = setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(SOUND_PREF_KEY);
        if (saved === "0") {
          setNotificationsEnabledState(false);
        }
      } catch {
        // ignore storage errors
      }
      setIsOffline(navigator.onLine === false);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const setNotificationsEnabled = useCallback((enabled: boolean) => {
    setNotificationsEnabledState(enabled);
    try {
      window.localStorage.setItem(SOUND_PREF_KEY, enabled ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (senderNickname: string, preview: string) => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      setToast({
        id: `${Date.now()}`,
        senderNickname,
        preview: preview.length > 80 ? `${preview.slice(0, 77)}...` : preview,
      });
      toastTimerRef.current = setTimeout(() => {
        setToast(null);
      }, 4500);
    },
    []
  );

  const resetChatState = useCallback(() => {
    setUser(null);
    setMessages([]);
    setUnreadCount(0);
    setLastReadByPartner(0);
    setPanelOpen(false);
    setHasOlderMessages(false);
    setConnectionError(null);
    setToast(null);
    offlineQueueRef.current = [];
    setOfflineQueueLength(0);
    lastKnownIdRef.current = 0;
    initialLoadedRef.current = false;
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!mountedRef.current) return;
      if (!res.ok) {
        resetChatState();
        return;
      }
      const data = await res.json();
      if (data && data.userId) {
        setUser((prev) => {
          if (prev && prev.userId === data.userId) return prev;
          return {
            userId: Number(data.userId),
            nickname: String(data.nickname),
            theme: data.theme === "pink" ? "pink" : "blue",
          };
        });
      } else {
        resetChatState();
      }
    } catch {
      // Biarkan state sekarang kalau hanya gagal jaringan sesaat
    }
  }, [resetChatState]);

  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(() => {
      void refreshAuth();
    }, 0);

    const onAuthChanged = () => {
      void refreshAuth();
    };
    window.addEventListener("berdua:auth-changed", onAuthChanged);
    return () => {
      mountedRef.current = false;
      clearTimeout(timer);
      window.removeEventListener("berdua:auth-changed", onAuthChanged);
    };
  }, [pathname, refreshAuth]);

  const markLatestAsRead = useCallback(async (maxId: number) => {
    if (maxId <= 0) return;
    if (
      typeof document !== "undefined" &&
      document.visibilityState !== "visible"
    ) {
      return;
    }
    try {
      const res = await fetch("/api/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "read", lastReadMessageId: maxId }),
      });
      if (res.ok && mountedRef.current) {
        setUnreadCount(0);
      }
    } catch {
      // Abaikan kegagalan read receipt sementara
    }
  }, []);

  const getDesiredPollInterval = useCallback(() => {
    if (panelOpenRef.current || activeSessionRef.current.id !== null) {
      return ACTIVE_POLL_MS;
    }
    return IDLE_POLL_MS;
  }, []);

  const syncNow = useCallback(async () => {
    if (!mountedRef.current || !user) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return;
    }

    try {
      if (!initialLoadedRef.current) {
        setLoadingInitial(true);
        const res = await fetch("/api/chat/messages?limit=30", {
          cache: "no-store",
        });
        if (!mountedRef.current) return;

        if (res.status === 401) {
          resetChatState();
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = (await res.json()) as {
          messages: ApiMessage[];
          hasMore: boolean;
          unreadCount: number;
          lastReadByPartner: number;
        };

        initialLoadedRef.current = true;
        setHasOlderMessages(Boolean(data.hasMore));
        setMessages((prev) => mergeSortedMessages(prev, data.messages));
        if (data.messages.length > 0) {
          const maxId = Math.max(
            lastKnownIdRef.current,
            ...data.messages.map((m) => m.id)
          );
          lastKnownIdRef.current = maxId;
          if (
            panelOpenRef.current &&
            document.visibilityState === "visible" &&
            Number(data.unreadCount ?? 0) > 0
          ) {
            void markLatestAsRead(maxId);
          }
        }
        setUnreadCount(Number(data.unreadCount ?? 0));
        setLastReadByPartner(Number(data.lastReadByPartner ?? 0));
        setConnectionError(null);
        backoffRef.current = getDesiredPollInterval();
        return;
      }

      const params = new URLSearchParams({
        after_id: String(lastKnownIdRef.current),
      });
      if (activeSessionRef.current.id !== null) {
        params.set("session_id", String(activeSessionRef.current.id));
      }

      const res = await fetch(`/api/sync?${params.toString()}`, {
        cache: "no-store",
      });
      if (!mountedRef.current) return;

      if (res.status === 401) {
        resetChatState();
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = (await res.json()) as {
        messages: ApiMessage[];
        unreadCount: number;
        lastReadByPartner: number;
        deletedIds?: number[];
        rememberedIds?: number[];
        gameState?: unknown;
      };

      if (data.gameState && activeSessionRef.current.onGameState) {
        activeSessionRef.current.onGameState(data.gameState);
      }

      const incoming = data.messages ?? [];
      if (incoming.length > 0) {
        const maxNewId = Math.max(...incoming.map((m) => m.id));
        if (maxNewId > lastKnownIdRef.current) {
          lastKnownIdRef.current = maxNewId;
        }

        const partnerIncoming = incoming.filter(
          (m) => !m.isOwn && !m.isDeleted
        );

        if (partnerIncoming.length > 0) {
          if (
            panelOpenRef.current &&
            document.visibilityState === "visible"
          ) {
            void markLatestAsRead(maxNewId);
          } else {
            const latest = partnerIncoming[partnerIncoming.length - 1];
            if (!panelOpenRef.current) {
              showToast(latest.senderNickname, latest.body);
            }
            if (notifEnabledRef.current) {
              playNotificationTone();
              if (typeof navigator !== "undefined" && navigator.vibrate) {
                navigator.vibrate(100);
              }
            }
          }
        }
      }

      setMessages((prev) =>
        mergeSortedMessages(
          prev,
          incoming,
          data.deletedIds,
          data.rememberedIds
        )
      );
      setUnreadCount(Number(data.unreadCount ?? 0));
      setLastReadByPartner(Number(data.lastReadByPartner ?? 0));
      setConnectionError(null);
      backoffRef.current = getDesiredPollInterval();
    } catch {
      backoffRef.current = Math.min(
        Math.max(backoffRef.current * 2, ACTIVE_POLL_MS * 2),
        MAX_BACKOFF_MS
      );
      setConnectionError("Sinkronisasi chat terganggu, mencoba ulang...");
    } finally {
      if (mountedRef.current) {
        setLoadingInitial(false);
      }
    }
  }, [
    user,
    getDesiredPollInterval,
    markLatestAsRead,
    resetChatState,
    showToast,
  ]);

  const sendPayloadToServer = useCallback(
    async (clientId: string, body: string): Promise<boolean> => {
      try {
        const res = await fetch("/api/chat/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "send", clientId, body }),
        });

        if (res.status === 401) {
          resetChatState();
          return false;
        }

        if (!res.ok) {
          setMessages((prev) =>
            prev.map((m) =>
              m.clientId === clientId ? { ...m, localStatus: "failed" } : m
            )
          );
          return false;
        }

        const data = (await res.json()) as { message: ApiMessage };
        const serverMsg = data.message;

        setMessages((prev) => {
          const withoutOptimistic = prev.filter((m) => m.clientId !== clientId);
          return mergeSortedMessages(withoutOptimistic, [serverMsg]);
        });

        if (serverMsg.id > lastKnownIdRef.current) {
          lastKnownIdRef.current = serverMsg.id;
        }
        return true;
      } catch {
        const offlineNow =
          typeof navigator !== "undefined" && navigator.onLine === false;
        if (offlineNow) {
          if (!offlineQueueRef.current.some((q) => q.clientId === clientId)) {
            offlineQueueRef.current.push({ clientId, body });
            setOfflineQueueLength(offlineQueueRef.current.length);
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.clientId === clientId ? { ...m, localStatus: "queued" } : m
            )
          );
          return false;
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.clientId === clientId ? { ...m, localStatus: "failed" } : m
          )
        );
        return false;
      }
    },
    [resetChatState]
  );

  const flushOfflineQueue = useCallback(async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    while (offlineQueueRef.current.length > 0) {
      const next = offlineQueueRef.current[0];
      const ok = await sendPayloadToServer(next.clientId, next.body);
      if (!ok) break;
      offlineQueueRef.current.shift();
      setOfflineQueueLength(offlineQueueRef.current.length);
    }
  }, [sendPayloadToServer]);

  // Polling lifecycle
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (cancelled) return;
      if (document.visibilityState === "hidden") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;

      timerRef.current = setTimeout(async () => {
        if (cancelled || document.visibilityState === "hidden") return;
        await syncNow();
        if (!cancelled) {
          scheduleNext();
        }
      }, backoffRef.current);
    };

    const kick = async () => {
      clearTimer();
      await syncNow();
      if (!cancelled) {
        scheduleNext();
      }
    };

    rescheduleFnRef.current = (immediate = false) => {
      if (cancelled) return;
      if (immediate) {
        void kick();
      } else {
        scheduleNext();
      }
    };

    void kick();

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        backoffRef.current = getDesiredPollInterval();
        void kick();
        if (panelOpenRef.current && lastKnownIdRef.current > 0) {
          void markLatestAsRead(lastKnownIdRef.current);
        }
      } else {
        clearTimer();
      }
    };

    const handleOnline = () => {
      setIsOffline(false);
      setConnectionError(null);
      backoffRef.current = getDesiredPollInterval();
      void flushOfflineQueue().then(() => kick());
    };

    const handleOffline = () => {
      setIsOffline(true);
      clearTimer();
      setConnectionError("Kamu sedang offline");
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      cancelled = true;
      rescheduleFnRef.current = null;
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [
    user,
    syncNow,
    getDesiredPollInterval,
    markLatestAsRead,
    flushOfflineQueue,
  ]);

  // Saat panel dibuka atau game aktif berubah, langsung sesuaikan polling & tandai dibaca
  const handleSetPanelOpen = useCallback(
    (open: boolean) => {
      setPanelOpen(open);
      if (open) {
        dismissToast();
        backoffRef.current = ACTIVE_POLL_MS;
        rescheduleFnRef.current?.(true);
        if (
          document.visibilityState === "visible" &&
          lastKnownIdRef.current > 0
        ) {
          void markLatestAsRead(lastKnownIdRef.current);
        }
      } else {
        backoffRef.current =
          activeSessionRef.current.id !== null ? ACTIVE_POLL_MS : IDLE_POLL_MS;
        rescheduleFnRef.current?.(false);
      }
    },
    [dismissToast, markLatestAsRead]
  );

  const registerActiveGameSession = useCallback(
    (sessionId: number | null, onGameState?: (state: unknown) => void) => {
      const prevId = activeSessionRef.current.id;
      activeSessionRef.current = { id: sessionId, onGameState };
      backoffRef.current =
        sessionId !== null || panelOpenRef.current
          ? ACTIVE_POLL_MS
          : IDLE_POLL_MS;
      if (sessionId !== null && prevId !== sessionId) {
        rescheduleFnRef.current?.(true);
      } else if (sessionId === null && prevId !== null) {
        rescheduleFnRef.current?.(false);
      }
    },
    []
  );

  const applyExternalGameSync = useCallback((state: unknown) => {
    if (activeSessionRef.current.onGameState) {
      activeSessionRef.current.onGameState(state);
    }
  }, []);

  const triggerSyncNow = useCallback(async () => {
    await syncNow();
  }, [syncNow]);

  const sendMessage = useCallback(
    async (body: string) => {
      if (!user) return;
      const trimmed = body.trim();
      if (!trimmed) return;

      const clientId = `${user.userId}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;

      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false;

      const optimistic: UiChatMessage = {
        id: -Date.now(),
        senderId: user.userId,
        senderNickname: user.nickname,
        clientId,
        body: trimmed,
        remembered: false,
        createdAt: new Date().toISOString(),
        isDeleted: false,
        isOwn: true,
        localStatus: offline ? "queued" : "sending",
      };

      setMessages((prev) => [...prev, optimistic]);

      if (offline) {
        offlineQueueRef.current.push({ clientId, body: trimmed });
        setOfflineQueueLength(offlineQueueRef.current.length);
        return;
      }

      await sendPayloadToServer(clientId, trimmed);
    },
    [user, sendPayloadToServer]
  );

  const retryMessage = useCallback(
    async (clientId: string) => {
      const target = messages.find((m) => m.clientId === clientId);
      if (!target) return;

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        if (!offlineQueueRef.current.some((q) => q.clientId === clientId)) {
          offlineQueueRef.current.push({ clientId, body: target.body });
          setOfflineQueueLength(offlineQueueRef.current.length);
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.clientId === clientId ? { ...m, localStatus: "queued" } : m
          )
        );
        return;
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.clientId === clientId ? { ...m, localStatus: "sending" } : m
        )
      );
      await sendPayloadToServer(clientId, target.body);
    },
    [messages, sendPayloadToServer]
  );

  const deleteMessage = useCallback(async (messageId: number) => {
    try {
      const res = await fetch("/api/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", messageId }),
      });
      if (!res.ok) return false;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, body: "", isDeleted: true, remembered: false }
            : m
        )
      );
      return true;
    } catch {
      return false;
    }
  }, []);

  const toggleRemembered = useCallback(
    async (messageId: number, remembered: boolean) => {
      try {
        const res = await fetch("/api/chat/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "remember", messageId, remembered }),
        });
        if (!res.ok) return false;

        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, remembered } : m))
        );
        return true;
      } catch {
        return false;
      }
    },
    []
  );

  const loadOlderMessages = useCallback(async () => {
    const serverMsgs = messages.filter((m) => m.id > 0);
    if (serverMsgs.length === 0 || loadingOlder) return false;
    const oldestId = serverMsgs[0].id;

    setLoadingOlder(true);
    try {
      const res = await fetch(
        `/api/chat/messages?before_id=${oldestId}&limit=30`,
        { cache: "no-store" }
      );
      if (!res.ok) return false;

      const data = (await res.json()) as {
        messages: ApiMessage[];
        hasMore: boolean;
      };
      setHasOlderMessages(Boolean(data.hasMore));
      if (data.messages.length > 0) {
        setMessages((prev) => mergeSortedMessages(prev, data.messages));
      }
      return data.messages.length > 0;
    } catch {
      return false;
    } finally {
      setLoadingOlder(false);
    }
  }, [messages, loadingOlder]);

  const insertDraft = useCallback(
    (text: string) => {
      setDraftText(text);
      handleSetPanelOpen(true);
    },
    [handleSetPanelOpen]
  );

  const clearDraft = useCallback(() => setDraftText(""), []);

  return (
    <ChatContext.Provider
      value={{
        user,
        messages,
        unreadCount,
        lastReadByPartner,
        panelOpen,
        setPanelOpen: handleSetPanelOpen,
        sendMessage,
        retryMessage,
        deleteMessage,
        toggleRemembered,
        loadOlderMessages,
        hasOlderMessages,
        loadingInitial,
        loadingOlder,
        connectionError,
        isOffline,
        offlineQueueLength,
        notificationsEnabled,
        setNotificationsEnabled,
        toast,
        dismissToast,
        draftText,
        setDraftText,
        insertDraft,
        clearDraft,
        refreshAuth,
        registerActiveGameSession,
        applyExternalGameSync,
        triggerSyncNow,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}
