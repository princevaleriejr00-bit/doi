"use client";

import { useEffect, useRef, useState } from "react";
import type {
  ActiveDrawingRoundView,
  DrawingStroke,
  PlayerView,
} from "@/lib/game/types";
import { DrawingCanvas } from "./DrawingCanvas";

interface GambarRoundViewProps {
  round: ActiveDrawingRoundView;
  totalRounds: number;
  me: PlayerView;
  partner: PlayerView | null;
  scores: { myScore: number; partnerScore: number };
  busy: boolean;
  onSyncStrokes: (
    position: number,
    strokes: DrawingStroke[],
    revision: number
  ) => Promise<{ ok: boolean; timedOut?: boolean }>;
  onSubmitGuess: (guess: string) => void;
  onRequestHint: () => void;
  onGiveUp: () => void;
  onNext: () => void;
  onRefreshState: () => void;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function GambarRoundView({
  round,
  totalRounds,
  me,
  partner,
  scores,
  busy,
  onSyncStrokes,
  onSubmitGuess,
  onRequestHint,
  onGiveUp,
  onNext,
  onRefreshState,
}: GambarRoundViewProps) {
  const [localStrokes, setLocalStrokes] = useState<DrawingStroke[]>(
    round.strokes
  );
  const [localRev, setLocalRev] = useState<number>(round.strokesVersion);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [hideSecretWord, setHideSecretWord] = useState(false);
  const [guessInput, setGuessInput] = useState("");
  const [confirmGiveUp, setConfirmGiveUp] = useState(false);

  const [remainingSec, setRemainingSec] = useState<number>(() => {
    if (!round.deadlineAt) return 0;
    return Math.max(
      0,
      Math.ceil((Date.parse(round.deadlineAt) - Date.parse(round.serverNow)) / 1000)
    );
  });

  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeoutRefreshTriggeredRef = useRef(false);

  // Hitung mundur disinkronkan terhadap waktu server
  useEffect(() => {
    if (!round.deadlineAt || round.phase !== "drawing") {
      return;
    }

    const targetMs = Date.parse(round.deadlineAt);
    const serverOffsetMs = Date.parse(round.serverNow) - Date.now();
    const compute = () =>
      Math.max(0, Math.ceil((targetMs - (Date.now() + serverOffsetMs)) / 1000));

    const kick = setTimeout(() => {
      const sec = compute();
      setRemainingSec(sec);
      if (sec <= 0 && !timeoutRefreshTriggeredRef.current) {
        timeoutRefreshTriggeredRef.current = true;
        onRefreshState();
      }
    }, 0);

    const interval = setInterval(() => {
      const sec = compute();
      setRemainingSec(sec);
      if (sec <= 0 && !timeoutRefreshTriggeredRef.current) {
        timeoutRefreshTriggeredRef.current = true;
        onRefreshState();
      }
    }, 500);

    return () => {
      clearTimeout(kick);
      clearInterval(interval);
    };
  }, [round.deadlineAt, round.serverNow, round.phase, onRefreshState]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) {
        clearTimeout(syncTimerRef.current);
      }
    };
  }, []);

  const handleDrawerStrokesChange = (nextStrokes: DrawingStroke[]) => {
    if (!round.isDrawer || round.phase !== "drawing") return;
    const nextRev = localRev + 1;
    setLocalStrokes(nextStrokes);
    setLocalRev(nextRev);
    setSyncStatus("Menyimpan...");

    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
    }

    const targetPos = round.position;
    syncTimerRef.current = setTimeout(() => {
      void onSyncStrokes(targetPos, nextStrokes, nextRev).then((res) => {
        if (res.timedOut) {
          onRefreshState();
          return;
        }
        setSyncStatus(res.ok ? "Tersinkron ✓" : "Gagal sinkron");
      });
    }, 250);
  };

  const partnerName = partner?.nickname ?? "Pasangan";
  const pct = Math.round(((round.position + 1) / Math.max(1, totalRounds)) * 100);
  const timerColor =
    remainingSec <= 15
      ? "bg-red-100 text-red-700 border-red-200"
      : remainingSec <= 35
      ? "bg-amber-100 text-amber-800 border-amber-200"
      : "bg-slate-100 text-slate-700 border-slate-200";

  const displayedStrokes =
    round.isDrawer && round.phase === "drawing" ? localStrokes : round.strokes;

  return (
    <section className="flex flex-col gap-4 animate-fade-in">
      {/* Progress + Skor + Timer */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-xs text-slate-500 gap-2">
          <span className="font-medium">
            Ronde {round.position + 1} dari {totalRounds}
          </span>
          <span>
            {me.nickname}: <strong>{scores.myScore}</strong> · {partnerName}:{" "}
            <strong>{scores.partnerScore}</strong>
          </span>
          {round.phase === "drawing" && (
            <span
              className={`font-mono font-semibold px-2 py-0.5 rounded-full border text-[11px] ${timerColor}`}
            >
              {formatCountdown(remainingSec)}
            </span>
          )}
        </div>
        <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-blue-500 to-pink-400 transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Header Peran / Hasil Ronde */}
      {round.phase === "drawing" ? (
        round.isDrawer ? (
          <div className="bg-white rounded-2xl border-2 border-blue-200 shadow-xs p-4">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-xs font-semibold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full">
                Giliran kamu menggambar
              </span>
              <span className="text-[11px] text-slate-500 font-medium">
                {round.category}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-2">
              <p className="text-base font-bold text-slate-900">
                {hideSecretWord ? "• • • • •" : round.secretWord ?? "-"}
              </p>
              <button
                type="button"
                onClick={() => setHideSecretWord((prev) => !prev)}
                className="text-xs text-slate-500 hover:text-slate-800 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50"
              >
                {hideSecretWord ? "Tampilkan kata" : "Sembunyikan"}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              Gambar di papan tulis di bawah supaya {partnerName} bisa menebak!
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border-2 border-pink-200 shadow-xs p-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-pink-700 bg-pink-50 px-2.5 py-0.5 rounded-full">
                Tebak gambar {partnerName}
              </span>
              <span className="text-[11px] text-slate-500 font-medium">
                {round.category} · {round.wordLength} huruf
              </span>
            </div>
            <p
              className="text-center font-mono text-lg font-bold tracking-wider text-slate-900 bg-slate-50 rounded-xl py-2.5 px-3 border border-slate-200"
              aria-label="Pola huruf kata rahasia"
            >
              {round.wordMask}
            </p>
          </div>
        )
      ) : (
        <div
          className={`p-4 rounded-2xl border text-center ${
            round.solved
              ? "border-green-300 bg-green-50"
              : "border-amber-200 bg-amber-50"
          }`}
        >
          <p
            className={`text-xs font-semibold uppercase tracking-wide ${
              round.solved ? "text-green-700" : "text-amber-800"
            }`}
          >
            {round.solved
              ? `Berhasil ditebak! (${
                  round.solvedByUserId === me.userId ? me.nickname : partnerName
                } +1 poin)`
              : round.timedOut
              ? "Waktu habis!"
              : "Ronde dilewati (Menyerah)"}
          </p>
          <p className="text-xl font-bold text-slate-900 mt-1">
            {round.secretWord ?? "-"}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            Kategori: {round.category} · Pelukis:{" "}
            {round.isDrawer ? me.nickname : partnerName}
          </p>
        </div>
      )}

      {/* Papan Tulis */}
      <DrawingCanvas
        strokes={displayedStrokes}
        editable={round.isDrawer && round.phase === "drawing"}
        onStrokesChange={handleDrawerStrokesChange}
        statusNote={
          round.isDrawer && round.phase === "drawing" ? syncStatus : undefined
        }
      />

      {/* Form Tebak (khusus Penebak saat phase drawing) */}
      {round.phase === "drawing" && !round.isDrawer && (
        <div className="flex flex-col gap-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = guessInput.trim();
              if (!trimmed || busy) return;
              onSubmitGuess(trimmed);
              setGuessInput("");
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              maxLength={80}
              value={guessInput}
              onChange={(e) => setGuessInput(e.target.value)}
              placeholder="Ketik tebakanmu di sini..."
              aria-label="Ketik tebakan gambar"
              disabled={busy}
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-pink-500 focus:ring-2 focus:ring-pink-200 outline-none min-h-[46px]"
            />
            <button
              type="submit"
              disabled={!guessInput.trim() || busy}
              className="px-4 rounded-xl font-medium text-white text-sm bg-pink-500 hover:bg-pink-600 disabled:opacity-40 min-h-[46px] transition-colors"
            >
              Tebak
            </button>
          </form>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy || round.hintsUsed >= round.maxHints}
              onClick={onRequestHint}
              className="flex-1 py-2.5 px-3 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-medium min-h-[42px] disabled:opacity-40 transition-colors"
            >
              Buka 1 huruf ({round.maxHints - round.hintsUsed} sisa)
            </button>

            {confirmGiveUp ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setConfirmGiveUp(false);
                    onGiveUp();
                  }}
                  className="py-2.5 px-3 rounded-xl border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium min-h-[42px]"
                >
                  Yakin menyerah?
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmGiveUp(false)}
                  className="py-2.5 px-2.5 rounded-xl border border-slate-200 bg-white text-slate-500 text-xs min-h-[42px]"
                >
                  Batal
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmGiveUp(true)}
                className="py-2.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium min-h-[42px]"
              >
                Menyerah
              </button>
            )}
          </div>
        </div>
      )}

      {/* Riwayat tebakan ronde ini (dilihat berdua) */}
      {round.guesses.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3">
          <p className="text-[11px] font-semibold text-slate-500 mb-2">
            Tebakan masuk:
          </p>
          <div className="flex flex-col gap-1 max-h-28 overflow-y-auto text-xs">
            {[...round.guesses].reverse().map((g, idx) => (
              <div
                key={`${g.createdAt}-${idx}`}
                className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg ${
                  g.correct
                    ? "bg-green-50 text-green-800 font-medium"
                    : "bg-slate-50 text-slate-700"
                }`}
              >
                <span>
                  <strong>{g.nickname}:</strong> {g.text}
                </span>
                <span>{g.correct ? "Benar ✓" : "✕"}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tombol Lanjut (fase revealed) */}
      {round.phase === "revealed" && (
        <button
          type="button"
          disabled={round.myDone || busy}
          onClick={onNext}
          className="w-full py-3.5 px-6 rounded-xl font-medium text-white bg-blue-500 hover:bg-blue-600 disabled:opacity-50 min-h-[48px] transition-colors duration-150"
        >
          {round.myDone
            ? `Menunggu ${partnerName} klik Lanjut...`
            : busy
            ? "Memproses..."
            : round.position + 1 >= totalRounds
            ? "Lihat hasil akhir"
            : "Lanjut ronde berikutnya"}
        </button>
      )}
    </section>
  );
}
