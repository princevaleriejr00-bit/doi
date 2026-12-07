"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import type { DrawingStroke, SessionStateView } from "@/lib/game/types";
import { useOptionalChatContext } from "@/components/chat/ChatProvider";
import { WaitingRoom } from "./WaitingRoom";
import { KenalQuestionView } from "./KenalQuestionView";
import { JujurQuestionView } from "./JujurQuestionView";
import { GambarRoundView } from "./GambarRoundView";
import { FinishedSummary } from "./FinishedSummary";

const BASE_POLL_MS = 1500;
const MAX_BACKOFF_MS = 10000;

export function PlaySessionClient() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const sessionId = params.id;
  const chatContext = useOptionalChatContext();
  const hasCombinedSync = Boolean(chatContext?.user);
  const registerActiveGameSession = chatContext?.registerActiveGameSession;

  const [state, setState] = useState<SessionStateView | null>(null);
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [skipBanner, setSkipBanner] = useState(false);

  const backoffRef = useRef(BASE_POLL_MS);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevSkippedCountRef = useRef<number | null>(null);

  const applyNewState = useCallback((next: SessionStateView) => {
    const newSkippedCount = next.skippedPositions.length;
    if (
      prevSkippedCountRef.current !== null &&
      newSkippedCount > prevSkippedCountRef.current
    ) {
      setSkipBanner(true);
    }
    prevSkippedCountRef.current = newSkippedCount;
    setState(next);
  }, []);

  const fetchState = useCallback(async (): Promise<{
    ok: boolean;
    active: boolean;
  }> => {
    try {
      const res = await fetch(`/api/sessions/${sessionId}`, {
        cache: "no-store",
      });

      if (res.status === 401) {
        router.push("/login");
        return { ok: false, active: false };
      }

      if (res.status === 403 || res.status === 404 || res.status === 400) {
        const errBody = await res.json().catch(() => ({}));
        setFatalError(errBody.error ?? "Sesi tidak ditemukan");
        return { ok: false, active: false };
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = (await res.json()) as SessionStateView;
      applyNewState(data);
      setConnectionError(null);
      backoffRef.current = BASE_POLL_MS;
      return {
        ok: true,
        active:
          data.session.status === "waiting" ||
          data.session.status === "playing",
      };
    } catch {
      backoffRef.current = Math.min(backoffRef.current * 2, MAX_BACKOFF_MS);
      setConnectionError(
        "Koneksi terganggu. Mencoba menyambung ulang secara otomatis..."
      );
      return { ok: false, active: true };
    } finally {
      setLoading(false);
    }
  }, [applyNewState, router, sessionId]);

  useEffect(() => {
    let mounted = true;
    const numericSessionId = Number.parseInt(sessionId, 10);

    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (!mounted) return;
      if (hasCombinedSync) return; // Sync gabungan ditangani oleh ChatProvider via /api/sync
      if (document.visibilityState === "hidden") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return;
      }

      timerRef.current = setTimeout(async () => {
        if (!mounted || document.visibilityState === "hidden") return;
        const result = await fetchState();
        if (mounted && result.active) {
          scheduleNext();
        }
      }, backoffRef.current);
    };

    const runImmediateAndPoll = async () => {
      clearTimer();
      const result = await fetchState();
      if (mounted && result.active) {
        if (
          hasCombinedSync &&
          registerActiveGameSession &&
          Number.isFinite(numericSessionId)
        ) {
          registerActiveGameSession(numericSessionId, (synced) => {
            if (!mounted || !synced) return;
            const nextState = synced as SessionStateView;
            applyNewState(nextState);
            setConnectionError(null);
            if (nextState.session.status === "finished") {
              registerActiveGameSession(null);
            }
          });
        } else {
          scheduleNext();
        }
      } else if (registerActiveGameSession) {
        registerActiveGameSession(null);
      }
    };

    void runImmediateAndPoll();

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        backoffRef.current = BASE_POLL_MS;
        if (!hasCombinedSync) {
          void runImmediateAndPoll();
        }
      } else {
        clearTimer();
      }
    };

    const handleOnline = () => {
      backoffRef.current = BASE_POLL_MS;
      void fetchState();
    };

    const handleOffline = () => {
      clearTimer();
      setConnectionError(
        "Kamu sedang offline. Polling dijeda sampai koneksi kembali."
      );
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      mounted = false;
      clearTimer();
      if (registerActiveGameSession) {
        registerActiveGameSession(null);
      }
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [fetchState, applyNewState, hasCombinedSync, registerActiveGameSession, sessionId]);

  const postAction = async (
    endpoint: string,
    payload?: Record<string, unknown>
  ): Promise<SessionStateView | null> => {
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload ? JSON.stringify(payload) : "{}",
      });
      if (res.status === 401) {
        router.push("/login");
        return null;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error ?? "Gagal mengirim aksi. Coba lagi.");
        return null;
      }
      if (data && data.session) {
        applyNewState(data as SessionStateView);
        return data as SessionStateView;
      }
      return null;
    } catch {
      setActionError("Gagal terhubung ke server. Periksa koneksi internetmu.");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleToggleReady = () => {
    if (!state) return;
    void postAction("ready", { ready: !state.me.ready });
  };

  const handleSubmitKenal = (answer: string, guess: string) => {
    if (!state?.currentQuestion) return;
    setSkipBanner(false);
    void postAction("answer", {
      position: state.currentQuestion.position,
      answer,
      guess,
    });
  };

  const handleSubmitJujur = (answer: string) => {
    if (!state?.currentQuestion) return;
    setSkipBanner(false);
    void postAction("answer", {
      position: state.currentQuestion.position,
      answer,
    });
  };

  const handleNext = () => {
    const pos =
      state?.currentQuestion?.position ?? state?.currentDrawingRound?.position;
    if (pos === undefined) return;
    setSkipBanner(false);
    void postAction("next", { position: pos });
  };

  const handleSyncStrokes = useCallback(
    async (
      position: number,
      strokes: DrawingStroke[],
      revision: number
    ): Promise<{ ok: boolean; timedOut?: boolean }> => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}/draw`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ position, strokes, revision }),
        });
        if (res.status === 401) {
          router.push("/login");
          return { ok: false };
        }
        if (!res.ok) return { ok: false };
        const data = (await res.json().catch(() => ({}))) as {
          timedOut?: boolean;
        };
        return { ok: true, timedOut: Boolean(data.timedOut) };
      } catch {
        return { ok: false };
      }
    },
    [router, sessionId]
  );

  const handleRefreshState = useCallback(() => {
    void fetchState();
  }, [fetchState]);

  const handleSubmitGuess = (guess: string) => {
    if (!state?.currentDrawingRound) return;
    void postAction("guess", {
      position: state.currentDrawingRound.position,
      action: "guess",
      guess,
    });
  };

  const handleRequestHint = () => {
    if (!state?.currentDrawingRound) return;
    void postAction("guess", {
      position: state.currentDrawingRound.position,
      action: "hint",
    });
  };

  const handleGiveUp = () => {
    if (!state?.currentDrawingRound) return;
    void postAction("guess", {
      position: state.currentDrawingRound.position,
      action: "give_up",
    });
  };

  const handleSkip = () => {
    if (!state?.currentQuestion) return;
    void postAction("skip", { position: state.currentQuestion.position });
  };

  const handleLeave = async () => {
    setBusy(true);
    try {
      await fetch(`/api/sessions/${sessionId}/leave`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
    } catch {
      // tetap keluar ke lobby meskipun offline
    } finally {
      router.push("/lobby");
    }
  };

  const handlePlayAgain = async () => {
    if (!state) return;
    setBusy(true);
    try {
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: state.session.mode }),
      });
      const data = await res.json();
      if (res.ok && data.sessionId) {
        router.push(`/play/${data.sessionId}`);
      } else {
        setActionError(data.error ?? "Gagal membuat sesi baru");
      }
    } catch {
      setActionError("Gagal konek ke server");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="text-slate-400 animate-pulse">Memuat ruang main...</div>
      </main>
    );
  }

  if (fatalError || !state) {
    return (
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="p-6 rounded-2xl border border-slate-200 bg-white text-center max-w-sm w-full">
          <p className="text-sm text-red-600 font-medium mb-4">
            {fatalError ?? "Sesi tidak dapat dibuka"}
          </p>
          <button
            type="button"
            onClick={() => router.push("/lobby")}
            className="w-full py-3 rounded-xl bg-blue-500 hover:bg-blue-600 text-white text-sm font-medium min-h-[48px]"
          >
            Kembali ke Lobby
          </button>
        </div>
      </main>
    );
  }

  const modeLabel =
    state.session.mode === "kenal"
      ? "Seberapa Kenal"
      : state.session.mode === "gambar"
        ? "Tebak Gambar"
        : "Kotak Jujur";

  return (
    <main className="flex-1 flex flex-col px-4 py-5 pb-24 max-w-sm mx-auto w-full">
      <header className="mb-5">
        <div className="h-1 w-14 rounded-full bg-gradient-to-r from-blue-500 to-pink-400 mb-3" />
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {modeLabel}
            </h1>
            {state.partner && state.session.status === "playing" && (
              <p className="text-xs text-slate-500">
                Main bareng {state.partner.nickname}{" "}
                {!state.partner.online && !state.partner.left && (
                  <span className="text-amber-600">· (offline)</span>
                )}
              </p>
            )}
          </div>
          {state.session.status !== "finished" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleLeave()}
              className="text-xs text-slate-500 hover:text-slate-700 px-3 py-2 rounded-lg hover:bg-slate-100 min-h-[40px]"
            >
              Keluar
            </button>
          )}
        </div>
      </header>

      {(connectionError || chatContext?.connectionError) && (
        <div
          className="mb-4 p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800 flex items-center justify-between gap-2"
          role="status"
        >
          <span>{connectionError ?? chatContext?.connectionError}</span>
          <button
            type="button"
            onClick={() => void fetchState()}
            className="underline font-medium shrink-0"
          >
            Muat ulang
          </button>
        </div>
      )}

      {skipBanner && (
        <div
          className="mb-4 p-3 rounded-xl border border-slate-200 bg-slate-100 text-xs text-slate-700 flex items-center justify-between gap-2"
          role="status"
        >
          <span>Soal sebelumnya dilewati bersama — jawaban tidak dibuka.</span>
          <button
            type="button"
            onClick={() => setSkipBanner(false)}
            className="text-slate-500 hover:text-slate-800 font-medium"
          >
            Tutup
          </button>
        </div>
      )}

      {actionError && (
        <div
          className="mb-4 p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-700"
          role="alert"
        >
          {actionError}
        </div>
      )}

      {state.session.status === "waiting" && (
        <WaitingRoom
          mode={state.session.mode}
          me={state.me}
          partner={state.partner}
          busy={busy}
          onToggleReady={handleToggleReady}
          onLeave={() => void handleLeave()}
        />
      )}

      {state.session.status === "playing" &&
        (state.currentQuestion || state.currentDrawingRound) && (
          <>
            {state.partner?.left && (
              <div className="mb-4 p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800">
                Pasangan keluar dari sesi ini.
              </div>
            )}
            {state.session.mode === "gambar" && state.currentDrawingRound ? (
              <GambarRoundView
                key={state.currentDrawingRound.position}
                round={state.currentDrawingRound}
                totalRounds={state.session.totalQuestions}
                me={state.me}
                partner={state.partner}
                scores={state.scores}
                busy={busy}
                onSyncStrokes={handleSyncStrokes}
                onSubmitGuess={handleSubmitGuess}
                onRequestHint={handleRequestHint}
                onGiveUp={handleGiveUp}
                onNext={handleNext}
                onRefreshState={handleRefreshState}
              />
            ) : state.session.mode === "kenal" && state.currentQuestion ? (
              <KenalQuestionView
                key={state.currentQuestion.questionId}
                question={state.currentQuestion}
                totalQuestions={state.session.totalQuestions}
                me={state.me}
                partner={state.partner}
                scores={state.scores}
                busy={busy}
                onSubmitAnswer={handleSubmitKenal}
                onNext={handleNext}
              />
            ) : state.currentQuestion ? (
              <JujurQuestionView
                key={state.currentQuestion.questionId}
                question={state.currentQuestion}
                totalQuestions={state.session.totalQuestions}
                me={state.me}
                partner={state.partner}
                busy={busy}
                onSubmitAnswer={handleSubmitJujur}
                onSkip={handleSkip}
                onNext={handleNext}
              />
            ) : null}
          </>
        )}

      {state.session.status === "finished" && (
        <FinishedSummary
          mode={state.session.mode}
          me={state.me}
          partner={state.partner}
          scores={state.scores}
          history={state.history}
          drawingHistory={state.drawingHistory}
          onPlayAgain={() => void handlePlayAgain()}
          onBackToLobby={() => router.push("/lobby")}
        />
      )}
    </main>
  );
}
