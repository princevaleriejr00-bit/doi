"use client";

import type { PlayerView } from "@/lib/game/types";
import type { GameMode } from "@/lib/questions/validator";

interface WaitingRoomProps {
  mode: GameMode;
  me: PlayerView;
  partner: PlayerView | null;
  busy: boolean;
  onToggleReady: () => void;
  onLeave: () => void;
}

const MODE_META: Record<GameMode, { title: string; emoji: string }> = {
  kenal: { title: "Seberapa Kenal", emoji: "🧠" },
  jujur: { title: "Kotak Jujur", emoji: "💬" },
  gambar: { title: "Tebak Gambar", emoji: "🎨" },
};

export function WaitingRoom({
  mode,
  me,
  partner,
  busy,
  onToggleReady,
  onLeave,
}: WaitingRoomProps) {
  const { title: modeTitle, emoji: modeEmoji } = MODE_META[mode];

  return (
    <section className="flex flex-col gap-5 animate-fade-in">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-xl" aria-hidden="true">
            {modeEmoji}
          </span>
          <h2 className="text-lg font-semibold text-slate-900">{modeTitle}</h2>
        </div>
        <p className="text-sm text-slate-500 leading-relaxed">
          Tunggu pasangan masuk ke ruang ini, lalu klik <strong>Siap</strong>{" "}
          barengan untuk mulai.
        </p>
      </div>

      {/* Status dua pemain */}
      <div className="grid grid-cols-2 gap-3">
        <PlayerSlotCard label="Kamu" player={me} />
        <PlayerSlotCard label="Pasangan" player={partner} />
      </div>

      {partner?.left && (
        <div
          className="p-4 rounded-2xl border border-amber-200 bg-amber-50 text-sm text-amber-800"
          role="status"
        >
          Pasangan keluar dari ruang ini. Kamu bisa tunggu atau keluar dulu.
        </div>
      )}

      {/* Aksi */}
      <div className="flex flex-col gap-3 mt-2">
        <button
          type="button"
          disabled={busy}
          onClick={onToggleReady}
          className={`w-full py-3.5 px-6 rounded-xl font-medium text-white min-h-[48px] transition-colors duration-150 disabled:opacity-50 ${me.ready
              ? "bg-slate-600 hover:bg-slate-700"
              : me.theme === "blue"
                ? "bg-blue-500 hover:bg-blue-600"
                : "bg-pink-500 hover:bg-pink-600"
            }`}
        >
          {busy
            ? "Memproses..."
            : me.ready
              ? "Batal siap"
              : "Siap main!"}
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onLeave}
          className="w-full py-3 px-6 rounded-xl font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 min-h-[48px] transition-colors duration-150"
        >
          Keluar ke lobby
        </button>
      </div>
    </section>
  );
}

function PlayerSlotCard({
  label,
  player,
}: {
  label: string;
  player: PlayerView | null;
}) {
  if (!player || player.left) {
    return (
      <div className="p-4 rounded-2xl border-2 border-dashed border-slate-200 bg-white text-center flex flex-col items-center justify-center min-h-[120px]">
        <span className="text-xs font-medium text-slate-400 uppercase tracking-wide">
          {label}
        </span>
        <p className="text-sm text-slate-500 mt-2 animate-pulse">
          Menunggu masuk...
        </p>
      </div>
    );
  }

  const isBlue = player.theme === "blue";
  const borderBg = player.ready
    ? isBlue
      ? "border-blue-500 bg-blue-50"
      : "border-pink-500 bg-pink-50"
    : "border-slate-200 bg-white";

  return (
    <div
      className={`p-4 rounded-2xl border-2 text-center flex flex-col items-center justify-center min-h-[120px] transition-colors duration-150 ${borderBg}`}
    >
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <p className="font-semibold text-base text-slate-900 mt-1">
        {player.nickname}
      </p>
      <span
        className={`mt-2 text-xs font-medium px-2.5 py-0.5 rounded-full ${player.ready
            ? "bg-green-100 text-green-700"
            : "bg-slate-100 text-slate-600"
          }`}
      >
        {player.ready ? "Siap ✓" : "Belum siap"}
      </span>
      {!player.online && (
        <span className="mt-1 text-[11px] text-amber-600">
          Koneksi terputus...
        </span>
      )}
    </div>
  );
}
