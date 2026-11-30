"use client";

import { useState } from "react";
import type { ActiveQuestionView, PlayerView } from "@/lib/game/types";

interface KenalQuestionViewProps {
  question: ActiveQuestionView;
  totalQuestions: number;
  me: PlayerView;
  partner: PlayerView | null;
  scores: { myScore: number; partnerScore: number };
  busy: boolean;
  onSubmitAnswer: (answer: string, guess: string) => void;
  onNext: () => void;
}

export function KenalQuestionView({
  question,
  totalQuestions,
  me,
  partner,
  scores,
  busy,
  onSubmitAnswer,
  onNext,
}: KenalQuestionViewProps) {
  const [draftAnswer, setDraftAnswer] = useState<string | null>(null);
  const [draftGuess, setDraftGuess] = useState<string | null>(null);

  const options = question.options ?? [];
  const alreadySubmitted = question.myAnswer !== null;

  if (question.phase === "answering") {
    if (alreadySubmitted) {
      const myAnsIdx = Number.parseInt(question.myAnswer ?? "0", 10);
      const myGuessIdx = Number.parseInt(question.myGuess ?? "0", 10);

      return (
        <section className="flex flex-col gap-4 animate-fade-in">
          <QuestionProgress
            current={question.position + 1}
            total={totalQuestions}
            scores={scores}
            meName={me.nickname}
            partnerName={partner?.nickname ?? "Pasangan"}
          />

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
            <p className="text-base font-medium text-slate-900 leading-relaxed">
              {question.text}
            </p>
            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col gap-2 text-sm">
              <p className="text-slate-600">
                <span className="font-medium text-slate-800">Tebakanmu untuk {partner?.nickname ?? "pasangan"}:</span>{" "}
                {options[myGuessIdx] ?? "-"}
              </p>
              <p className="text-slate-600">
                <span className="font-medium text-slate-800">Jawabanmu sendiri:</span>{" "}
                {options[myAnsIdx] ?? "-"}
              </p>
            </div>
          </div>

          <div
            className="p-5 rounded-2xl border border-blue-200 bg-blue-50 text-center"
            role="status"
          >
            <p className="text-sm font-medium text-blue-900 animate-pulse">
              Menunggu jawaban {partner?.nickname ?? "pasangan"}...
            </p>
            <p className="text-xs text-blue-700 mt-1">
              Jawaban baru dibuka barengan setelah dua-duanya mengirim.
            </p>
          </div>
        </section>
      );
    }

    const canSubmit = draftAnswer !== null && draftGuess !== null && !busy;

    return (
      <section className="flex flex-col gap-4 animate-fade-in">
        <QuestionProgress
          current={question.position + 1}
          total={totalQuestions}
          scores={scores}
          meName={me.nickname}
          partnerName={partner?.nickname ?? "Pasangan"}
        />

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <p className="text-base font-semibold text-slate-900 leading-relaxed">
            {question.text}
          </p>
          {question.partnerAnswered && (
            <p className="mt-2 text-xs text-pink-600 font-medium">
              {partner?.nickname ?? "Pasangan"} sudah menjawab, giliran kamu!
            </p>
          )}
        </div>

        {/* Langkah 1: Tebak jawaban pasangan */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-1">
            1. Menurutmu, apa jawaban {partner?.nickname ?? "pasangan"}?
          </h3>
          <p className="text-xs text-slate-500 mb-3">
            Tebak dulu apa yang {partner?.nickname ?? "pasangan"} pilih untuk dirinya
          </p>
          <div className="flex flex-col gap-2">
            {options.map((opt, idx) => {
              const val = String(idx);
              const selected = draftGuess === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDraftGuess(val)}
                  className={`text-left px-4 py-3 rounded-xl border-2 text-sm min-h-[48px] transition-colors duration-150 ${
                    selected
                      ? "border-pink-500 bg-pink-50 text-pink-900 font-medium"
                      : "border-slate-200 bg-white text-slate-700 hover:border-pink-300"
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        {/* Langkah 2: Jawaban sendiri */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-1">
            2. Kalau kamu sendiri?
          </h3>
          <p className="text-xs text-slate-500 mb-3">
            Sekarang jawab untuk dirimu sendiri, {me.nickname}
          </p>
          <div className="flex flex-col gap-2">
            {options.map((opt, idx) => {
              const val = String(idx);
              const selected = draftAnswer === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDraftAnswer(val)}
                  className={`text-left px-4 py-3 rounded-xl border-2 text-sm min-h-[48px] transition-colors duration-150 ${
                    selected
                      ? "border-blue-500 bg-blue-50 text-blue-900 font-medium"
                      : "border-slate-200 bg-white text-slate-700 hover:border-blue-300"
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          disabled={!canSubmit}
          onClick={() => {
            if (draftAnswer !== null && draftGuess !== null) {
              onSubmitAnswer(draftAnswer, draftGuess);
            }
          }}
          className="w-full py-3.5 px-6 rounded-xl font-medium text-white bg-blue-500 hover:bg-blue-600 disabled:opacity-40 disabled:cursor-not-allowed min-h-[48px] transition-colors duration-150"
        >
          {busy ? "Mengirim..." : "Kirim jawaban"}
        </button>
      </section>
    );
  }

  // Phase: revealed
  const myAnsIdx = Number.parseInt(question.myAnswer ?? "0", 10);
  const myGuessIdx = Number.parseInt(question.myGuess ?? "0", 10);
  const partnerAnsIdx = Number.parseInt(question.partnerAnswer ?? "0", 10);
  const partnerGuessIdx = Number.parseInt(question.partnerGuess ?? "0", 10);

  const iScored =
    question.myGuess !== null && question.myGuess === question.partnerAnswer;
  const partnerScored =
    question.partnerGuess !== null && question.partnerGuess === question.myAnswer;

  return (
    <section className="flex flex-col gap-4 animate-fade-in">
      <QuestionProgress
        current={question.position + 1}
        total={totalQuestions}
        scores={scores}
        meName={me.nickname}
        partnerName={partner?.nickname ?? "Pasangan"}
      />

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <p className="text-base font-semibold text-slate-900 leading-relaxed">
          {question.text}
        </p>
      </div>

      {/* Perbandingan jawaban */}
      <div className="flex flex-col gap-3">
        <div
          className={`p-4 rounded-2xl border ${
            me.theme === "blue"
              ? "border-blue-200 bg-blue-50"
              : "border-pink-200 bg-pink-50"
          }`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold text-slate-700">
              {me.nickname} (Kamu)
            </span>
            <span
              className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                iScored
                  ? "bg-green-100 text-green-700"
                  : "bg-white/80 text-slate-500"
              }`}
            >
              {iScored ? "Tebakan benar +1" : "Tebakan meleset"}
            </span>
          </div>
          <p className="text-sm text-slate-800">
            <strong>Jawaban sendiri:</strong> {options[myAnsIdx] ?? "-"}
          </p>
          <p className="text-xs text-slate-600 mt-1">
            Tebakan untuk {partner?.nickname}: {options[myGuessIdx] ?? "-"}
          </p>
        </div>

        <div
          className={`p-4 rounded-2xl border ${
            partner?.theme === "pink"
              ? "border-pink-200 bg-pink-50"
              : "border-blue-200 bg-blue-50"
          }`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold text-slate-700">
              {partner?.nickname ?? "Pasangan"}
            </span>
            <span
              className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                partnerScored
                  ? "bg-green-100 text-green-700"
                  : "bg-white/80 text-slate-500"
              }`}
            >
              {partnerScored ? "Tebakan benar +1" : "Tebakan meleset"}
            </span>
          </div>
          <p className="text-sm text-slate-800">
            <strong>Jawaban sendiri:</strong> {options[partnerAnsIdx] ?? "-"}
          </p>
          <p className="text-xs text-slate-600 mt-1">
            Tebakan untuk kamu: {options[partnerGuessIdx] ?? "-"}
          </p>
        </div>
      </div>

      {/* Tombol Lanjut */}
      <button
        type="button"
        disabled={question.myDone || busy}
        onClick={onNext}
        className="w-full py-3.5 px-6 rounded-xl font-medium text-white bg-blue-500 hover:bg-blue-600 disabled:opacity-50 min-h-[48px] transition-colors duration-150"
      >
        {question.myDone
          ? `Menunggu ${partner?.nickname ?? "pasangan"} klik Lanjut...`
          : busy
          ? "Memproses..."
          : "Lanjut"}
      </button>
    </section>
  );
}

function QuestionProgress({
  current,
  total,
  scores,
  meName,
  partnerName,
}: {
  current: number;
  total: number;
  scores: { myScore: number; partnerScore: number };
  meName: string;
  partnerName: string;
}) {
  const pct = Math.round((current / Math.max(1, total)) * 100);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span className="font-medium">
          Soal {current} dari {total}
        </span>
        <span>
          {meName}: <strong>{scores.myScore}</strong> · {partnerName}:{" "}
          <strong>{scores.partnerScore}</strong>
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-to-r from-blue-500 to-pink-400 transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
