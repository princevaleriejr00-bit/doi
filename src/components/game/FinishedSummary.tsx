"use client";

import type {
  DrawingHistoryItem,
  PlayerView,
  SessionHistoryItem,
} from "@/lib/game/types";
import type { GameMode } from "@/lib/questions/validator";
import { DrawingCanvas } from "./DrawingCanvas";

interface FinishedSummaryProps {
  mode: GameMode;
  me: PlayerView;
  partner: PlayerView | null;
  scores: { myScore: number; partnerScore: number; maxScore: number };
  history: SessionHistoryItem[];
  drawingHistory?: DrawingHistoryItem[];
  onPlayAgain: () => void;
  onBackToLobby: () => void;
}

export function FinishedSummary({
  mode,
  me,
  partner,
  scores,
  history,
  drawingHistory = [],
  onPlayAgain,
  onBackToLobby,
}: FinishedSummaryProps) {
  const revealedHistory = history.filter(
    (item) => !item.skipped && item.myAnswer !== null && item.partnerAnswer !== null
  );
  const showScoreboard = mode === "kenal" || mode === "gambar";

  return (
    <section className="flex flex-col gap-5 animate-fade-in">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 text-center">
        <div className="text-3xl mb-2" aria-hidden="true">
          {mode === "kenal" ? "🎉" : mode === "gambar" ? "🎨" : "🤍"}
        </div>
        <h2 className="text-xl font-semibold text-slate-900">
          {mode === "kenal"
            ? "Sesi Seberapa Kenal Selesai!"
            : mode === "gambar"
              ? "Sesi Tebak Gambar Selesai!"
              : "Sesi Kotak Jujur Selesai"}
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          {mode === "kenal"
            ? "Ini skor tebakan kalian berdua:"
            : mode === "gambar"
              ? "Skor penebak dari ronde yang berhasil ditebak:"
              : "Terima kasih sudah saling mendengarkan dengan jujur."}
        </p>

        {showScoreboard && (
          <div className="grid grid-cols-2 gap-3 mt-5">
            <div
              className={`p-4 rounded-xl border ${me.theme === "blue"
                  ? "border-blue-200 bg-blue-50"
                  : "border-pink-200 bg-pink-50"
                }`}
            >
              <p className="text-xs font-medium text-slate-600">{me.nickname}</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">
                {scores.myScore}
              </p>
            </div>
            <div
              className={`p-4 rounded-xl border ${partner?.theme === "pink"
                  ? "border-pink-200 bg-pink-50"
                  : "border-blue-200 bg-blue-50"
                }`}
            >
              <p className="text-xs font-medium text-slate-600">
                {partner?.nickname ?? "Pasangan"}
              </p>
              <p className="text-2xl font-bold text-slate-900 mt-1">
                {scores.partnerScore}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Galeri Tebak Gambar */}
      {mode === "gambar" && drawingHistory.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-slate-700">
            Galeri papan tulis ({drawingHistory.length} ronde)
          </h3>
          {drawingHistory.map((item) => (
            <div
              key={item.position}
              className="p-4 rounded-2xl border border-slate-200 bg-white flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900 text-sm">
                    {item.word}
                  </p>
                  <p className="text-xs text-slate-500">
                    Pelukis: {item.drawerNickname} · Penebak: {item.guesserNickname}
                  </p>
                </div>
                <span
                  className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full ${item.solved
                      ? "bg-green-100 text-green-700"
                      : "bg-slate-100 text-slate-600"
                    }`}
                >
                  {item.solved
                    ? `Tertebak (+1 ${item.guesserNickname})`
                    : item.timedOut
                      ? "Waktu habis"
                      : "Menyerah"}
                </span>
              </div>
              <DrawingCanvas strokes={item.strokes} editable={false} />
            </div>
          ))}
        </div>
      )}

      {/* Ringkasan */}
      {history.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-slate-700">
            Ringkasan sesi ({revealedHistory.length} soal terbuka)
          </h3>
          {history.map((item) => {
            if (item.skipped) {
              return (
                <div
                  key={item.questionId}
                  className="p-4 rounded-2xl border border-slate-200 bg-slate-100/70 text-sm text-slate-500"
                >
                  <p className="font-medium text-slate-700">{item.text}</p>
                  <p className="text-xs mt-1">
                    Soal dilewati — jawaban tidak dibuka.
                  </p>
                </div>
              );
            }

            if (item.myAnswer === null || item.partnerAnswer === null) {
              return (
                <div
                  key={item.questionId}
                  className="p-4 rounded-2xl border border-slate-200 bg-white text-sm text-slate-500"
                >
                  <p className="font-medium text-slate-700">{item.text}</p>
                  <p className="text-xs mt-1">Belum selesai dijawab berdua.</p>
                </div>
              );
            }

            const renderValue = (val: string) => {
              if (mode === "kenal" && item.options) {
                const idx = Number.parseInt(val, 10);
                return item.options[idx] ?? val;
              }
              return val;
            };

            return (
              <div
                key={item.questionId}
                className="p-4 rounded-2xl border border-slate-200 bg-white text-sm"
              >
                <p className="font-medium text-slate-900 mb-2">{item.text}</p>
                <p className="text-slate-700">
                  <strong>{me.nickname}:</strong> {renderValue(item.myAnswer)}
                </p>
                <p className="text-slate-700 mt-1">
                  <strong>{partner?.nickname ?? "Pasangan"}:</strong>{" "}
                  {renderValue(item.partnerAnswer)}
                </p>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-col gap-3 pt-2">
        <button
          type="button"
          onClick={onPlayAgain}
          className="w-full py-3.5 px-6 rounded-xl font-medium text-white bg-blue-500 hover:bg-blue-600 min-h-[48px] transition-colors"
        >
          Main mode ini lagi
        </button>
        <button
          type="button"
          onClick={onBackToLobby}
          className="w-full py-3 px-6 rounded-xl font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 min-h-[48px] transition-colors"
        >
          Kembali ke lobby
        </button>
      </div>
    </section>
  );
}
