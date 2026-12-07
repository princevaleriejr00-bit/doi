"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import type { GameMode } from "@/lib/questions/validator";
import { getActivePushEndpoint } from "@/lib/push/client";
import { CurhatLogo } from "@/components/curhat/CurhatLogo";

// Ubah ke true saat Curhat AI siap ditampilkan lagi di halaman Lobby
const SHOW_CURHAT_AI_IN_LOBBY = false;

interface User {
  userId: number;
  nickname: string;
  aiConsent: boolean;
  theme: "blue" | "pink";
}

interface ActiveSessionInfo {
  id: number;
  mode: GameMode;
  status: "waiting" | "playing" | "finished";
}

export default function LobbyPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [activeSession, setActiveSession] = useState<ActiveSessionInfo | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [joiningMode, setJoiningMode] = useState<GameMode | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const fetchLobbyData = useCallback(async () => {
    const [meRes, activeRes] = await Promise.all([
      fetch("/api/auth/me", { cache: "no-store" }),
      fetch("/api/sessions/active", { cache: "no-store" }),
    ]);

    if (meRes.status === 401) {
      return { unauthenticated: true as const };
    }
    if (!meRes.ok) {
      throw new Error("Gagal memuat profil");
    }

    const meData = (await meRes.json()) as User;
    let active: ActiveSessionInfo | null = null;
    if (activeRes.ok) {
      const activeJson = await activeRes.json();
      active = activeJson.activeSession ?? null;
    }

    return { unauthenticated: false as const, user: meData, active };
  }, []);

  const handleRetry = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await fetchLobbyData();
      if (result.unauthenticated) {
        router.push("/login");
        return;
      }
      setUser(result.user);
      setActiveSession(result.active);
    } catch {
      setLoadError("Gagal memuat halaman. Periksa koneksi internetmu.");
    } finally {
      setLoading(false);
    }
  }, [fetchLobbyData, router]);

  useEffect(() => {
    let active = true;
    fetchLobbyData()
      .then((result) => {
        if (!active) return;
        if (result.unauthenticated) {
          router.push("/login");
          return;
        }
        setUser(result.user);
        setActiveSession(result.active);
      })
      .catch(() => {
        if (active) {
          setLoadError("Gagal memuat halaman. Periksa koneksi internetmu.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchLobbyData, router]);

  const handleStartMode = async (mode: GameMode) => {
    if (joiningMode) return;
    setJoiningMode(mode);
    setActionError(null);

    try {
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });

      if (res.status === 401) {
        router.push("/login");
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error ?? "Gagal masuk ruang main");
        return;
      }

      router.push(`/play/${data.sessionId}`);
    } catch {
      setActionError("Gagal konek ke server. Periksa internetmu lalu coba lagi.");
    } finally {
      setJoiningMode(null);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      const endpoint = await getActivePushEndpoint();
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = await reg?.pushManager.getSubscription();
        await sub?.unsubscribe().catch(() => undefined);
      }
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(endpoint ? { endpoint } : {}),
      });
      window.dispatchEvent(new Event("berdua:auth-changed"));
      router.push("/login");
      router.refresh();
    } catch {
      setLoggingOut(false);
    }
  };

  if (loading) {
    return (
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="text-slate-400 animate-pulse">Memuat...</div>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="p-5 rounded-2xl border border-red-200 bg-white text-center max-w-sm w-full">
          <p className="text-sm text-red-600 mb-3">{loadError}</p>
          <button
            type="button"
            onClick={() => void handleRetry()}
            className="px-4 py-2 rounded-xl bg-blue-500 hover:bg-blue-600 text-white text-sm font-medium transition-colors"
          >
            Coba lagi
          </button>
        </div>
      </main>
    );
  }

  if (!user) return null;

  const isBlue = user.theme === "blue";

  return (
    <main className="flex-1 flex flex-col px-4 py-6 pb-24 max-w-sm mx-auto w-full">
      {/* Header */}
      <div className="animate-fade-in">
        <div className="h-1 w-16 rounded-full bg-gradient-to-r from-blue-500 to-pink-400 mb-6" />

        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Hai, {user.nickname}!{" "}
              <span aria-hidden="true">{isBlue ? "👑" : "🌸"}</span>
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">
              Mau ngapain hari ini?
            </p>
          </div>
          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            className="text-sm text-slate-500 hover:text-slate-700 transition-colors px-3 py-2 rounded-lg hover:bg-slate-100 min-h-[44px]"
          >
            {loggingOut ? "Keluar..." : "Keluar"}
          </button>
        </div>
      </div>

      {/* Sesi aktif jika ada */}
      {activeSession && (
        <div className="mb-5 p-4 rounded-2xl border-2 border-blue-400 bg-blue-50 animate-fade-in">
          <p className="text-xs font-semibold text-blue-800 uppercase tracking-wide">
            Sesi sedang berjalan
          </p>
          <p className="text-sm text-blue-900 mt-1">
            Mode{" "}
            <strong>
              {activeSession.mode === "kenal"
                ? "Seberapa Kenal"
                : activeSession.mode === "gambar"
                  ? "Tebak Gambar"
                  : "Kotak Jujur"}
            </strong>{" "}
            ({activeSession.status === "waiting" ? "Menunggu siap" : "Sedang main"})
          </p>
          <button
            type="button"
            onClick={() => router.push(`/play/${activeSession.id}`)}
            className="mt-3 w-full py-2.5 px-4 rounded-xl bg-blue-500 hover:bg-blue-600 text-white text-sm font-medium min-h-[44px] transition-colors"
          >
            Lanjutkan sesi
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

      {/* Mode Cards */}
      <div className="flex flex-col gap-3 animate-fade-in">
        <button
          type="button"
          disabled={joiningMode !== null}
          onClick={() => void handleStartMode("kenal")}
          className="
            text-left p-5 rounded-2xl border-2 border-slate-200 bg-white
            hover:border-blue-400 hover:bg-blue-50/40 hover:shadow-sm
            transition-all duration-150 cursor-pointer disabled:opacity-60
          "
        >
          <div className="flex items-start gap-4">
            <span className="text-2xl mt-0.5" aria-hidden="true">
              🧠
            </span>
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold text-base text-slate-900">
                  Seberapa Kenal
                </h2>
                <span className="text-xs bg-blue-100 text-blue-700 px-2.5 py-0.5 rounded-full font-medium">
                  {joiningMode === "kenal" ? "Membuka..." : "Main live"}
                </span>
              </div>
              <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                Tebak jawaban pasangan — 10 soal pilihan ganda
              </p>
            </div>
          </div>
        </button>

        <button
          type="button"
          disabled={joiningMode !== null}
          onClick={() => void handleStartMode("jujur")}
          className="
            text-left p-5 rounded-2xl border-2 border-slate-200 bg-white
            hover:border-pink-400 hover:bg-pink-50/40 hover:shadow-sm
            transition-all duration-150 cursor-pointer disabled:opacity-60
          "
        >
          <div className="flex items-start gap-4">
            <span className="text-2xl mt-0.5" aria-hidden="true">
              💬
            </span>
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold text-base text-slate-900">
                  Kotak Jujur
                </h2>
                <span className="text-xs bg-pink-100 text-pink-700 px-2.5 py-0.5 rounded-full font-medium">
                  {joiningMode === "jujur" ? "Membuka..." : "Main live"}
                </span>
              </div>
              <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                Jawab pertanyaan terbuka bareng — 5 soal bertahap
              </p>
            </div>
          </div>
        </button>

        <button
          type="button"
          disabled={joiningMode !== null}
          onClick={() => void handleStartMode("gambar")}
          className="
            text-left p-5 rounded-2xl border-2 border-slate-200 bg-white
            hover:border-blue-400 hover:bg-blue-50/40 hover:shadow-sm
            transition-all duration-150 cursor-pointer disabled:opacity-60
          "
        >
          <div className="flex items-start gap-4">
            <span className="text-2xl mt-0.5" aria-hidden="true">
              🎨
            </span>
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold text-base text-slate-900">
                  Tebak Gambar
                </h2>
                <span className="text-xs bg-amber-100 text-amber-800 px-2.5 py-0.5 rounded-full font-medium">
                  {joiningMode === "gambar" ? "Membuka..." : "Main live"}
                </span>
              </div>
              <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                Melukis di papan tulis &amp; tebak bergantian — 2 menit per ronde
              </p>
            </div>
          </div>
        </button>

        {SHOW_CURHAT_AI_IN_LOBBY && (
          <button
            type="button"
            onClick={() => router.push("/curhat")}
            className="
              text-left p-5 rounded-2xl border-2 border-slate-200 bg-white
              hover:border-blue-300 hover:bg-slate-50 hover:shadow-sm
              transition-all duration-150 cursor-pointer
            "
          >
            <div className="flex items-start gap-4">
              <CurhatLogo size="sm" className="mt-0.5" />
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-semibold text-base text-slate-900">
                    Curhat AI
                  </h2>
                  <span className="text-xs bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full font-medium">
                    Privat
                  </span>
                </div>
                <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                  Ngobrol pribadi sama AI yang dengerin kamu
                </p>
              </div>
            </div>
          </button>
        )}
      </div>

      {/* Footer */}
      <div className="mt-auto pt-8">
        <p className="text-xs text-slate-400 text-center leading-relaxed">
          Dibuat dengan 💙 untuk kita berdua
        </p>
      </div>
    </main>
  );
}
