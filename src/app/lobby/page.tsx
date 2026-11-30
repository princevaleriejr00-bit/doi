"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";

interface User {
  userId: number;
  nickname: string;
  aiConsent: boolean;
  theme: "blue" | "pink";
}

const MODES = [
  {
    id: "kenal",
    emoji: "🧠",
    title: "Seberapa Kenal",
    desc: "Tebak jawaban pasangan — 10 soal pilihan ganda",
  },
  {
    id: "jujur",
    emoji: "💬",
    title: "Kotak Jujur",
    desc: "Jawab pertanyaan terbuka bareng — 5 soal",
  },
  {
    id: "curhat",
    emoji: "🫂",
    title: "Curhat AI",
    desc: "Ngobrol pribadi sama AI yang dengerin kamu",
  },
];

export default function LobbyPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const fetchMe = useCallback(async (): Promise<User | null> => {
    const res = await fetch("/api/auth/me", { cache: "no-store" });
    if (res.status === 401) {
      return null;
    }
    if (!res.ok) {
      throw new Error("Gagal memuat profil");
    }
    return (await res.json()) as User;
  }, []);

  const handleRetryMe = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchMe();
      if (!data) {
        router.push("/login");
        return;
      }
      setUser(data);
    } catch {
      setLoadError("Gagal memuat halaman. Periksa koneksi internetmu.");
    } finally {
      setLoading(false);
    }
  }, [fetchMe, router]);

  useEffect(() => {
    let active = true;
    fetchMe()
      .then((data) => {
        if (!active) return;
        if (!data) {
          router.push("/login");
          return;
        }
        setUser(data);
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
  }, [fetchMe, router]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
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
            onClick={() => void handleRetryMe()}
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
    <main className="flex-1 flex flex-col px-4 py-6 max-w-sm mx-auto w-full">
      {/* Header */}
      <div className="animate-fade-in">
        <div className="h-1 w-16 rounded-full bg-gradient-to-r from-blue-500 to-pink-400 mb-6" />

        <div className="flex items-center justify-between mb-8">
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

      {/* Mode Cards */}
      <div className="flex flex-col gap-3 animate-fade-in">
        {MODES.map((mode) => (
          <button
            key={mode.id}
            type="button"
            disabled
            className="
              text-left p-5 rounded-2xl border border-slate-200 bg-white
              transition-all duration-150
              opacity-60 cursor-not-allowed
              hover:shadow-sm
            "
          >
            <div className="flex items-start gap-4">
              <span className="text-2xl mt-0.5" aria-hidden="true">
                {mode.emoji}
              </span>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="font-medium text-base text-slate-900">
                    {mode.title}
                  </h2>
                  <span className="text-xs bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">
                    Segera hadir
                  </span>
                </div>
                <p className="text-sm text-slate-500 mt-1 leading-relaxed">
                  {mode.desc}
                </p>
              </div>
            </div>
          </button>
        ))}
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
