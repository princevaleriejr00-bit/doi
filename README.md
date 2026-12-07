# Website Berdua 💙💗

Website privat untuk dua orang bermain bersama secara live, mengobrol jujur tanpa terasa diinterogasi, dan ruang curhat pribadi bersama AI.

## Fitur Utama

1. **Login Privat 2 Akun:** Pilih nama + PIN 6 digit (di-hash `bcrypt` cost 12, rate limit 5× salah kunci 15 menit, cookie `httpOnly`, perlindungan CSRF, `noindex`).
2. **Seberapa Kenal (Live):** 10 soal pilihan ganda (4 opsi). Isi jawaban sendiri + tebakan jawaban pasangan. Jawaban pasangan tidak dikirim server sebelum dua-duanya mengirim.
3. **Kotak Jujur (Live):** 5 pertanyaan terbuka bertahap dari Level 1 (ringan) ke Level 3 (dalam), dengan tombol **Belum siap jawab** untuk melewati soal bersama tanpa membuka jawaban yang sudah masuk.
4. **Tebak Gambar (Live):** Game melukis di papan tulis & menebak bergantian. Pelukis memakai alat kuas bebas, kotak, bulat, segitiga, penghapus, warna, & Undo; penebak melihat goresan live, dapat membuka maks 2 huruf petunjuk, batas waktu 2 menit/ronde, ronde otomatis mengikuti jumlah pemain, dan skor hanya untuk penebak.
5. **Chat Mengambang & Web Push:** Bubble chat privat yang bisa digeser & menempel ke tepi layar, tampil di semua halaman setelah login (tanpa mereset state game), mendukung emoji, cursor pagination, tanda dibaca (`Dibaca ✓✓`), **Ingat ini**, hapus pesan sendiri, sinkronisasi gabungan `/api/sync`, serta notifikasi Web Push (payload aman tanpa isi pesan).
6. **Curhat AI (Privat):** Riwayat Curhat AI tersimpan secara **privat per akun** di tabel `curhat_messages` (tidak terlihat oleh pasangan dan dapat dihapus kapan saja dengan tombol **Hapus chat**) serta bisa langsung dipakai tanpa perlu menyalakan toggle izin atau layar persetujuan. Hanya memakai OpenRouter dengan `provider.data_collection: "deny"`, konteks RAG terbatas pada jawaban game terbuka (tidak di-skip) serta pesan chat aktif (non-deleted), deteksi tanda bahaya/krisis, dan tombol **Bantu aku ngomong ke dia** (draf bisa langsung dimasukkan ke kotak ketik chat). *(Sementara disembunyikan dari UI Lobby selama pengembangan.)*
7. **Tahan AI Mati:** Tersedia 32 soal cadangan per mode (`kenal` & `jujur`) serta 50+ kata `Tebak Gambar` melalui seed sehingga seluruh game tetap berjalan penuh meski semua provider AI mati.

---

## 1. Setup Lokal

### Prasyarat
- Node.js 22+
- Database Turso (atau file SQLite lokal `file:./local.db` untuk uji lokal)

### Langkah Instalasi

```bash
npm install
cp .env.local.example .env.local
```

Isi `.env.local`:

```env
TURSO_DATABASE_URL=libsql://nama-db-kamu.turso.io
TURSO_AUTH_TOKEN=token-turso-kamu
SESSION_SECRET=string-acak-minimal-32-karakter

# Gemini (hanya untuk membuat stok soal, tidak pernah menerima data pribadi)
GEMINI_API_KEY_1=
GEMINI_API_KEY_2=
GEMINI_API_KEY_3=
GEMINI_MODELS=gemini-2.5-flash,gemini-2.5-flash-lite

# OpenRouter (fallback soal & wajib untuk Curhat AI)
OPENROUTER_API_KEY_1=
OPENROUTER_API_KEY_2=
OPENROUTER_API_KEY_3=
OPENROUTER_MODELS=nvidia/nemotron-3-super-120b-a12b:free,google/gemma-4-31b-it:free,openrouter/free

AI_TIMEOUT_MS=20000

# Web Push (VAPID) — opsional agar notifikasi muncul saat website ditutup
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:admin@example.com
```

Buat key VAPID Web Push sekali saja:
```bash
npx web-push generate-vapid-keys
```

