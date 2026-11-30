# PRD Website Berdua

## Instruksi untuk AI coding

- Bangun aplikasi sesuai PRD ini, satu tahap per satu tahap mengikuti bagian **Tahapan**.
- Setelah tiap tahap, jelaskan cara menjalankan dan mengetesnya, lalu tunggu konfirmasiku sebelum lanjut.
- Cek dokumentasi terbaru untuk library dan API AI yang dipakai.
- Jangan menambah fitur di luar PRD. Kalau ada yang ambigu, tanyakan dulu.
- Semua teks antarmuka dalam bahasa Indonesia yang santai.
- Jangan pernah menaruh token atau API key di kode browser atau di repository.

## Ringkasan

Website privat untuk dua orang (aku dan pacar) supaya bisa main bareng, ngobrol jujur, saling kenal lagi, dan curhat. Dibuat atas permintaan pacar setelah berantem.

**Tujuan**

- Mencairkan suasana lewat permainan yang dimainkan bersamaan.
- Membuka obrolan serius tanpa ada yang merasa diinterogasi.
- Memberi ruang pribadi untuk mengeluarkan unek-unek.

**Pengguna:** hanya dua akun, masing-masing dari HP sendiri. Tidak ada pendaftaran umum.

| Masuk versi pertama | Tidak masuk dulu |
| --- | --- |
| Seberapa Kenal (live) | Roda Kupon |
| Kotak Jujur (live) | Jawaban curhat dijadikan soal kuis |
| Curhat AI (sendiri-sendiri) | Aplikasi Android/iOS |
| Soal buatan AI, tersimpan di Turso | Akun untuk orang lain |

## Alur satu ronde live

1. Dua-duanya memilih mode permainan dan klik **Siap**.
2. Soal yang sama muncul, diambil acak dari stok yang belum dimainkan.
3. Masing-masing menjawab. Layar menunggu sampai dua jawaban masuk.
4. Jawaban dibuka barengan. Kuis: poin dihitung. Kotak Jujur: dibahas.
5. Lanjut ke soal berikutnya sampai sesi selesai.

## Fitur

### Seberapa Kenal

- Satu sesi berisi 10 soal pilihan ganda, 4 opsi.
- Tiap soal diisi dua hal: jawabanku dan tebakanku soal jawaban pasangan.
- Tebakan yang sama persis dengan jawaban pasangan bernilai 1 poin.
- Setelah jawaban dibuka, ada tombol **Lanjut**. Pindah soal setelah dua-duanya menekannya.
- Di akhir tampil skor masing-masing.

### Kotak Jujur

- Satu sesi berisi 5 soal terbuka, dijawab dengan teks bebas.
- Pindah soal setelah dua-duanya klik **Udah dibahas**.
- Tombol **Belum siap jawab** melewati soal untuk berdua tanpa hukuman. Jawaban yang sudah masuk tidak dibuka.
- Soal dimulai dari yang ringan (level 1), lalu bertahap ke yang lebih dalam (level 3).

### Curhat AI

- Chat pribadi; pasangan tidak bisa melihatnya.
- AI bersikap kalem dan hangat. Ia mendengarkan, membantu merapikan perasaan, tidak memihak, dan tidak menentukan siapa yang salah.
- Tombol **Bantu aku ngomong ke dia** membuat draf pesan. Pengguna menyalin dan mengirimnya sendiri.
- AI bukan pengganti bantuan profesional. Jika ada tanda bahaya, AI mengarahkan ke orang terpercaya atau tenaga ahli.

## Pembuatan soal

- AI membuat stok sekaligus, 20 soal per mode, lalu menyimpannya di Turso.
- Sesi mengambil soal acak yang belum pernah dimainkan.
- Stok baru dibuat saat sisa soal kurang dari satu sesi.
- Hasil AI diminta dalam JSON dan divalidasi (format, jumlah opsi, tidak duplikat) sebelum disimpan.

## Aturan privasi (wajib)

- Server tidak mengirim jawaban atau tebakan pasangan ke browser sebelum dua jawaban masuk.
- Curhat hanya ada di memori halaman dan hilang saat ditutup atau dimuat ulang.
- Isi curhat tidak disimpan di database, localStorage, maupun log server.
- Halaman curhat memberi tahu bahwa teksnya dikirim ke penyedia API AI untuk diproses.
- Halaman awal memberi tahu bahwa jawaban game tersimpan di database dan secara teknis bisa dibaca pembuat website.

## Teknis

| Bagian | Pilihan |
| --- | --- |
| Aplikasi | Next.js (App Router, TypeScript), tampilan utama untuk layar HP |
| Hosting | Vercel |
| Database | Turso lewat `@libsql/client`, hanya diakses dari server |
| AI | Gemini, dipanggil dari server |
| Login | Pilih nama + PIN 6 digit, di-hash, percobaan salah dibatasi, cookie httpOnly |
| Live | Cek status sesi tiap 1–2 detik, hanya saat bermain |

### Environment variable

```
TURSO_DATABASE_URL=
TURSO_AUTH_TOKEN=
AI_API_KEY=
AI_MODEL=
SESSION_SECRET=
```

Dua akun dibuat lewat script seed. Nama dan PIN tidak ditulis di kode.

### Skema database

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  nickname TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

CREATE TABLE questions (
  id INTEGER PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('kenal', 'jujur')),
  text TEXT NOT NULL UNIQUE,
  options TEXT,            -- JSON 4 opsi, hanya untuk mode 'kenal'
  level INTEGER,           -- 1-3, hanya untuk mode 'jujur'
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('kenal', 'jujur')),
  status TEXT NOT NULL CHECK (status IN ('waiting', 'playing', 'finished')),
  current_position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE session_players (
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  ready INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, user_id)
);

CREATE TABLE session_questions (
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  question_id INTEGER NOT NULL REFERENCES questions(id),
  position INTEGER NOT NULL,
  skipped INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, question_id)
);

CREATE TABLE answers (
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  question_id INTEGER NOT NULL REFERENCES questions(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  answer TEXT NOT NULL,    -- indeks opsi atau teks bebas
  guess TEXT,              -- indeks opsi, hanya untuk mode 'kenal'
  done INTEGER NOT NULL DEFAULT 0,  -- sudah klik Lanjut / Udah dibahas
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (session_id, question_id, user_id)
);
```

Skor dihitung dari tabel `answers`.

## Tahapan

1. Setup proyek, tabel Turso, seed, dan login dua akun.
2. Generator soal AI dan stok soal.
3. Ruang main live dan Seberapa Kenal.
4. Kotak Jujur di ruang main yang sama.
5. Curhat AI.
6. Uji berdua di dua HP, lalu rilis.

## Syarat dianggap selesai

- [ ] Dua HP melihat soal yang sama dengan jeda sekitar 2 detik pada koneksi normal.
- [ ] Jawaban pasangan tidak terlihat sebelum waktunya, termasuk lewat inspect browser.
- [ ] Muat ulang halaman saat bermain kembali ke soal yang sedang aktif.
- [ ] Tidak ada teks curhat di database maupun log server.
