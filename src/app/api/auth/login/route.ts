import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  verifyPin,
  createSessionToken,
  applyAuthCookie,
  verifyCsrfOrigin,
} from "@/lib/auth";
import {
  MAX_LOGIN_ATTEMPTS,
  LOCK_DURATION_MINUTES,
  PIN_LENGTH,
} from "@/lib/constants";

const loginSchema = z.object({
  nickname: z.string().trim().min(1, "Nama harus diisi").max(40),
  pin: z
    .string()
    .regex(new RegExp(`^\\d{${PIN_LENGTH}}$`), `PIN harus ${PIN_LENGTH} digit angka`),
});

// Precomputed valid bcrypt hash format untuk mencegah perbedaan waktu ketika akun tidak ditemukan
const DUMMY_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKcEeO7u4yE0l0aM8v2w6fW5vW8P1lP8P6e8q";

export async function POST(request: Request) {
  if (!verifyCsrfOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan ditolak (CSRF)" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Format permintaan tidak valid" },
      { status: 400 }
    );
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? "Input tidak valid";
    return NextResponse.json({ error: firstIssue }, { status: 400 });
  }

  const { nickname, pin } = parsed.data;

  try {
    const result = await db.execute({
      sql: "SELECT id, nickname, pin_hash, failed_attempts, locked_until FROM users WHERE nickname = ?",
      args: [nickname],
    });

    if (result.rows.length === 0) {
      await verifyPin(pin, DUMMY_HASH);
      return NextResponse.json(
        { error: "Akun atau PIN salah" },
        { status: 401 }
      );
    }

    const user = result.rows[0];
    const userId = Number(user.id);
    const pinHash = String(user.pin_hash);
    const lockedUntil = user.locked_until ? String(user.locked_until) : null;

    const nowMs = Date.now();
    if (lockedUntil) {
      const lockMs = Date.parse(lockedUntil);
      if (Number.isFinite(lockMs) && lockMs > nowMs) {
        const minutesLeft = Math.max(1, Math.ceil((lockMs - nowMs) / 60000));
        return NextResponse.json(
          {
            error: `Akun dikunci. Coba lagi ${minutesLeft} menit lagi.`,
            lockedUntil,
          },
          { status: 423 }
        );
      }
    }

    // Verifikasi PIN di luar transaksi write agar tidak menahan lock DB saat bcrypt bekerja
    const pinValid = await verifyPin(pin, pinHash);

    const tx = await db.transaction("write");
    try {
      const currentRes = await tx.execute({
        sql: "SELECT failed_attempts, locked_until FROM users WHERE id = ?",
        args: [userId],
      });

      if (currentRes.rows.length === 0) {
        await tx.rollback();
        return NextResponse.json(
          { error: "Akun tidak ditemukan" },
          { status: 401 }
        );
      }

      const currentRow = currentRes.rows[0];
      const currentLock = currentRow.locked_until
        ? String(currentRow.locked_until)
        : null;
      const txNowMs = Date.now();

      if (currentLock) {
        const currentLockMs = Date.parse(currentLock);
        if (Number.isFinite(currentLockMs) && currentLockMs > txNowMs) {
          await tx.commit();
          const minutesLeft = Math.max(
            1,
            Math.ceil((currentLockMs - txNowMs) / 60000)
          );
          return NextResponse.json(
            {
              error: `Akun dikunci. Coba lagi ${minutesLeft} menit lagi.`,
              lockedUntil: currentLock,
            },
            { status: 423 }
          );
        }
      }

      if (!pinValid) {
        // Jika kunci sebelumnya sudah kadaluarsa, mulai hitungan dari 0 (bukan nilai lama)
        const baseAttempts = currentLock ? 0 : Number(currentRow.failed_attempts ?? 0);
        const newAttempts = baseAttempts + 1;

        if (newAttempts >= MAX_LOGIN_ATTEMPTS) {
          const newLockUntil = new Date(
            txNowMs + LOCK_DURATION_MINUTES * 60 * 1000
          ).toISOString();

          await tx.execute({
            sql: "UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?",
            args: [newAttempts, newLockUntil, userId],
          });
          await tx.commit();

          return NextResponse.json(
            {
              error: `PIN salah ${MAX_LOGIN_ATTEMPTS}×. Akun dikunci ${LOCK_DURATION_MINUTES} menit.`,
              attemptsLeft: 0,
              lockedUntil: newLockUntil,
            },
            { status: 423 }
          );
        }

        await tx.execute({
          sql: "UPDATE users SET failed_attempts = ?, locked_until = NULL WHERE id = ?",
          args: [newAttempts, userId],
        });
        await tx.commit();

        return NextResponse.json(
          {
            error: "PIN salah",
            attemptsLeft: MAX_LOGIN_ATTEMPTS - newAttempts,
          },
          { status: 401 }
        );
      }

      // PIN benar: reset counter dan bersihkan kunci
      await tx.execute({
        sql: "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?",
        args: [userId],
      });
      await tx.commit();
    } catch (txErr) {
      try {
        await tx.rollback();
      } catch {
        // ignore rollback error
      }
      throw txErr;
    }

    const token = await createSessionToken({
      userId,
      nickname: String(user.nickname),
    });

    const response = NextResponse.json({ nickname: String(user.nickname) });
    applyAuthCookie(response, token);
    return response;
  } catch (error) {
    console.error("Login error:", error);
    return NextResponse.json(
      { error: "Terjadi kesalahan server" },
      { status: 500 }
    );
  }
}
