# Design Direction — Website Berdua 💙💗

## Identitas & Suasana
- **Vibe:** Hangat, intim, main-main tapi serius di dalam. Kayak ngobrol berdua di balkon malam-malam.
- **Nada:** Santai, penuh sayang, sesekali usil. Bahasa Indonesia sehari-hari.
- **Target:** 2 orang aja — dilihat dari HP, posisi vertikal.

## Palet Warna

### Warna Utama
| Token | Hex | Fungsi |
|---|---|---|
| `--blue-50` | `#EFF6FF` | Background terang, surface card |
| `--blue-100` | `#DBEAFE` | Hover state ringan |
| `--blue-400` | `#60A5FA` | Aksen sekunder, border |
| `--blue-500` | `#3B82F6` | Tombol utama, link |
| `--blue-600` | `#2563EB` | Tombol hover |
| `--blue-900` | `#1E3A5F` | Teks heading gelap |
| `--pink-50` | `#FDF2F8` | Background alternatif, highlight |
| `--pink-100` | `#FCE7F3` | Surface card variasi |
| `--pink-400` | `#F472B6` | Aksen, indikator pasangan |
| `--pink-500` | `#EC4899` | Tombol sekunder, badge |
| `--pink-600` | `#DB2777` | Tombol hover sekunder |

### Netral & Sistem
| Token | Hex | Fungsi |
|---|---|---|
| `--slate-50` | `#F8FAFC` | Page background |
| `--slate-100` | `#F1F5F9` | Card background |
| `--slate-300` | `#CBD5E1` | Border, divider |
| `--slate-500` | `#64748B` | Teks sekunder |
| `--slate-700` | `#334155` | Teks body |
| `--slate-900` | `#0F172A` | Teks utama |
| `--green-500` | `#22C55E` | Sukses, benar |
| `--red-500` | `#EF4444` | Error, salah |
| `--amber-500` | `#F59E0B` | Warning, menunggu |

### Pemakaian Warna per Konteks
- **Prince:** Elemen warna biru (`blue-500` tombol, `blue-50` card)
- **Alpiyanti:** Elemen warna pink (`pink-500` tombol, `pink-50` card)
- **Bersama/netral:** Gradient halus `blue-500` → `pink-500` hanya di header atau aksen, BUKAN di seluruh background

## Gradien — Aturan Ketat
- ✅ Gradient `blue-500 → pink-400` boleh dipakai di: header bar, logo area, progress bar, small accent line
- ❌ DILARANG: full-page gradient background, gradient pada setiap card, gradient teks panjang
- Gradient harus punya tujuan (menandai area bersama), bukan dekorasi generik

## Tipografi
- **Font:** Inter (atau system sans-serif) — bersih, mudah dibaca di HP
- **Heading:** `font-semibold`, `tracking-tight`
- **Body:** `text-slate-700`, `leading-relaxed` (line-height 1.625)
- **Caption/helper:** `text-sm text-slate-500`
- **Skala:** 14px body, 18px subheading, 24px heading, 32px judul besar

## Komponen Utama

### Card
- `bg-white rounded-2xl shadow-sm border border-slate-200`
- Padding: `p-5` di mobile
- Tidak ada shadow berlebihan. Shadow hanya `shadow-sm` atau `shadow-md` saat hover

### Tombol
- **Primary (biru):** `bg-blue-500 hover:bg-blue-600 text-white rounded-xl px-6 py-3 font-medium`
- **Secondary (pink):** `bg-pink-500 hover:bg-pink-600 text-white rounded-xl px-6 py-3 font-medium`
- **Ghost:** `bg-transparent border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-xl`
- Tinggi minimum: 48px (mudah ditekan di HP)
- Transisi: `transition-colors duration-150`

### Input PIN
- 6 kotak terpisah, `w-12 h-14 text-center text-xl font-bold rounded-xl border-2 border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200`
- Auto-focus pindah ke kotak berikutnya setelah diisi

### Pemilih Nama (Login)
- 2 tombol besar: satu biru (Prince), satu pink (Alpiyanti)
- Yang terpilih: border tebal + background warna muda + checkmark
- Yang belum: border tipis abu-abu

## Layout
- **Mobile-first:** Max-width 480px, centered
- **Spacing:** Konsisten pakai kelipatan 4 (`p-4`, `gap-4`, `mb-6`, dll)
- **Safe area:** `px-4 pb-safe` untuk HP yang punya notch/home indicator

## Motion & Animasi
- Transisi warna: `150ms ease-out`
- Fade-in halaman: `300ms ease-out` opacity 0 → 1
- TIDAK ADA: bouncing, floating blobs, parallax, particles
- Loading state: simple pulse atau skeleton, bukan spinner berputar

## Hal yang DILARANG (Anti-Slop)
1. ❌ Background gradient full-page ungu/indigo/cyan
2. ❌ Floating orbs, blurry circles, glassmorphism berlebihan
3. ❌ Card dengan shadow-2xl di mana-mana
4. ❌ Emoji berlebihan di UI (boleh di chat/pesan, tidak di tombol navigasi)
5. ❌ Hero section besar dengan headline generik
6. ❌ Teks "Welcome to..." atau "Get started with..."
7. ❌ Dark mode (belum perlu, bikin simpel dulu)
8. ❌ Animasi yang mengganggu atau memperlambat
