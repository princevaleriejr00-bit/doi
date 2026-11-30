"use client";

import { useState, useEffect, useRef } from "react";
import { MAX_MESSAGE_LENGTH } from "@/lib/chat/types";
import {
  countChars,
  formatLocalDateSeparator,
  formatLocalTime,
  getLocalDateKey,
  parseMessageSegments,
} from "@/lib/chat/format";
import { useChatContext, type UiChatMessage } from "./ChatProvider";

export function ChatPanel() {
  const {
    user,
    messages,
    lastReadByPartner,
    panelOpen,
    setPanelOpen,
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
    pushStatus,
    pushBusy,
    pushMessage,
    enablePushNotifications,
    disablePushNotifications,
    draftText,
    setDraftText,
    clearDraft,
  } = useChatContext();

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [busyMessageId, setBusyMessageId] = useState<number | null>(null);
  const [showNotifDrawer, setShowNotifDrawer] = useState(false);
  const [viewportStyle, setViewportStyle] = useState<{
    bottomOffsetPx: number;
    maxHeightPx: number | null;
  }>({ bottomOffsetPx: 0, maxHeightPx: null });

  const listRef = useRef<HTMLDivElement | null>(null);
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const prevLengthRef = useRef(0);
  const loadingOlderScrollRef = useRef<number | null>(null);

  // Tangani keyboard HP lewat visualViewport agar kotak ketik tidak pernah tertutup
  useEffect(() => {
    if (!panelOpen || typeof window === "undefined") return;

    const updateViewport = () => {
      const vv = window.visualViewport;
      if (!vv) {
        setViewportStyle({ bottomOffsetPx: 0, maxHeightPx: null });
        return;
      }
      const keyboardHeight = Math.max(
        0,
        window.innerHeight - vv.height - vv.offsetTop
      );
      const isMobile = window.innerWidth < 640;
      const available = isMobile
        ? Math.max(240, Math.floor(vv.height * (keyboardHeight > 80 ? 0.88 : 0.58)))
        : Math.min(520, Math.max(300, Math.floor(vv.height * 0.78)));

      setViewportStyle({
        bottomOffsetPx: keyboardHeight,
        maxHeightPx: available,
      });
    };

    updateViewport();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateViewport);
    vv?.addEventListener("scroll", updateViewport);
    window.addEventListener("resize", updateViewport);

    return () => {
      vv?.removeEventListener("resize", updateViewport);
      vv?.removeEventListener("scroll", updateViewport);
      window.removeEventListener("resize", updateViewport);
    };
  }, [panelOpen]);

  // Auto-scroll ke bawah saat buka panel atau ada pesan baru masuk (kecuali saat memuat pesan lama)
  useEffect(() => {
    if (!panelOpen) return;

    if (loadingOlderScrollRef.current !== null && listRef.current) {
      const delta = listRef.current.scrollHeight - loadingOlderScrollRef.current;
      listRef.current.scrollTop = Math.max(0, delta);
      loadingOlderScrollRef.current = null;
      prevLengthRef.current = messages.length;
      return;
    }

    if (messages.length !== prevLengthRef.current) {
      bottomAnchorRef.current?.scrollIntoView({ behavior: "smooth" });
      prevLengthRef.current = messages.length;
    }
  }, [panelOpen, messages.length]);

  useEffect(() => {
    if (panelOpen && draftText) {
      inputRef.current?.focus();
    }
  }, [panelOpen, draftText]);

  if (!user || !panelOpen) return null;

  const isBlue = user.theme === "blue";
  const charCount = countChars(draftText);
  const trimmedEmpty = draftText.trim().length === 0;
  const overLimit = charCount > MAX_MESSAGE_LENGTH;

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (trimmedEmpty || overLimit) return;
    const textToSend = draftText;
    clearDraft();
    await sendMessage(textToSend);
    bottomAnchorRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const handleLoadOlderClick = async () => {
    if (listRef.current) {
      loadingOlderScrollRef.current = listRef.current.scrollHeight;
    }
    await loadOlderMessages();
  };

  const handleDeleteClick = async (messageId: number) => {
    if (confirmDeleteId !== messageId) {
      setConfirmDeleteId(messageId);
      return;
    }
    setBusyMessageId(messageId);
    await deleteMessage(messageId);
    setConfirmDeleteId(null);
    setBusyMessageId(null);
  };

  const handleToggleRemember = async (msg: UiChatMessage) => {
    setBusyMessageId(msg.id);
    await toggleRemembered(msg.id, !msg.remembered);
    setBusyMessageId(null);
  };

  const renderMessageStatus = (msg: UiChatMessage) => {
    if (!msg.isOwn || msg.isDeleted) return null;
    if (msg.localStatus === "sending") {
      return <span className="text-[10px] text-white/80">Mengirim...</span>;
    }
    if (msg.localStatus === "queued") {
      return (
        <span className="text-[10px] text-amber-100">Menunggu koneksi</span>
      );
    }
    if (msg.localStatus === "failed") {
      return (
        <span className="inline-flex items-center gap-1.5 text-[10px] text-rose-100">
          <span>Gagal</span>
          <button
            type="button"
            onClick={() => void retryMessage(msg.clientId)}
            className="underline font-semibold text-white hover:text-rose-100"
          >
            Kirim ulang
          </button>
        </span>
      );
    }
    if (msg.id > 0 && msg.id <= lastReadByPartner) {
      return <span className="text-[10px] text-white/95">Dibaca ✓✓</span>;
    }
    if (msg.id > 0) {
      return <span className="text-[10px] text-white/80">Terkirim ✓</span>;
    }
    return null;
  };

  // Kelompokkan pesan dengan pemisah tanggal lokal
  const itemsWithDates: Array<
    | { kind: "date"; key: string; label: string }
    | { kind: "msg"; msg: UiChatMessage }
  > = [];

  let lastDateKey: string | null = null;
  for (const msg of messages) {
    const dKey = getLocalDateKey(msg.createdAt);
    if (dKey !== lastDateKey) {
      lastDateKey = dKey;
      itemsWithDates.push({
        kind: "date",
        key: `date-${dKey}`,
        label: formatLocalDateSeparator(msg.createdAt),
      });
    }
    itemsWithDates.push({ kind: "msg", msg });
  }

  return (
    <section
      aria-label="Panel chat berdua"
      data-testid="chat-panel"
      style={{
        bottom: viewportStyle.bottomOffsetPx > 0 ? viewportStyle.bottomOffsetPx : undefined,
        height: viewportStyle.maxHeightPx ? `${viewportStyle.maxHeightPx}px` : undefined,
      }}
      className={`
        fixed z-50 flex flex-col bg-white border border-slate-200 shadow-2xl
        inset-x-0 bottom-0 h-[56dvh] rounded-t-3xl
        sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-[380px] sm:h-[500px] sm:rounded-2xl
        pb-[env(safe-area-inset-bottom)]
      `}
    >
      {/* Header panel */}
      <header className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-base" aria-hidden="true">
            💬
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 truncate">
              Chat Berdua
            </h2>
            {isOffline ? (
              <p className="text-[11px] text-amber-600 truncate">
                Offline
                {offlineQueueLength > 0
                  ? ` · ${offlineQueueLength} pesan menunggu`
                  : ""}
              </p>
            ) : connectionError ? (
              <p className="text-[11px] text-amber-600 truncate">
                {connectionError}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowNotifDrawer((v) => !v)}
            title="Pengaturan notifikasi"
            aria-label="Pengaturan notifikasi chat"
            aria-expanded={showNotifDrawer}
            className={`text-xs px-2.5 py-1.5 rounded-lg min-h-[36px] transition-colors ${
              showNotifDrawer
                ? "bg-blue-50 text-blue-700 font-medium"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {pushStatus === "subscribed"
              ? "🔔 Aktif"
              : notificationsEnabled
              ? "🔔 Notif"
              : "🔕 Notif"}
          </button>

          <button
            type="button"
            onClick={() => setPanelOpen(false)}
            aria-label="Tutup panel chat"
            className="text-sm font-medium px-2.5 py-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 min-h-[36px]"
          >
            ✕
          </button>
        </div>
      </header>

      {/* Pengaturan notifikasi (suara/getar + Web Push + petunjuk iOS) */}
      {showNotifDrawer && (
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs flex flex-col gap-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-700 font-medium">
              Suara & getar dalam website
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={notificationsEnabled}
              onClick={() => setNotificationsEnabled(!notificationsEnabled)}
              className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                notificationsEnabled
                  ? "bg-blue-500 text-white"
                  : "bg-slate-200 text-slate-600"
              }`}
            >
              {notificationsEnabled ? "Nyala" : "Mati"}
            </button>
          </div>

          <div className="pt-2 border-t border-slate-200 flex flex-col gap-1.5">
            {pushStatus === "ios_install_required" && (
              <p className="text-slate-600 leading-relaxed">
                <strong>Pengguna iPhone/iPad:</strong> notifikasi saat website
                ditutup butuh aplikasi ditambahkan ke Layar Utama dulu. Ketuk{" "}
                <strong>Bagikan (Share)</strong> di Safari, pilih{" "}
                <strong>Tambahkan ke Layar Utama</strong>, lalu buka lagi dari
                ikon Layar Utama untuk mengaktifkan notifikasi.
              </p>
            )}

            {pushStatus === "denied" && (
              <p className="text-amber-700 leading-relaxed">
                Izin notifikasi diblokir browser. Kamu bisa ubah di pengaturan
                situs browser. Chat tetap berjalan normal.
              </p>
            )}

            {pushStatus === "unsupported" && (
              <p className="text-slate-500 leading-relaxed">
                Browser ini belum mendukung Web Push. Chat & notifikasi dalam
                website tetap berfungsi.
              </p>
            )}

            {pushStatus === "server_disabled" && (
              <p className="text-slate-500 leading-relaxed">
                Notifikasi saat website ditutup belum dikonfigurasi di server.
                Chat tetap berfungsi normal.
              </p>
            )}

            {(pushStatus === "prompt" || pushStatus === "loading") && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">
                  Terima notif &ldquo;Pesan baru&rdquo; saat web ditutup
                </span>
                <button
                  type="button"
                  disabled={pushBusy || pushStatus === "loading"}
                  onClick={() => void enablePushNotifications()}
                  className="px-3 py-1.5 rounded-lg bg-blue-500 hover:bg-blue-600 text-white font-medium shrink-0 disabled:opacity-50"
                >
                  {pushBusy ? "Memproses..." : "Aktifkan notifikasi"}
                </button>
              </div>
            )}

            {pushStatus === "subscribed" && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-green-700 font-medium">
                  Notifikasi push aktif di perangkat ini ✓
                </span>
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void disablePushNotifications()}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 shrink-0 disabled:opacity-50"
                >
                  Matikan
                </button>
              </div>
            )}

            {pushMessage && (
              <p className="text-[11px] text-slate-600">{pushMessage}</p>
            )}
          </div>
        </div>
      )}

      {/* Daftar pesan */}
      <div
        ref={listRef}
        className="flex-1 overflow-y-auto px-3.5 py-3 flex flex-col gap-2.5 bg-slate-50/70"
      >
        {hasOlderMessages && (
          <button
            type="button"
            disabled={loadingOlder}
            onClick={() => void handleLoadOlderClick()}
            className="self-center text-xs text-blue-600 hover:text-blue-800 bg-white border border-slate-200 px-3 py-1.5 rounded-full shadow-xs disabled:opacity-50"
          >
            {loadingOlder ? "Memuat..." : "Muat pesan sebelumnya"}
          </button>
        )}

        {loadingInitial && messages.length === 0 && (
          <p className="text-xs text-slate-400 text-center py-6 animate-pulse">
            Memuat pesan...
          </p>
        )}

        {!loadingInitial && messages.length === 0 && (
          <p className="text-xs text-slate-500 text-center py-8 px-4 leading-relaxed">
            Belum ada obrolan. Mulai kirim sapaan ke pasanganmu di sini 💙💗
          </p>
        )}

        {itemsWithDates.map((item) => {
          if (item.kind === "date") {
            return (
              <div
                key={item.key}
                className="self-center my-1 px-2.5 py-0.5 rounded-full bg-slate-200/80 text-[10px] font-medium text-slate-600"
              >
                {item.label}
              </div>
            );
          }

          const msg = item.msg;
          const isOwn = msg.isOwn;
          const isDeleted = msg.isDeleted;
          const busy = busyMessageId === msg.id;

          if (isDeleted) {
            return (
              <div
                key={msg.clientId}
                className={`max-w-[80%] px-3 py-2 rounded-2xl border border-slate-200 bg-slate-100 text-xs italic text-slate-400 ${
                  isOwn ? "self-end" : "self-start"
                }`}
              >
                Pesan dihapus
              </div>
            );
          }

          const segments = parseMessageSegments(msg.body);
          const bubbleColors = isOwn
            ? isBlue
              ? "bg-blue-500 text-white"
              : "bg-pink-500 text-white"
            : "bg-white border border-slate-200 text-slate-800";

          return (
            <div
              key={msg.clientId}
              className={`flex flex-col max-w-[84%] ${
                isOwn ? "self-end items-end" : "self-start items-start"
              }`}
            >
              <div
                className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed break-words shadow-xs ${bubbleColors}`}
              >
                {!isOwn && (
                  <p className="text-[10px] font-semibold text-slate-500 mb-0.5">
                    {msg.senderNickname}
                  </p>
                )}

                <p className="whitespace-pre-wrap">
                  {segments.map((seg, i) =>
                    seg.type === "link" ? (
                      <a
                        key={i}
                        href={seg.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`underline break-all ${
                          isOwn ? "text-white" : "text-blue-600"
                        }`}
                      >
                        {seg.value}
                      </a>
                    ) : (
                      <span key={i}>{seg.value}</span>
                    )
                  )}
                </p>

                <div
                  className={`mt-1 flex items-center justify-end gap-2 ${
                    isOwn ? "text-white/80" : "text-slate-400"
                  }`}
                >
                  {msg.remembered && (
                    <span
                      className="text-[10px] font-medium"
                      title="Ditandai untuk AI"
                    >
                      ⭐ Diingat
                    </span>
                  )}
                  <span className="text-[10px]">
                    {formatLocalTime(msg.createdAt)}
                  </span>
                  {renderMessageStatus(msg)}
                </div>
              </div>

              {/* Aksi milik penulis pesan saja */}
              {isOwn && msg.id > 0 && (
                <div className="flex items-center gap-2.5 mt-1 px-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleRemember(msg)}
                    className={`text-[11px] transition-colors ${
                      msg.remembered
                        ? "text-amber-600 font-medium"
                        : "text-slate-400 hover:text-slate-700"
                    }`}
                  >
                    {msg.remembered ? "Batal ingat" : "Ingat ini"}
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteClick(msg.id)}
                    onBlur={() => {
                      if (confirmDeleteId === msg.id) setConfirmDeleteId(null);
                    }}
                    className={`text-[11px] transition-colors ${
                      confirmDeleteId === msg.id
                        ? "text-red-600 font-semibold"
                        : "text-slate-400 hover:text-red-600"
                    }`}
                  >
                    {confirmDeleteId === msg.id ? "Yakin hapus?" : "Hapus"}
                  </button>
                </div>
              )}
            </div>
          );
        })}

        <div ref={bottomAnchorRef} />
      </div>

      {/* Kotak ketik */}
      <form
        onSubmit={handleSubmit}
        className="px-3 py-2.5 border-t border-slate-200 bg-white shrink-0"
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={1}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder="Ketik pesan..."
            aria-label="Ketik pesan chat"
            className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none resize-none max-h-24"
          />

          <button
            type="submit"
            disabled={trimmedEmpty || overLimit}
            className={`px-4 py-2 rounded-xl font-medium text-white text-sm min-h-[40px] disabled:opacity-40 transition-colors shrink-0 ${
              isBlue
                ? "bg-blue-500 hover:bg-blue-600"
                : "bg-pink-500 hover:bg-pink-600"
            }`}
          >
            Kirim
          </button>
        </div>

        {(charCount > 800 || overLimit) && (
          <p
            className={`text-[11px] mt-1 text-right ${
              overLimit ? "text-red-600 font-medium" : "text-slate-400"
            }`}
          >
            {charCount}/{MAX_MESSAGE_LENGTH} karakter
          </p>
        )}
      </form>
    </section>
  );
}
