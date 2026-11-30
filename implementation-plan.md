# Implementation Plan — Tahap 1

> Setup proyek, tabel Turso, seed akun Prince & Alpiyanti, dan login.

---

## 1. Init Proyek Next.js

**Perintah:**
```bash
npx create-next-app@latest . --typescript --tailwind --eslint --app --src-dir --import-alias "@/*"
```

**Dependensi tambahan:**
```bash
npm install @libsql/client bcrypt jose
npm install -D @types/bcrypt tsx
```

| Package | Fungsi |
|---|---|
| `@libsql/client` | Koneksi ke Turso (SQLite edge) |
| `bcrypt` | Hash & verifikasi PIN 6 digit |
| `jose` | Buat & verifikasi JWT untuk cookie session |
| `tsx` | Jalankan script TypeScript (seed) tanpa compile |

**File konfigurasi yang diubah:**
- `next.config.ts` — Tidak perlu perubahan khusus untuk tahap ini
- `tailwind.config.ts` — Tambah warna custom tema pasangan (opsional, bisa pakai default dulu)

---

## 2. Environment Variables

**File:** `.env.local.example` (template, tanpa nilai asli)

```env
TURSO_DATABASE_URL=libsql://xxx.turso.io
TURSO_AUTH_TOKEN=eyJhbG...
SESSION_SECRET=random-string-minimal-32-karakter
AI_API_KEY=                  # belum dipakai di tahap 1
AI_MODEL=                    # belum dipakai di tahap 1
```

> [!CAUTION]
> `.env.local` masuk `.gitignore` — tidak boleh masuk repo. PIN juga tidak ditulis di kode manapun.

---

## 3. Struktur Folder

```
website-doi/
├── src/
│   ├── app/
│   │   ├── layout.tsx                 # Root layout, meta, font, mobile viewport
│   │   ├── page.tsx                   # Redirect ke /login atau /lobby
│   │   ├── globals.css                # Tailwind base + custom styles
│   │   │
│   │   ├── login/
│   │   │   └── page.tsx               # UI login: pilih nama → ketik PIN
│   │   │
│   │   ├── lobby/
│   │   │   └── page.tsx               # Halaman utama setelah login (placeholder)
│   │   │
│   │   └── api/
│   │       └── auth/
│   │           ├── login/
│   │           │   └── route.ts       # POST — verifikasi PIN, set cookie
│   │           ├── logout/
│   │           │   └── route.ts       # POST — hapus cookie
│   │           └── me/
│   │               └── route.ts       # GET — siapa user dari cookie
│   │
│   ├── lib/
│   │   ├── db.ts                      # Singleton koneksi Turso
│   │   ├── auth.ts                    # Hash PIN, verifikasi, buat/baca JWT cookie
│   │   └── constants.ts               # MAX_ATTEMPTS, LOCK_DURATION, COOKIE_NAME, dll
│   │
│   └── middleware.ts                  # Proteksi route /lobby — redirect kalau belum login
│
├── scripts/
│   ├── seed.ts                        # Buat tabel + seed 2 akun (interaktif)
│   └── reset.ts                       # Hapus semua data (untuk development)
│
├── .env.local.example
├── .gitignore
├── package.json
├── tsconfig.json
├── next.config.ts
├── tailwind.config.ts
├── postcss.config.mjs
└── PRD-website-berdua.md
```

---

## 4. Database — Koneksi Turso

**File:** `src/lib/db.ts`

```typescript
import { createClient } from "@libsql/client";

export const db = createClient({
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN!,
});
```

- Singleton, hanya dipakai di server (API routes, server components, scripts)
- Tidak pernah di-import dari kode browser

---

## 5. Database — Skema Tabel

**File:** `scripts/seed.ts`

6 tabel sesuai PRD, dibuat dengan `CREATE TABLE IF NOT EXISTS`:

| Tabel | Fungsi |
|---|---|
| `users` | 2 akun: Prince & Alpiyanti |
| `questions` | Stok soal (mode: kenal/jujur) |
| `sessions` | Sesi permainan |
| `session_players` | Siapa yang ikut sesi + status ready |
| `session_questions` | Soal mana yang masuk sesi ini |
| `answers` | Jawaban + tebakan tiap pemain |