> **Catatan keamanan:** Jangan pernah menaruh token atau API key di kode browser atau commit `.env*` ke git. Pastikan `TURSO_DATABASE_URL` diawali `libsql://` (atau `https://` / `file:`), bukan token JWT.

Buat random secret untuk `SESSION_SECRET`:
```bash
openssl rand -base64 32
```

---

## 2. Migrasi Database & Seed

### Menjalankan migrasi berversi
```bash
npm run db:migrate
```
Migrasi berada di `src/lib/migrations/` dan dicatat di tabel `schema_migrations`:
- `001_initial_schema`: 6 tabel inti PRD (`users`, `questions`, `sessions`, `session_players`, `session_questions`, `answers`) + index.
- `002_ai_and_privacy`: `users.ai_consent`, `questions.normalized_text`, `ai_usage`, `ai_cooldowns`, `question_gen_locks`, `rate_limits`.
- `003_answers_fts`: tabel FTS5 `answers_fts` + trigger sinkronisasi otomatis.
- `004_chat_and_push`: tabel `messages`, `chat_reads`, `push_subscriptions`, `users.ai_chat_consent`, serta FTS5 `messages_fts` + trigger sinkronisasi (pesan terhapus otomatis keluar dari indeks).
- `005_curhat_messages`: tabel `curhat_messages` terisolasi per `user_id` untuk menyimpan riwayat Curhat AI secara privat.
- `006_tebak_gambar`: memperluas `sessions.mode` (`'gambar'`), tabel `drawing_prompts`, dan tabel `drawing_rounds`.
- `007_drawing_prompts_source`: kolom `source` (`'seed' | 'ai'`) di `drawing_prompts` agar AI otomatis mengisi kata baru yang belum pernah dipakai.

### Seed 2 akun & soal cadangan
```bash
npm run db:seed
```
Script akan meminta nama dan PIN 6 digit secara interaktif di terminal untuk kedua akun, lalu otomatis mengisi minimal 30 soal cadangan per mode (`kenal` & `jujur`).

Untuk hanya menambah soal cadangan tanpa menyentuh akun:
```bash
npm run db:seed-questions
```

Untuk mengosongkan seluruh data saat development:
```bash
npx tsx scripts/reset.ts --confirm
```

---

## 3. Menjalankan Lokal & Pengujian

```bash
# Development server
npm run dev

# Typecheck, lint, unit & integration tests
npm run typecheck
npm run lint
npm test

# Production build
npm run build

# Playwright E2E (2 browser context bermain bersamaan)
npm run test:e2e
```

### Evaluasi Halusinasi Curhat AI (Manual ke Model Asli)
Pastikan `OPENROUTER_API_KEY_1` terisi di `.env.local`, lalu jalankan:
```bash
npm run eval:curhat
```
Script akan menguji 24 skenario (data ada, data tidak ada/terkunci izin, pertanyaan memancing, prompt injection) pada database `:memory:` terisolasi dan menampilkan hasil tiap skenario di terminal.

---

## 4. Deploy ke Vercel

1. Push repository ke GitHub/GitLab privat (pastikan `.env*` tidak ikut ter-commit).
2. Import proyek di Vercel (Framework Preset: **Next.js**).
3. Masukkan seluruh Environment Variables dari `.env.example` di **Vercel Project Settings -> Environment Variables** (untuk Production & Preview sesuai kebutuhan).
4. Jalankan migrasi dan seed terhadap database Turso produksi dari lokal sebelum pengguna login:
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
5. Deploy di Vercel. Verifikasi endpoint health check `/api/health` mengembalikan `{"status":"ok"}`.

---

## 5. Operasional: Rollback, Backup Turso, & Ganti API Key

### Rollback Aplikasi di Vercel
1. Buka **Vercel Dashboard -> Deployments**.
2. Pilih deployment stabil sebelumnya -> klik menu `...` -> **Promote to Production** (Instant Rollback).
3. Catatan skema DB: seluruh migrasi dirancang *additive/backward-compatible*, sehingga rollback versi aplikasi aman tanpa harus menghapus kolom.

### Backup & Restore Turso
Backup berkala memakai Turso CLI:
```bash
# Ekspor dump SQL ke file lokal aman (jangan di-commit ke git)
turso db shell <nama-database> .dump > backup-$(date +%F).sql
```
Cek Point-in-Time Recovery (PITR) di Turso Cloud jika ingin memulihkan database ke titik waktu sebelum insiden:
```bash
turso db create <nama-db-restore> --from-db <nama-database> --timestamp "2026-11-30T10:00:00Z"
```
Lalu arahkan `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` baru di Vercel ke database hasil restore.

