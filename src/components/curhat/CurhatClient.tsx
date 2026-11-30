"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import type { VerifiedCitation } from "@/lib/curhat/types";
import { useOptionalChatContext } from "@/components/chat/ChatProvider";

interface CurhatStatusResponse {
  available: boolean;
  unavailableMessage: string | null;
  user: {
    nickname: string;
    theme: "blue" | "pink";
  };
  partner: {
    nickname: string;
  } | null;
}

interface UiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: VerifiedCitation[];
  isCrisisIntervention?: boolean;
  isDraft?: boolean;
}

export function CurhatClient() {
  const router = useRouter();
  const chatContext = useOptionalChatContext();
  const [statusData, setStatusData] = useState<CurhatStatusResponse | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Semua chat curhat HANYA disimpan di state memori React (hilang saat reload/tutup)
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const fetchStatus = useCallback(async (): Promise<CurhatStatusResponse | null> => {
    const res = await fetch("/api/curhat", { cache: "no-store" });
    if (res.status === 401) {
      return null;
    }
    if (!res.ok) {
      throw new Error("Gagal memuat curhat");
    }
    return (await res.json()) as CurhatStatusResponse;
  }, []);

  const handleRetry = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchStatus();
      if (!data) {
        router.push("/login");
        return;
      }
      setStatusData(data);
    } catch {
      setLoadError("Gagal memuat halaman Curhat. Periksa koneksi internetmu.");
    } finally {
      setLoading(false);
    }
  }, [fetchStatus, router]);

  useEffect(() => {
    let active = true;
    fetchStatus()
      .then((data) => {
        if (!active) return;
        if (!data) {
          router.push("/login");
          return;
        }
        setStatusData(data);
      })
      .catch(() => {
        if (active) {
          setLoadError(
            "Gagal memuat halaman Curhat. Periksa koneksi internetmu."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchStatus, router]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sending]);

  const sendTurn = async (actionMode: "chat" | "draft_message") => {
    if (sending) return;
    const trimmed = inputText.trim();
    if (actionMode === "chat" && !trimmed) return;

    const nextMessages: UiChatMessage[] =
      actionMode === "chat"
        ? [
            ...messages,
            {
              id: `u-${Date.now()}`,
              role: "user",
              content: trimmed,
            },
          ]
        : [
            ...messages,
            {
              id: `u-${Date.now()}`,
              role: "user",
              content:
                trimmed ||
                "Bantu aku nyusun draf pesan untuk ngomong ke pasanganku.",
            },
          ];

    setMessages(nextMessages);
    if (actionMode === "chat" || trimmed) {
      setInputText("");
    }
    setSending(true);
    setChatError(null);

    try {
      const res = await fetch("/api/curhat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actionMode,
          messages: nextMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (res.status === 401) {
        router.push("/login");
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setChatError(data.error ?? "Curhat sedang tidak tersedia");
        return;
      }

      setMessages([
        ...nextMessages,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: String(data.reply),
          citations: Array.isArray(data.citations) ? data.citations : [],
          isCrisisIntervention: Boolean(data.isCrisisIntervention),
          isDraft: actionMode === "draft_message" && !data.isCrisisIntervention,
        },
      ]);
    } catch {
      setChatError("Koneksi terganggu. Pesan tidak terkirim.");
    } finally {
      setSending(false);
    }
  };

  const handleCopy = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setChatError("Gagal menyalin otomatis. Kamu bisa salin teksnya manual.");
    }
  };

  if (loading) {
    return (
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="text-slate-400 animate-pulse">Memuat Curhat AI...</div>
      </main>
    );
  }

  if (loadError || !statusData) {
    return (
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="p-5 rounded-2xl border border-red-200 bg-white text-center max-w-sm w-full">
          <p className="text-sm text-red-600 mb-3">
            {loadError ?? "Halaman tidak dapat dimuat"}
          </p>
          <button
            type="button"
            onClick={() => void handleRetry()}
            className="px-4 py-2.5 rounded-xl bg-blue-500 hover:bg-blue-600 text-white text-sm font-medium min-h-[44px]"
          >
            Coba lagi
          </button>
        </div>
      </main>
    );
  }

  const isBlue = statusData.user.theme === "blue";

  return (
    <main className="flex-1 flex flex-col px-4 py-5 pb-24 max-w-sm mx-auto w-full">
      {/* Header */}
      <header className="mb-4">
        <div className="h-1 w-14 rounded-full bg-gradient-to-r from-blue-500 to-pink-400 mb-3" />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            {/* Logo Curhat AI */}
            <div className="relative flex-shrink-0 w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 to-pink-400 flex items-center justify-center shadow-md">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                className="w-6 h-6 text-white"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {/* Chat bubble */}
                <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                {/* Heart inside */}
                <path d="M14.5 9.2c-.6-.7-1.6-.8-2.3-.3a1.7 1.7 0 0 0-.2.2 1.7 1.7 0 0 0-2.5.1c-.6.7-.6 1.8.1 2.5L12 14l2.4-2.3c.7-.7.7-1.8.1-2.5z" fill="currentColor" stroke="none" />
              </svg>
              {/* Sparkle dot */}
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-green-400 border-2 border-white" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900">
                Curhat AI
              </h1>
              <p className="text-xs text-slate-500">
                Ruang pribadi {statusData.user.nickname} · tidak tersimpan
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => router.push("/lobby")}
            className="text-xs text-slate-500 hover:text-slate-800 px-3 py-2 rounded-lg hover:bg-slate-100 min-h-[40px]"
          >
            Kembali
          </button>
        </div>
      </header>

      {/* Jika model OpenRouter privacy-compliant tidak tersedia */}
      {!statusData.available ? (
        <section className="p-5 rounded-2xl border border-amber-200 bg-amber-50 text-center animate-fade-in">
          <p className="text-base font-semibold text-amber-900">
            {statusData.unavailableMessage ?? "Curhat sedang tidak tersedia"}
          </p>
          <p className="text-xs text-amber-800 mt-2 leading-relaxed">
            Fitur curhat hanya berjalan melalui penyedia AI dengan kebijakan
            tanpa pengumpulan data. Saat ini layanan tersebut belum tersedia.
          </p>
          <button
            type="button"
            onClick={() => router.push("/lobby")}
            className="mt-4 w-full py-3 rounded-xl bg-white border border-amber-300 text-amber-900 text-sm font-medium min-h-[44px]"
          >
            Kembali ke Lobby
          </button>
        </section>
      ) : (
        /* Area Chat Memori Halaman */
        <section className="flex-1 flex flex-col gap-3 min-h-[320px]">
          <div className="flex-1 flex flex-col gap-3 overflow-y-auto pb-2">
            {messages.length === 0 && (
              <div className="p-5 rounded-2xl border border-slate-200 bg-white text-sm text-slate-600 leading-relaxed text-center">
                <div className="w-14 h-14 mx-auto mb-3 rounded-full bg-gradient-to-br from-blue-100 to-pink-100 flex items-center justify-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    className="w-7 h-7 text-blue-500"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                    <path d="M14.5 9.2c-.6-.7-1.6-.8-2.3-.3a1.7 1.7 0 0 0-.2.2 1.7 1.7 0 0 0-2.5.1c-.6.7-.6 1.8.1 2.5L12 14l2.4-2.3c.7-.7.7-1.8.1-2.5z" fill="currentColor" stroke="none" />
                  </svg>
                </div>
                <p className="font-medium text-slate-800 mb-1">Halo, {statusData.user.nickname} 👋</p>
                <p>Ceritain aja pelan-pelan apa yang lagi kamu rasain. Aku di sini buat dengerin tanpa menghakimi.</p>
              </div>
            )}

            {messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div
                    key={msg.id}
                    className={`self-end max-w-[85%] px-4 py-3 rounded-2xl text-sm text-white whitespace-pre-wrap leading-relaxed ${
                      isBlue ? "bg-blue-500" : "bg-pink-500"
                    }`}
                  >
                    {msg.content}
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  className={`self-start max-w-[92%] p-4 rounded-2xl border text-sm leading-relaxed ${
                    msg.isCrisisIntervention
                      ? "border-amber-300 bg-amber-50 text-amber-950"
                      : "border-slate-200 bg-white text-slate-800 shadow-sm"
                  }`}
                >
                  {msg.isDraft && (
                    <span className="inline-block text-[11px] font-semibold text-pink-700 bg-pink-100 px-2 py-0.5 rounded-full mb-2">
                      Draf pesan untuk pasangan
                    </span>
                  )}
                  <p className="whitespace-pre-wrap">{msg.content}</p>

                  {msg.isDraft && (
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.content)}
                        className="text-xs font-medium text-blue-600 hover:text-blue-800 underline"
                      >
                        {copiedId === msg.id ? "Tersalin ✓" : "Salin pesan"}
                      </button>
                      {chatContext && (
                        <button
                          type="button"
                          onClick={() => chatContext.insertDraft(msg.content)}
                          className="text-xs font-medium text-pink-600 hover:text-pink-800 underline"
                        >
                          Masukkan ke chat
                        </button>
                      )}
                    </div>
                  )}

                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-100">
                      <p className="text-[11px] font-semibold text-slate-500 mb-2">
                        Berdasarkan jawaban ini:
                      </p>
                      <div className="flex flex-col gap-2">
                        {msg.citations.map((c) => (
                          <div
                            key={c.factId}
                            className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700"
                          >
                            <p className="font-medium text-slate-800">
                              {c.questionText}
                            </p>
                            <p className="mt-1">
                              <strong>
                                {c.respondentNickname} (
                                {c.isCurrentUser ? "Kamu" : "Pasangan"}):
                              </strong>{" "}
                              {c.answerText}
                            </p>
                            <p className="text-[10px] text-slate-400 mt-0.5">
                              {c.dateLabel}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {sending && (
              <div className="self-start px-4 py-3 rounded-2xl border border-slate-200 bg-white text-xs text-slate-400 animate-pulse">
                Sedang mendengarkan dan merangkai balasan...
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {chatError && (
            <div
              className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-700"
              role="alert"
            >
              {chatError}
            </div>
          )}

          {/* Input & Aksi */}
          <div className="flex flex-col gap-2 pt-2 border-t border-slate-200">
            <div className="flex gap-2">
              <textarea
                rows={2}
                maxLength={1500}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendTurn("chat");
                  }
                }}
                placeholder="Tulis unek-unekmu di sini..."
                aria-label="Pesan curhat"
                disabled={sending}
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none resize-none"
              />
              <button
                type="button"
                disabled={!inputText.trim() || sending}
                onClick={() => void sendTurn("chat")}
                className={`px-4 rounded-xl font-medium text-white text-sm min-h-[48px] disabled:opacity-40 transition-colors ${
                  isBlue
                    ? "bg-blue-500 hover:bg-blue-600"
                    : "bg-pink-500 hover:bg-pink-600"
                }`}
              >
                Kirim
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendTurn("draft_message")}
                className="flex-1 py-2.5 px-3 rounded-xl border border-pink-300 bg-pink-50 hover:bg-pink-100 text-pink-900 text-xs font-medium min-h-[44px] transition-colors disabled:opacity-50"
              >
                Bantu aku ngomong ke dia
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => setMessages([])}
                  className="py-2.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 text-xs min-h-[44px]"
                >
                  Hapus chat
                </button>
              )}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