**SQL lengkap:** Persis seperti di PRD (lihat bagian "Skema database").

---

## 6. Script Seed — 2 Akun

**File:** `scripts/seed.ts`  
**Jalankan:** `npx tsx scripts/seed.ts`

### Alur:
1. Buat semua tabel (`CREATE TABLE IF NOT EXISTS ...`)
2. Minta input interaktif:
   - Akun 1: nickname `Prince`, minta PIN 6 digit
   - Akun 2: nickname `Alpiyanti`, minta PIN 6 digit
3. Hash PIN dengan `bcrypt` (salt rounds: 10)
4. `INSERT INTO users (nickname, pin_hash)` — skip kalau sudah ada (`INSERT OR IGNORE`)
5. Tampilkan konfirmasi: "✅ 2 akun berhasil dibuat"

### Validasi PIN:
- Harus tepat 6 digit angka
- Kalau salah format, minta ulang

---

## 7. Auth — Hash & Cookie

**File:** `src/lib/auth.ts`

### Fungsi-fungsi:

| Fungsi | Detail |
|---|---|
| `hashPin(pin: string)` | `bcrypt.hash(pin, 10)` → string |
| `verifyPin(pin: string, hash: string)` | `bcrypt.compare(pin, hash)` → boolean |
| `createSessionToken(user)` | Buat JWT berisi `{ userId, nickname }`, sign dengan `SESSION_SECRET`, expire 7 hari |
| `verifySessionToken(token)` | Verifikasi & decode JWT → `{ userId, nickname }` atau `null` |
| `setAuthCookie(response, token)` | Set cookie: `httpOnly`, `secure`, `sameSite: strict`, `path: /`, `maxAge: 7 hari` |
| `removeAuthCookie(response)` | Hapus cookie (maxAge: 0) |
| `getAuthFromCookies()` | Baca cookie dari `next/headers`, verifikasi JWT, return user atau `null` |

### Konstanta (`src/lib/constants.ts`):
```typescript
export const COOKIE_NAME = "session";
export const MAX_LOGIN_ATTEMPTS = 5;
export const LOCK_DURATION_MINUTES = 15;
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60; // 7 hari dalam detik
```

---

## 8. API Routes

### `POST /api/auth/login`

**Request body:**
```json
{ "nickname": "Prince", "pin": "123456" }
```

**Alur:**
1. Validasi input: nickname tidak kosong, PIN 6 digit
2. Cari user di database berdasarkan `nickname`
3. Cek apakah akun terkunci (`locked_until > now`)
   - Ya → return `423 { error: "Akun dikunci, coba lagi nanti", lockedUntil: "..." }`
4. Bandingkan PIN dengan hash
   - Salah → `failed_attempts++`. Kalau sudah ≥ 5, set `locked_until` = now + 15 menit
   - Return `401 { error: "PIN salah", attemptsLeft: N }`
5. Benar → reset `failed_attempts` ke 0, bersihkan `locked_until`
6. Buat JWT, set cookie
7. Return `200 { nickname: "Prince" }`

### `POST /api/auth/logout`

1. Hapus cookie
2. Return `200 { ok: true }`

### `GET /api/auth/me`

1. Baca cookie, verifikasi JWT
2. Return `200 { userId, nickname }` atau `401 { error: "Belum login" }`

---

## 9. Middleware

**File:** `src/middleware.ts`

```typescript
// Proteksi semua route kecuali: /login, /api/auth/*, /_next/*, /favicon.ico
// Kalau cookie tidak ada atau JWT tidak valid → redirect ke /login
```

**Matcher config:**
```typescript
export const config = {
  matcher: ["/lobby/:path*"],
};
```

---

## 10. Halaman Login

**File:** `src/app/login/page.tsx`

### Desain (mobile-first):
- Tampilan: kartu di tengah layar, background warna lembut
- **Judul:** "Hai! 👋" atau nama website
- **Pilih nama:** 2 tombol besar — "Prince" dan "Alpiyanti"
  - Ketika dipilih, tombol aktif di-highlight
