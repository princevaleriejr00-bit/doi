"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";

type AccountColor = "blue" | "pink";

interface AccountOption {
  nickname: string;
  theme: AccountColor;
}

export default function LoginPage() {
  const router = useRouter();
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [pin, setPin] = useState<string[]>(["", "", "", "", "", ""]);
  const [error, setError] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const fetchAccounts = useCallback(async () => {
    const res = await fetch("/api/auth/accounts", { cache: "no-store" });
    if (!res.ok) {
      throw new Error("Gagal memuat akun");
    }
    const data = await res.json();
    return Array.isArray(data.accounts) ? (data.accounts as AccountOption[]) : [];
  }, []);

  const handleRetryAccounts = useCallback(async () => {
    setAccountsLoading(true);
    setAccountsError(null);
    try {
      const list = await fetchAccounts();
      setAccounts(list);
    } catch {
      setAccountsError("Gagal memuat daftar akun. Periksa koneksi lalu coba lagi.");
    } finally {
      setAccountsLoading(false);
    }
  }, [fetchAccounts]);

  useEffect(() => {
    let active = true;
    fetchAccounts()
      .then((list) => {
        if (active) setAccounts(list);
      })
      .catch(() => {
        if (active) {
          setAccountsError(
            "Gagal memuat daftar akun. Periksa koneksi lalu coba lagi."
          );
        }
      })
      .finally(() => {
        if (active) setAccountsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAccounts]);

  const selectedAccount = accounts.find((a) => a.nickname === selected);
  const pinComplete = pin.every((d) => d !== "");

  useEffect(() => {
    if (selected) {
      const timer = setTimeout(() => inputRefs.current[0]?.focus(), 100);
      return () => clearTimeout(timer);
    }
  }, [selected]);

  const handlePinChange = useCallback(
    (index: number, value: string) => {
      const digit = value.replace(/\D/g, "").slice(-1);
      setPin((prev) => {
        const newPin = [...prev];
        newPin[index] = digit;
        return newPin;
      });
      setError(null);

      if (digit && index < 5) {
        inputRefs.current[index + 1]?.focus();
      }
    },
    []
  );

  const handleKeyDown = useCallback(
    (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
      if (
        e.key === "Backspace" &&
        !(e.target as HTMLInputElement).value &&
        index > 0
      ) {
        setPin((prev) => {
          const newPin = [...prev];
          newPin[index - 1] = "";
          return newPin;
        });
        inputRefs.current[index - 1]?.focus();
      }
    },
    []
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      e.preventDefault();
      const pasted = e.clipboardData
        .getData("text")
        .replace(/\D/g, "")
        .slice(0, 6);
      if (pasted.length > 0) {
        setPin(() => {
          const newPin = ["", "", "", "", "", ""];
          for (let i = 0; i < 6; i++) {
            newPin[i] = pasted[i] || "";
          }
          return newPin;
        });
        const lastIndex = Math.min(pasted.length, 6) - 1;
        inputRefs.current[lastIndex]?.focus();
      }
    },
    []
  );

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selected || !pinComplete || loading) return;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nickname: selected,
          pin: pin.join(""),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? "Gagal masuk");
        setAttemptsLeft(
          typeof data.attemptsLeft === "number" ? data.attemptsLeft : null
        );
        setPin(["", "", "", "", "", ""]);
        setTimeout(() => inputRefs.current[0]?.focus(), 100);
        return;
      }

      window.dispatchEvent(new Event("berdua:auth-changed"));
      router.push("/lobby");
      router.refresh();
    } catch {
      setError("Gagal konek ke server. Periksa koneksi internetmu lalu coba lagi.");
    } finally {
      setLoading(false);
    }
  };

  const selectAccount = (nickname: string) => {
    setSelected(nickname);
    setPin(["", "", "", "", "", ""]);
    setError(null);
    setAttemptsLeft(null);
  };

  return (
    <main className="flex-1 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm animate-fade-in">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-1 text-3xl mb-2" aria-hidden="true">
            <span>💙</span>
            <span>💗</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Hai, kamu!
          </h1>
          <p className="text-sm text-slate-500 mt-1">Pilih nama kamu dulu</p>
        </div>

        {/* Loading / Error / Empty akun */}
        {accountsLoading ? (
          <div className="grid grid-cols-2 gap-3 mb-6" aria-busy="true">
            <div className="h-28 rounded-2xl border border-slate-200 bg-white animate-pulse" />
            <div className="h-28 rounded-2xl border border-slate-200 bg-white animate-pulse" />
          </div>
        ) : accountsError ? (
          <div className="p-5 rounded-2xl border border-red-200 bg-white text-center mb-6">
            <p className="text-sm text-red-600 mb-3">{accountsError}</p>
            <button
              type="button"
              onClick={() => void handleRetryAccounts()}
              className="px-4 py-2 rounded-xl bg-blue-500 hover:bg-blue-600 text-white text-sm font-medium transition-colors"
            >
              Coba lagi
            </button>
          </div>
        ) : accounts.length === 0 ? (
          <div className="p-5 rounded-2xl border border-slate-200 bg-white text-center mb-6">
            <p className="text-sm text-slate-600">
              Belum ada akun terdaftar. Jalankan script seed terlebih dahulu.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 mb-6" role="radiogroup" aria-label="Pilih nama">
            {accounts.map((account) => {
              const isSelected = selected === account.nickname;
              const colorClasses = getColorClasses(account.theme, isSelected);
              const emoji = account.theme === "blue" ? "👑" : "🌸";

              return (
                <button
                  key={account.nickname}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => selectAccount(account.nickname)}
                  className={`
                    relative flex flex-col items-center gap-2 p-5 rounded-2xl border-2
                    transition-all duration-150 cursor-pointer min-h-[112px]
                    ${colorClasses}
                  `}
                >
                  <span className="text-3xl" aria-hidden="true">
                    {emoji}
                  </span>
                  <span className="font-medium text-base">
                    {account.nickname}
                  </span>
                  {isSelected && (
                    <span className="absolute top-2 right-2 text-sm" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Input PIN */}
        {selected && (
          <form onSubmit={handleSubmit} className="animate-fade-in">
            <label
              htmlFor="pin-digit-0"
              className="block text-sm font-medium text-slate-700 text-center mb-3"
            >
              Masukkan PIN 6 digit
            </label>

            <div className="flex justify-center gap-2 mb-4" onPaste={handlePaste}>
              {pin.map((digit, i) => (
                <input
                  key={i}
                  id={`pin-digit-${i}`}
                  ref={(el) => {
                    inputRefs.current[i] = el;
                  }}
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={1}
                  aria-label={`Digit PIN ke-${i + 1}`}
                  value={digit}
                  onChange={(e) => handlePinChange(i, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(i, e)}
                  className={`
                    w-12 h-14 text-center text-xl font-bold rounded-xl border-2
                    transition-colors duration-150 outline-none
                    ${getPinBorderColor(selectedAccount?.theme)}
                    bg-white
                  `}
                  disabled={loading}
                  autoComplete="off"
                />
              ))}
            </div>

            {error && (
              <div className="text-center mb-4 animate-fade-in" role="alert" aria-live="polite">
                <p className="text-sm text-red-600 font-medium">{error}</p>
                {attemptsLeft !== null && attemptsLeft > 0 && (
                  <p className="text-xs text-slate-500 mt-1">
                    Sisa percobaan: {attemptsLeft}
                  </p>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={!pinComplete || loading}
              className={`
                w-full py-3.5 rounded-xl font-medium text-white text-base min-h-[48px]
                transition-colors duration-150
                disabled:opacity-40 disabled:cursor-not-allowed
                ${getSubmitButtonColor(selectedAccount?.theme)}
              `}
            >
              {loading ? "Masuk..." : "Masuk"}
            </button>
          </form>
        )}

        {/* Info privasi */}
        <p className="text-xs text-slate-500 text-center mt-8 leading-relaxed px-2">
          Jawaban game tersimpan di database dan secara teknis bisa dibaca
          pembuat website.
        </p>
      </div>
    </main>
  );
}

function getColorClasses(color: AccountColor, isSelected: boolean): string {
  if (color === "blue") {
    return isSelected
      ? "border-blue-500 bg-blue-50 text-blue-900"
      : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/50";
  }
  return isSelected
    ? "border-pink-500 bg-pink-50 text-pink-900"
    : "border-slate-200 bg-white text-slate-700 hover:border-pink-300 hover:bg-pink-50/50";
}

function getPinBorderColor(color?: AccountColor): string {
  if (color === "blue") {
    return "border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200";
  }
  if (color === "pink") {
    return "border-slate-300 focus:border-pink-500 focus:ring-2 focus:ring-pink-200";
  }
  return "border-slate-300 focus:border-slate-500";
}

function getSubmitButtonColor(color?: AccountColor): string {
  if (color === "blue") return "bg-blue-500 hover:bg-blue-600";
  if (color === "pink") return "bg-pink-500 hover:bg-pink-600";
  return "bg-slate-500";
}
