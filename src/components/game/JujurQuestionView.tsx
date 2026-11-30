"use client";

import { useState } from "react";
import type { ActiveQuestionView, PlayerView } from "@/lib/game/types";

interface JujurQuestionViewProps {
  question: ActiveQuestionView;
  totalQuestions: number;
  me: PlayerView;
  partner: PlayerView | null;
  busy: boolean;
  onSubmitAnswer: (answer: string) => void;
  onSkip: () => void;
  onNext: () => void;
}

function getLevelBadge(level: number | null): { label: string; cls: string } {
  if (level === 1) {
    return { label: "Level 1 · Ringan", cls: "bg-blue-100 text-blue-700" };
  }
  if (level === 3) {
    return { label: "Level 3 · Dalam", cls: "bg-pink-100 text-pink-700" };
  }
  return { label: "Level 2 · Refleksi", cls: "bg-slate-100 text-slate-700" };
}

export function JujurQuestionView({
  question,
  totalQuestions,
  me,
  partner,
  busy,
  onSubmitAnswer,
  onSkip,
  onNext,
}: JujurQuestionViewProps) {
  const [text, setText] = useState("");
  const badge = getLevelBadge(question.level);
  const pct = Math.round(((question.position + 1) / Math.max(1, totalQuestions)) * 100);

  if (question.phase === "answering") {
    const alreadySubmitted = question.myAnswer !== null;

    return (
      <section className="flex flex-col gap-4 animate-fade-in">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="font-medium">
              Soal {question.position + 1} dari {totalQuestions}
            </span>
            <span className={`px-2 py-0.5 rounded-full font-medium ${badge.cls}`}>
              {badge.label}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-500 to-pink-400 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <p className="text-base font-semibold text-slate-900 leading-relaxed">
            {question.text}
          </p>
          {question.partnerAnswered && !alreadySubmitted && (
            <p className="mt-2 text-xs text-pink-600 font-medium">
              {partner?.nickname ?? "Pasangan"} sudah mengirim jawabannya.
            </p>
          )}
        </div>

        {alreadySubmitted ? (
          <div className="flex flex-col gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-medium text-slate-500 mb-1">
                Jawabanmu
              </p>
              <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                {question.myAnswer}
              </p>
            </div>

            <div
              className="p-5 rounded-2xl border border-pink-200 bg-pink-50 text-center"
              role="status"
            >
              <p className="text-sm font-medium text-pink-900 animate-pulse">
                Menunggu {partner?.nickname ?? "pasangan"} selesai menulis...
              </p>
              <p className="text-xs text-pink-700 mt-1">
                Jawaban dibuka berdua saat sama-sama sudah siap.
              </p>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={onSkip}
              className="w-full py-3 px-6 rounded-xl text-sm font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 min-h-[48px] transition-colors"
            >
              Belum siap jawab (lewati soal ini)
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
              <label
                htmlFor="jujur-answer-input"
                className="block text-sm font-medium text-slate-700 mb-2"
              >
                Tulis jawaban jujurmu
              </label>
              <textarea
                id="jujur-answer-input"
                rows={4}
                maxLength={1500}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Ceritain aja dengan santai..."
                className="w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-900 leading-relaxed focus:border-pink-500 focus:ring-2 focus:ring-pink-200 outline-none resize-none"
                disabled={busy}
              />
              <p className="text-[11px] text-slate-400 text-right mt-1">
                {text.trim().length}/1500
              </p>
            </div>

            <button
              type="button"
              disabled={!text.trim() || busy}
              onClick={() => onSubmitAnswer(text.trim())}
              className="w-full py-3.5 px-6 rounded-xl font-medium text-white bg-pink-500 hover:bg-pink-600 disabled:opacity-40 disabled:cursor-not-allowed min-h-[48px] transition-colors duration-150"
            >
              {busy ? "Mengirim..." : "Kirim jawaban"}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={onSkip}
              className="w-full py-3 px-6 rounded-xl text-sm font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 min-h-[48px] transition-colors"
            >
              Belum siap jawab
            </button>
          </div>
        )}
      </section>
    );
  }

  // Phase: revealed
  return (
    <section className="flex flex-col gap-4 animate-fade-in">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span className="font-medium">
            Soal {question.position + 1} dari {totalQuestions}
          </span>
          <span className={`px-2 py-0.5 rounded-full font-medium ${badge.cls}`}>
            {badge.label}
          </span>
        </div>
        <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-blue-500 to-pink-400 transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <p className="text-base font-semibold text-slate-900 leading-relaxed">
          {question.text}
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <div
          className={`p-4 rounded-2xl border ${
            me.theme === "blue"
              ? "border-blue-200 bg-blue-50"
              : "border-pink-200 bg-pink-50"
          }`}
        >
          <p className="text-xs font-semibold text-slate-700 mb-1">
            {me.nickname} (Kamu)
          </p>
          <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
            {question.myAnswer}
          </p>
        </div>

        <div
          className={`p-4 rounded-2xl border ${
            partner?.theme === "pink"
              ? "border-pink-200 bg-pink-50"
              : "border-blue-200 bg-blue-50"
          }`}
        >
          <p className="text-xs font-semibold text-slate-700 mb-1">
            {partner?.nickname ?? "Pasangan"}
          </p>
          <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
            {question.partnerAnswer}
          </p>
        </div>
      </div>

      <button
        type="button"
        disabled={question.myDone || busy}
        onClick={onNext}
        className="w-full py-3.5 px-6 rounded-xl font-medium text-white bg-pink-500 hover:bg-pink-600 disabled:opacity-50 min-h-[48px] transition-colors duration-150"
      >
        {question.myDone
          ? `Menunggu ${partner?.nickname ?? "pasangan"} klik Udah dibahas...`
          : busy
          ? "Memproses..."
          : "Udah dibahas"}
      </button>
    </section>
  );
}