- **Input PIN:** 6 kotak digit terpisah (seperti OTP input), `type="password"`, `inputMode="numeric"`
- **Tombol Masuk:** disabled sampai nama dipilih + 6 digit terisi
- **Feedback error:** toast/alert di bawah tombol kalau PIN salah, tampilkan sisa percobaan
- **Info privasi:** teks kecil di bawah: "Jawaban game tersimpan di database dan secara teknis bisa dibaca pembuat website."
- Kalau sudah login → redirect otomatis ke `/lobby`

### State management:
- `useState` untuk nickname terpilih, pin, loading, error
- `fetch('/api/auth/login', { method: 'POST', body })` saat submit
- Redirect pakai `useRouter().push('/lobby')` kalau berhasil

---

## 11. Halaman Lobby (Placeholder)

**File:** `src/app/lobby/page.tsx`

### Konten sementara:
- **Sapaan:** "Hai, Prince! 💕" (atau nama user dari `/api/auth/me`)
- **Daftar mode (belum aktif):**
  - 🧠 Seberapa Kenal — "Segera hadir"
  - 💬 Kotak Jujur — "Segera hadir"
  - 🫂 Curhat AI — "Segera hadir"
- **Tombol Keluar** → `POST /api/auth/logout` → redirect ke `/login`

---

## 12. Halaman Root

**File:** `src/app/page.tsx`

- Cek apakah sudah login (lewat cookie)
  - Sudah → redirect ke `/lobby`
  - Belum → redirect ke `/login`

---

## 13. Cara Menjalankan & Menguji

### Setup awal:
```bash
# 1. Install dependensi
npm install

# 2. Copy env
cp .env.local.example .env.local
# Isi TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, SESSION_SECRET

# 3. Seed database (buat tabel + 2 akun)
npx tsx scripts/seed.ts
# Ketik PIN untuk Prince dan Alpiyanti saat diminta

# 4. Jalankan dev server
npm run dev
```

### Checklist pengujian:

| # | Test | Expected |
|---|---|---|
| 1 | Buka `localhost:3000` | Redirect ke `/login` |
| 2 | Pilih "Prince", masukkan PIN benar | Redirect ke `/lobby`, tampil "Hai, Prince!" |
| 3 | Refresh `/lobby` | Tetap di lobby (cookie masih valid) |
| 4 | Klik Keluar | Redirect ke `/login` |
| 5 | Masukkan PIN salah 5× | Muncul pesan akun dikunci 15 menit |
| 6 | Coba login saat dikunci | Muncul pesan "Akun dikunci, coba lagi nanti" |
| 7 | Buka `/lobby` tanpa login | Redirect ke `/login` |
| 8 | Login sebagai "Alpiyanti" | Berhasil, tampil "Hai, Alpiyanti!" |
| 9 | Inspect cookie di DevTools | Cookie `httpOnly` = true, value tidak bisa dibaca JS |

---

## Ringkasan File yang Dibuat

| # | File | Baris (estimasi) |
|---|---|---|
| 1 | `src/lib/db.ts` | ~10 |
| 2 | `src/lib/constants.ts` | ~10 |
| 3 | `src/lib/auth.ts` | ~70 |
| 4 | `src/app/api/auth/login/route.ts` | ~70 |
| 5 | `src/app/api/auth/logout/route.ts` | ~15 |
| 6 | `src/app/api/auth/me/route.ts` | ~20 |
| 7 | `src/app/login/page.tsx` | ~120 |
| 8 | `src/app/lobby/page.tsx` | ~60 |
| 9 | `src/app/page.tsx` | ~15 |
| 10 | `src/app/layout.tsx` | ~25 |
| 11 | `src/app/globals.css` | ~20 |
| 12 | `src/middleware.ts` | ~25 |
| 13 | `scripts/seed.ts` | ~80 |
| 14 | `scripts/reset.ts` | ~20 |
| 15 | `.env.local.example` | ~6 |
| **Total** | | **~565** |
