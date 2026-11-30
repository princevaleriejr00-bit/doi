"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import type {
  StoredCurhatMessage,
  VerifiedCitation,
} from "@/lib/curhat/types";
import { useOptionalChatContext } from "@/components/chat/ChatProvider";
import { CurhatLogo } from "@/components/curhat/CurhatLogo";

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
  history?: StoredCurhatMessage[];
}

interface UiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: VerifiedCitation[];
  isCrisisIntervention?: boolean;
  isDraft?: boolean;
}

function mapStoredHistory(history?: StoredCurhatMessage[]): UiChatMessage[] {
  if (!Array.isArray(history)) return [];
  return history.map((m) => ({
    id: `db-${m.id}`,
    role: m.role,
    content: m.content,
    citations: m.citations,
    isCrisisIntervention: m.isCrisisIntervention,
    isDraft: m.isDraft,
  }));
}

export function CurhatClient() {
  const router = useRouter();
  const chatContext = useOptionalChatContext();
  const [statusData, setStatusData] = useState<CurhatStatusResponse | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Riwayat curhat tersimpan privat per pengguna di database
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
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
      setMessages(mapStoredHistory(data.history));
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
        setMessages(mapStoredHistory(data.history));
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
    if (sending || clearing) return;
    const trimmed = inputText.trim();
    if (actionMode === "chat" && !trimmed) return;
    setConfirmClear(false);

    const tempUserId = `u-${Date.now()}`;
    const nextMessages: UiChatMessage[] =
      actionMode === "chat"
        ? [
            ...messages,
            {
              id: tempUserId,
              role: "user",
              content: trimmed,
            },
          ]
        : [
            ...messages,
            {
              id: tempUserId,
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
          messages: nextMessages.slice(-12).map((m) => ({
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

      const persistedUserId = data.userMessage?.id
        ? `db-${data.userMessage.id}`
        : tempUserId;
      const persistedAssistantId = data.assistantMessage?.id
        ? `db-${data.assistantMessage.id}`
        : `a-${Date.now()}`;

      setMessages([
        ...nextMessages.slice(0, -1),
        {
          ...nextMessages[nextMessages.length - 1],
          id: persistedUserId,
        },
        {
          id: persistedAssistantId,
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

  const handleClearHistory = async () => {
    if (sending || clearing) return;
    setClearing(true);
    setChatError(null);
    try {
      const res = await fetch("/api/curhat", { method: "DELETE" });
      if (res.status === 401) {
        router.push("/login");
        return;
      }
      if (!res.ok) {
        setChatError("Gagal menghapus riwayat curhat.");
        return;
      }
      setMessages([]);
      setConfirmClear(false);
    } catch {
      setChatError("Koneksi terganggu. Riwayat curhat belum terhapus.");
    } finally {
      setClearing(false);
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
            <CurhatLogo size="md" showStatusDot />
            <div>
              <h1 className="text-lg font-semibold text-slate-900">
                Curhat AI
              </h1>
              <p className="text-xs text-slate-500">
                Ruang pribadi {statusData.user.nickname} · tersimpan privat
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
                <CurhatLogo size="lg" variant="soft" className="mx-auto mb-3" />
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
                disabled={sending || clearing}
                onClick={() => void sendTurn("draft_message")}
                className="flex-1 py-2.5 px-3 rounded-xl border border-pink-300 bg-pink-50 hover:bg-pink-100 text-pink-900 text-xs font-medium min-h-[44px] transition-colors disabled:opacity-50"
              >
                Bantu aku ngomong ke dia
              </button>
              {messages.length > 0 &&
                (confirmClear ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={sending || clearing}
                      onClick={() => void handleClearHistory()}
                      className="py-2.5 px-3 rounded-xl border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium min-h-[44px] disabled:opacity-50"
                    >
                      {clearing ? "Menghapus..." : "Yakin hapus?"}
                    </button>
                    <button
                      type="button"
                      disabled={clearing}
                      onClick={() => setConfirmClear(false)}
                      className="py-2.5 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 text-xs min-h-[44px]"
                    >
                      Batal
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={sending || clearing}
                    onClick={() => setConfirmClear(true)}
                    className="py-2.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 text-xs min-h-[44px]"
                  >
                    Hapus chat
                  </button>
                ))}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