### Ganti / Rotasi API Key AI
- **Gemini:** buat API key baru di Google AI Studio, ganti `GEMINI_API_KEY_1` (atau slot `_2`/`_3`) di Vercel Environment Variables, lalu redeploy.
- **OpenRouter:** buat key baru di `openrouter.ai/settings/keys`, ganti `OPENROUTER_API_KEY_1` (atau `_2`/`_3`) di Vercel, lalu redeploy.
- Jika key lama sempat terkena `401/403` dan tercatat di `ai_cooldowns`, bersihkan cooldown slot tersebut di Turso setelah mengganti key:
  ```sql
  DELETE FROM ai_cooldowns WHERE scope LIKE 'key:%';
  ```
- Untuk rotasi `SESSION_SECRET`, ubah nilai env (minimal 32 karakter acak) dan redeploy — kedua pengguna cukup login ulang dengan PIN.

---

## 6. Chat Mengambang, Web Push, & Perkiraan Kuota Polling

### Akses AI ke Game & Chat (Langsung Aktif)
- Kedua akun secara bawaan menyetujui akses Curhat AI untuk jawaban game yang **sudah terbuka berdua** (tidak di-skip) serta pesan chat yang **tidak dihapus**, sehingga pengguna dapat langsung membuka `/curhat` tanpa banner konfirmasi atau toggle perizinan.
- Jawaban game yang masih sepihak (belum dijawab pasangan), soal yang di-skip, dan pesan chat yang sudah dihapus tetap tidak pernah dikirim ke AI.

### Web Push & Panduan iPhone (iOS)
- Payload notifikasi **tidak pernah berisi isi pesan** — hanya judul default `"Berdua"` dan `"Pesan baru dari {nama}"`.
- **iPhone / iPad (iOS 16.4+):** Web Push di Safari iOS hanya tersedia setelah website ditambahkan ke Layar Utama (**Share -> Add to Home Screen**), lalu dibuka dari ikon Layar Utama tersebut. Di browser Safari biasa, panel pengaturan notifikasi otomatis menampilkan panduan ini.

### Perkiraan Pemakaian Kuota Gratis (Vercel & Turso)
Polling game dan chat digabung ke satu endpoint `GET /api/sync` dan otomatis berhenti saat tab browser tersembunyi (`visibilitychange`):
- **Aktif (chat terbuka atau sesi game aktif):** interval `1.5 detik` (`CHAT_POLL_ACTIVE_MS`) = ~`40 req/menit/HP`. Untuk 2 HP bermain aktif 1 jam/hari = ~`4.800 invocation/hari` (~`144.000/bulan`).
- **Idle di luar game (panel chat tertutup, tab terlihat):** interval `12 detik` (`CHAT_POLL_IDLE_MS`) = `5 req/menit/HP`. Untuk 2 HP membuka tab standby 2 jam/hari = ~`1.200 invocation/hari` (~`36.000/bulan`).
- **Total perkiraan pemakaian wajar berdua:** ~`180.000` invocation/bulan vs limit **Vercel Hobby 1.000.000 invocation/bulan** (~18%) dan **Turso Free 500 juta row reads/bulan** (sangat aman).

---

## 7. Troubleshooting

| Masalah | Penyebab Umum | Solusi |
|---|---|---|
| `URL_INVALID` saat konek Turso | `TURSO_DATABASE_URL` terisi token JWT atau kosong | Isi `TURSO_DATABASE_URL=libsql://...` dan taruh token JWT di `TURSO_AUTH_TOKEN`. |
| Login selalu ditolak 423 | Salah PIN 5× berturut-turut | Tunggu 15 menit, atau reset di Turso: `UPDATE users SET failed_attempts = 0, locked_until = NULL;` |
| "Curhat sedang tidak tersedia" | Tidak ada key OpenRouter atau tidak ada model `:free` yang cocok dengan `provider.data_collection: "deny"` | Cek `OPENROUTER_API_KEY_1`, cek `OPENROUTER_MODELS` (harus `:free` atau `openrouter/free`), serta cek pengaturan privasi akun OpenRouter. Sistem sengaja tidak melonggarkan filter privasi atau pindah ke Gemini. |
| Soal tidak bertambah saat stok menipis | Provider AI kena rate limit `429` | Game tetap memakai soal cadangan (`>= 30` per mode). Cek tabel `ai_usage` dan `ai_cooldowns`. |
| Dua HP tidak sinkron | Tab browser di HP tertidur / koneksi terputus | Refresh halaman atau tekan tombol **Muat ulang**; sesi otomatis memulihkan soal aktif terakhir. |
| Tombol Web Push nonaktif di iPhone | Website dibuka dari tab Safari biasa | Tambahkan website ke Layar Utama via menu Share -> Add to Home Screen, lalu aktifkan dari aplikasi Layar Utama. |

---

## 8. Checklist Uji Manual Dua HP

Lakukan pengujian ini menggunakan 2 HP berbeda (jaringan seluler / Wi-Fi) sebelum dianggap siap dipakai berdua:

- [ ] **Setup:** Migrasi (`001`–`004`) & seed sudah dijalankan; kedua akun berhasil dibuat dengan PIN rahasia masing-masing.
- [ ] **Login & Aksesibilitas:** Kedua HP login lewat `/login` (nama sesuai warna biru/pink), salah PIN 5× mengunci akun 15 menit, `/api/health` mengembalikan `{"status":"ok"}`.
- [ ] **Seberapa Kenal Live:** Kedua HP masuk Seberapa Kenal, klik **Siap main!**, dan melihat Soal 1 yang sama dalam jeda ~1–2 detik.
- [ ] **Privasi Jawaban:** HP 1 mengirim jawaban & tebakan; cek dari HP 2 (termasuk DevTools Network `/api/sync`) bahwa jawaban & tebakan HP 1 belum muncul (`null`) sampai HP 2 ikut mengirim.
- [ ] **Chat Bubble Mengambang:** Geser bubble ke kiri/kanan (posisi tersimpan), ketik jawaban game lalu buka/tutup panel chat -> pilihan/teks game tidak ter-reset; kirim pesan & emoji, cek badge belum dibaca, tanda `Dibaca ✓✓`, **Ingat ini**, hapus pesan (`Pesan dihapus`), dan antrean offline saat koneksi putus.
- [ ] **Web Push:** Klik **Aktifkan notifikasi** di Android Chrome (dan via Layar Utama di iPhone); tutup tab, kirim pesan dari HP pasangan -> muncul notifikasi `"Pesan baru dari {nama}"` tanpa isi pesan, klik membuka chat.
- [ ] **Sinkron & Reload:** Kedua HP membuka jawaban barengan, skor bertambah benar, lalu coba **reload browser** pada HP 1 saat bermain — layar langsung kembali ke soal aktif.
- [ ] **Putus Koneksi:** Matikan sebentar mode pesawat / Wi-Fi di HP 1, pastikan muncul pesan koneksi terganggu, nyalakan lagi, dan polling pulih otomatis.
- [ ] **Kotak Jujur & Skip:** Masuk Kotak Jujur, pastikan soal dimulai dari Level 1 menuju Level 3. HP 1 kirim jawaban, HP 2 klik **Belum siap jawab** -> soal dilewati untuk berdua dan jawaban HP 1 tidak pernah terbuka.
- [ ] **Curhat AI & Privasi:**
  - Pastikan toggle **AI boleh membaca jawabanku di game** dan **AI boleh membaca chat kita** default-nya mati.
  - Tanpa mengaktifkan izin pasangan (baik `ai_consent` maupun `ai_chat_consent` kedua belah pihak), cek AI tidak menyebut jawaban/chat pasangan.
  - Uji tombol **Bantu aku ngomong ke dia** -> klik **Masukkan ke chat** -> draf masuk ke kotak ketik chat tanpa terkirim otomatis.
  - Uji penolakan layanan jika OpenRouter `data_collection: "deny"` tidak tersedia -> tampil **"Curhat sedang tidak tersedia"**.
  - Cek riwayat Curhat AI tetap muncul setelah halaman `/curhat` dimuat ulang, namun tidak muncul di akun pasangan.
  - Pastikan teks curhat tidak pernah bocor ke tabel `messages`, `answers`, `ai_usage`, maupun log Vercel.
