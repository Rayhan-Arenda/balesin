# Penjelasan Proyek: Balesin

Dokumen ini disusun sebagai panduan teknis bagi pemilik proyek maupun developer baru berdasarkan pembacaan langsung isi repositori (konfigurasi, *entry point*, skema database, modul backend/worker/frontend, pengujian, serta berkas *deploy*).

---

## 1. Ringkasan Proyek

**Balesin** adalah platform *omnichannel customer service* (inbox tim bersama) dan klien email multi-akun berbasis **WhatsApp Cloud API resmi Meta** serta kanal tambahan (Telegram, Email IMAP/SMTP, Facebook Messenger, dan Instagram DM) yang dikemas sebagai produk *self-hosted* dan *white-label* buatan PT Sky Base Technology Digital (Sky Tech) (`README.md`, `CLAUDE.md`, `docs/PRD.md`). Proyek ini menyelesaikan masalah keterbatasan jumlah perangkat dan risiko pemblokiran nomor pada WhatsApp non-resmi, tingginya biaya serta ketergantungan data pada SaaS pihak ketiga, sekaligus menyatukan komunikasi pelanggan yang sebelumnya terpecah di banyak nomor menjadi satu inbox resmi dengan dukungan bot eksternal (n8n), *broadcast* template, CRM/tiket, dan AI Agent (`docs/PRD.md` §1, `docs/ARCHITECTURE.md`). Penggunanya terdiri atas lima peran dengan cakupan hak akses berbeda—**Owner**, **Admin**, **Supervisor**, **CS**, dan **Teknisi**—yang diatur terpusat melalui matriks izin RBAC (`docs/PRD.md` §4, `packages/shared/src/permissions.ts`). Selain layanan inbox CS, Balesin juga menyediakan modul **Email** terpisah (klien kotak surat multi-akun ala Outlook/Gmail) serta API publik dan lapisan kompatibel MobiChat untuk integrasi dengan sistem *billing* dan *workflow* n8n (`docs/PRD-EMAIL.md`, `apps/api/src/modules/compat-mobichat/mobichat.routes.ts`).

---

## 2. Status Pengerjaan

> **Catatan verifikasi & riwayat Git:** Pada sesi dokumentasi ini, suite tes dan build tidak dijalankan ulang; klaim status di bawah didasarkan pada keberadaan kode sumber, migrasi database, serta catatan di `docs/PROGRESS.md`, `docs/ROADMAP.md`, dan `git log -n 10`. Pemeriksaan kode pada `apps/`, `packages/`, `e2e/`, `deploy/`, dan `scripts/` juga tidak menemukan komentar `TODO`, `FIXME`, `HACK`, atau `not implemented` yang tertinggal. Pemeriksaan `git status --short` menunjukkan ada satu berkas/folder tak terlacak bernama `env` (tidak dibuka demi aturan keamanan).

### 2.1 Sudah Ada di Kode

1. **Fondasi Monorepo, Keamanan Dasar, & CI/CD (Fase 0)**
   - Monorepo `pnpm` workspace (`pnpm-workspace.yaml`), konfigurasi TypeScript strict (`tsconfig.base.json`), ESLint + Prettier (`eslint.config.js`), serta penjaga larangan pustaka WhatsApp tidak resmi (`scripts/check-forbidden-deps.mjs`, `eslint.config.js`).
   - Lingkungan dev lokal Postgres 16 + Redis 7 + Mailpit (`deploy/docker-compose.dev.yml`) dan *pipeline* GitHub Actions (`ci.yml`, `rilis.yml` di `.github/workflows/`).

2. **Autentikasi, RBAC, 2FA, Tim, & Audit (Fase 1)**
   - Wizard setup Owner pertama (`apps/api/src/modules/setup/`, `apps/web/src/features/setup/`), login + CSRF + *rate limit* + kunci akun (`apps/api/src/modules/auth/`), 2FA TOTP + kode cadangan (`apps/api/src/modules/two-factor/`, `packages/core/src/totp.ts`), undangan email (`apps/api/src/modules/invitations/`), verifikasi email (`apps/api/src/modules/email-verification/`), reset password (`apps/api/src/modules/password-reset/`), manajemen tim & sesi (`apps/api/src/modules/team/`, `apps/api/src/modules/sessions/`), dan *audit log* (*append-only* via migrasi `packages/db/drizzle/0002_audit_log_hanya_tambah.sql`, modul `apps/api/src/modules/audit/`).
   - Matriks izin 5 peran di `packages/shared/src/permissions.ts` yang ditegakkan oleh hook `apps/api/src/http/route-access.ts` dan *guard* rute frontend `apps/web/src/app/guards.ts`.

3. **WhatsApp Cloud API & Inbox Real-Time (Fase 2)**
   - Wizard koneksi WhatsApp Cloud API, enkripsi kredensial AES-256-GCM (`packages/core/src/crypto.ts`), dan klien Meta Graph API v26.0 (`packages/core/src/meta/graph-client.ts`, `apps/api/src/modules/channels/`).
   - Penerima webhook Meta (`apps/api/src/modules/webhooks/whatsapp-webhook.routes.ts`), pemroses antrean masuk (`apps/worker/src/queues/webhooks.ts`, `apps/worker/src/inbound/`), penyimpanan media lokal (`packages/core/src/media/store.ts`, `apps/api/src/modules/messages/`).
   - Inbox real-time WebSocket (`apps/api/src/modules/realtime/inbox-stream.ts`, `apps/web/src/features/inbox/`), penugasan/ambil/alihkan/selesai (`apps/api/src/modules/inbox/assignment.service.ts`), catatan sesi & tag (`panel.service.ts`, `apps/api/src/modules/tags/`), *quick reply* `/` (`apps/api/src/modules/quick-replies/`), batas kirim & rem darurat (`apps/api/src/modules/sending-limits/`), dan notifikasi Web Push + PWA (`packages/core/src/push/web-push.ts`, `apps/web/vite/service-worker-plugin.ts`, `apps/web/src/sw/sw.ts`).

4. **Bot Eksternal, API Publik v1, Webhook Keluar, & Kompatibilitas MobiChat (Fase 3 — Sebagian Besar)**
   - API key ber-scope & OpenAPI `/api/docs` (`apps/api/src/modules/api-keys/`, `apps/api/src/modules/public-api/`), webhook keluar bertanda tangan dengan proteksi SSRF (`apps/api/src/modules/outgoing-webhooks/`, `packages/core/src/net/outgoing-webhook.ts`, `apps/worker/src/queues/webhooks-out.ts`).
   - Lapisan kompatibel MobiChat `/api/public/*` dan `/api/bot/*` (`apps/api/src/modules/compat-mobichat/mobichat.routes.ts`), saklar bot & jam kerja bot (`apps/api/src/modules/bot/`), serta pesan interaktif (`packages/shared/src/interactive.ts`).

5. **Template Meta & Broadcast (Fase 4)**
   - Sinkronisasi & pengajuan template Meta + preset industri (`apps/api/src/modules/templates/`, `packages/shared/src/template-presets.ts`, `apps/web/src/features/templates/`).
   - Broadcast dengan parser CSV/XLSX terisolasi di `worker_threads` (`apps/api/src/modules/broadcasts/import-thread.ts`, `recipient-import.ts`), estimasi biaya, persetujuan, *throttling*, alarm Telegram (`apps/worker/src/queues/broadcast.ts`, `apps/web/src/features/broadcast/`).

6. **CRM, Tiket, Departemen, Laporan, & Jam Kerja (Fase 5)**
   - Kontak, atribut kustom, impor/ekspor, gabung duplikat (`apps/api/src/modules/contacts/`, `apps/api/src/modules/attributes/`, `apps/web/src/features/contacts/`, termasuk fitur terbaru dari commit `30604e5` untuk tambah kontak manual dan ubah nama dari kepala chat).
   - Tiket multi-board Kanban/Daftar (`apps/api/src/modules/tickets/`, `apps/web/src/features/tickets/`), departemen (`apps/api/src/modules/departments/`), CSAT & jam kerja/round-robin (`apps/api/src/modules/workspace/`), dan laporan kinerja + biaya Meta (`apps/api/src/modules/reports/`).

7. **Kanal Tambahan (Fase 6)**
   - Telegram Bot (`packages/core/src/net/telegram.ts`), Email sebagai kanal Inbox (`packages/core/src/channels/email-imap.ts`, `apps/worker/src/queues/channel-mailboxes.ts`), serta Messenger & Instagram (`apps/api/src/modules/channel-connections/`, `apps/api/src/modules/webhooks/channel-webhooks.routes.ts`).
   - *Catatan:* Berdasarkan `docs/PROGRESS.md` dan `docs/BUTUH-TOBING.md` #15–#17, kode Messenger/Instagram siap di sisi aplikasi namun masih menunggu App Review Meta, dan Telegram/Email produksi menunggu token/kredensial sungguhan dari pemilik proyek.

8. **Self-Hosted Deploy & White-Label (Fase 7)**
   - Dockerfile multi-stage non-root (`deploy/docker/Dockerfile`), Compose produksi dengan gateway nginx & profil Caddy/Cloudflare Tunnel (`deploy/docker-compose.yml`, `deploy/Caddyfile`, `deploy/docker/gateway/nginx.conf`, `deploy/nginx/balesin.conf`), installer (`deploy/install.sh`), CLI pengelola (`deploy/balesin`, `apps/api/src/cli/migrate.ts`, `apps/api/src/cli/reset-owner-password.ts`), serta kustomisasi merek & pembuatan ikon PWA lewat `sharp` (`apps/api/src/modules/branding/`, `apps/web/src/features/branding/`).

9. **Modul Email Multi-Akun Tahap 9.0, 9.1, 9A, & 9B (Fase 9 — Rilis v1.1.0)**
   - Tahap 9.0 (Cc/Bcc di kanal Email & akses per kanal: `apps/api/src/modules/channel-access/`), tahap 9.1 (API kirim email, template email + preset ISP, generator QRIS PNG di `packages/core/src/mail/qris.ts`: `apps/api/src/modules/email-send/`, `email-message-templates/`, `apps/worker/src/queues/email-outbound.ts`), serta tahap 9A & 9B (klien Email multi-akun IMAP/SMTP, IDLE *supervisor*, sanitasi HTML + proksi gambar, tulis/balas/teruskan, identitas, tanda tangan, draf, outbox: `apps/api/src/modules/mail/`, `apps/worker/src/mail/`, `apps/worker/src/mail-idle/`, `packages/core/src/mail-client/`, `apps/web/src/features/mail/`).

10. **AI Agent & Aplikasi Claude (Dimajukan dari Fase 8 di Branch `dev`)**
    - AI Agent server menggunakan `@anthropic-ai/sdk` (`packages/core/src/ai/claude-agent.ts`, `apps/api/src/modules/ai-agents/`, `apps/worker/src/queues/ai-agent.ts`, migrasi `0041`–`0042`, commit `e3da948`).
    - Konektor MCP untuk Aplikasi Claude Pro/Max/Ultra di `POST /api/mcp` menggunakan `@modelcontextprotocol/server` (`apps/api/src/modules/claude-app/claude-mcp.ts`, `claude-mcp.routes.ts`, `claude-app.service.ts`, migrasi `0043`, commit `1f29c46`).

---

### 2.2 Sedang Dikerjakan atau Belum Selesai

1. **Perbaikan CLI `balesin update` (Kandidat Rilis `1.1.1` di Branch `dev`)**
   - Commit `6b1eba0` dan `7768e89` memperbaiki penanganan gagal unduh rilis, verifikasi versi berjalan, dan migrasi kebijakan tanda tangan di `deploy/balesin` dan `deploy/install.sh`. Menurut `docs/PROGRESS.md`, perubahan ini masih berada di branch lokal `dev` (belum dibuat PR ke `main`/tag `v1.1.1`) dan terhambat akses repo GitHub (`docs/BUTUH-TOBING.md` #24).

2. **Modul AI Agent & Aplikasi Claude Belum Diuji dengan Layanan Anthropic/Claude Sungguhan**
   - Meskipun kode, migrasi (`0041`–`0043`), dan tes E2E dengan server tiruan (`e2e/stack/fake-claude-server.ts`) sudah ada di branch `dev`, `docs/PROGRESS.md` dan `docs/BUTUH-TOBING.md` (#25, #26) menyatakan secara eksplisit bahwa kedua fitur ini **belum pernah dicoba menggunakan API key Claude sungguhan maupun akun claude.ai produksi**.

3. **Pekerjaan Lanjutan & Poles Desain Modul Email (Tertunda ke 9C)**
   - Menurut `docs/PROGRESS.md` (bagian *Ditunda ke 9C* & *Poles desain*), masih ada beberapa celah 9B yang sengaja ditunda: pengaturan batas kirim Email di UI (`maxRecipientsPerEmail`, `maxAttachmentTotalMb`), pilihan akun `acc_` di pengirim API email (`email-send`), baki *outbox* gagal, penyempurnaan minor UI/keamanan (`M12`–`M13`, `m4`–`m8`, `9B-m2`..`m9`, `P2-R1`..`P2-R3`), serta beberapa tes integrasi API yang sensitif terhadap beban mesin saat dijalankan paralel.

---

### 2.3 Belum Ada di Kode (Disebut di `README.md`, `docs/ROADMAP.md`, `docs/PRD-EMAIL.md`, atau `docs/BUTUH-TOBING.md`)

1. **Mode Tangkap Vendor Qiscus (`/compat/<vendor>/*`) — Fase 3**
   - Terdaftar sebagai belum selesai (`[ ]`) di `docs/ROADMAP.md` dan tidak ditemukan rute `/compat/` di `apps/api/src/`. Terblokir kebutuhan penangkapan format dari aplikasi billing (`docs/BUTUH-TOBING.md` #10).

2. **Modul Email Lanjutan (9C, 9D, 9E) — Fase 9**
   - Tercatat belum dicentang (`[ ]`) di `docs/ROADMAP.md` dan menunggu keputusan pemilik proyek (`docs/PROGRESS.md`):
     - **9C:** pengelompokan utas lanjutan, panel Saring lengkap, label berwarna, aksi massal & pintasan keyboard, panel Info pengirim di samping baca email, serta laci/geser arsip HP penuh.
     - **9D:** tab Prioritas/Lainnya, aturan otomatis email, penugasan/status utas, catatan internal & `@sebut`, tunda (*snooze*) & pengingat, balasan otomatis, tampilan tersimpan, blokir/berhenti langganan 1 klik.
     - **9E:** OAuth2 Microsoft 365 (Graph) & Google Workspace (XOAUTH2), POP3, jadwalkan kirim, API & webhook `mail.*`, bot eksternal per akun email, serta asisten foto pengirim BIMI (`docs/PRD-EMAIL.md` §4.12).

3. **Fitur Masa Depan (Fase 8 — "NANTI" di `docs/ROADMAP.md` & `docs/PRD.md`)**
   - Meta Tech Provider (Embedded Signup + Coexistence QR), aplikasi mobile native Expo (Play Store/App Store), *visual flow builder*, WhatsApp Calling API, manajemen lisensi aktivasi, serta AI Agent tahap 2 (alat n8n cek tagihan/gangguan, membaca gambar, unggah paket skill `.zip`).

4. **Aset Visual Kak Sky Tambahan & Pengaturan Produksi**
   - `docs/BUTUH-TOBING.md` #5 mencatat 9 pose satuan Kak Sky (`kak-sky-wave`, `kak-sky-inbox-empty`, dll.) belum tersedia di `assets/brand/` (saat ini memakai ilustrasi netral). Kredensial produksi (Meta, SMTP, Telegram, akses repo GitHub/GHCR) juga menunggu tindakan pemilik proyek (`docs/BUTUH-TOBING.md` #3–#8, #14–#26).

---

## 3. Struktur Folder

> Folder hasil generasi/dependensi seperti `node_modules/`, `.git/`, serta berkas besar/media (`assets/brand/*.png` berukuran ±1,5–1,9 MB dan hasil tangkapan layar review desain di `docs/design-reviews/` dan `docs/audits/`) diabaikan dari penelusuran mendalam. Berkas tak terlacak `env` di akar repo tidak dibuka sesuai aturan keamanan.

```text
balesin/
├── .claude/                    # Konfigurasi, agen khusus, slash command (/lanjut, /audit), & hook edit
├── .github/                    # Pipeline CI/CD GitHub Actions (ci.yml, rilis.yml) & Dependabot
│   ├── actions/                # Composite action setup Node/pnpm & service Postgres/Redis
│   └── workflows/              # Workflow kualitas/tes/e2e/build & rilis bertanda tangan cosign
├── apps/                       # Tiga aplikasi utama yang dijalankan terpisah saat produksi
│   ├── api/                    # Server HTTP REST + WebSocket (Fastify) & CLI server (migrasi/reset)
│   │   └── src/                # Entry point (index.ts), rakitan app (app.ts), modul domain, & antrean
│   ├── web/                    # Antarmuka SPA + PWA (React, Vite, TanStack Router & Query)
│   │   ├── public/             # Aset statis PWA, favicon, dan theme-init.js (anti-kedip tema)
│   │   ├── src/                # Entry point (main.tsx), router, shell, fitur per menu, & service worker
│   │   └── vite/               # Plugin Vite internal: pembangkit token CSS, favicon, & SW/manifest PWA
│   └── worker/                 # Pemroses job latar belakang (BullMQ) & pengawas IMAP IDLE
│       └── src/                # Entry point (index.ts), runtime worker (runtime.ts), & handler antrean
├── assets/                     # Aset branding raster/vektor (logo-sheet, login-hero, kak-sky-sheet; >1 MB)
├── deploy/                     # Skrip & konfigurasi deploy self-hosted (Docker, Nginx, Caddy, CLI)
│   ├── dev/                    # Skrip init SQL database test untuk development lokal
│   ├── docker/                 # Dockerfile multi-stage (api/worker/web), gateway nginx, & cek lisensi
│   └── nginx/                  # Contoh blok server reverse proxy Nginx untuk host produksi
├── docs/                       # Dokumentasi produk (PRD, arsitektur, kontrak API, panduan, hasil audit)
│   ├── audits/                 # Laporan audit akhir v1.0 beserta rincian bukti
│   ├── design/                 # Mockup HTML & screenshot acuan desain (modul Email)
│   ├── design-reviews/         # Catatan & tangkapan layar evaluasi kritikus desain per fase
│   ├── panduan/                # Panduan pengguna akhir (bahasa Indonesia)
│   ├── reference/              # Referensi screenshot MobiChat & ekspor workflow n8n
│   └── security-reviews/       # Laporan audit keamanan per fase & fitur
├── e2e/                        # Pengujian End-to-End & tangkapan layar otomatis (Playwright)
│   ├── capture/                # Skrip pengambilan screenshot otomatis 390px & 1440px (terang/gelap)
│   ├── stack/                  # Server tiruan (Meta, Telegram, IMAP/SMTP, Claude) & starter backend E2E
│   └── tests/                  # Spesifikasi uji alur lengkap Playwright
├── packages/                   # Paket internal workspace (`@balesin/*`) yang dipakai lintas aplikasi
│   ├── core/                   # Utilitas khusus SERVER (logger, kripto, Redis, Meta/SMTP/IMAP/AI client)
│   ├── db/                     # Skema Drizzle ORM, 44 berkas migrasi SQL (0000–0043), & helper akses DB
│   └── shared/                 # Skema Zod, konstanta rute, matriks izin RBAC, & design tokens (browser-safe)
├── scripts/                    # Skrip utilitas repo (check-forbidden-deps.mjs untuk cek pnpm-lock.yaml)
├── .env.example                # Contoh seluruh variabel lingkungan infrastruktur (dev & produksi)
├── CLAUDE.md                   # Pedoman kerja orkestrator, aturan keras, & peta dokumen
├── eslint.config.js            # Aturan lint terpusat + pemblokiran import library WA tidak resmi & api→worker
├── package.json                # Skrip monorepo root & devDependencies lint/format/TypeScript
├── pnpm-workspace.yaml         # Daftar workspace & `catalog:` versi paket terpusat + overrides
├── README.md                   # Ringkasan singkat & cara mulai pengembangan
└── tsconfig.base.json          # Konfigurasi dasar TypeScript strict untuk seluruh paket
```

### File Paling Penting untuk Dipahami & Keterhubungannya

#### 1. Jalur Backend API (`apps/api/`)
- **`apps/api/src/index.ts` (Entry point API):** Membaca konfigurasi melalui `loadConfig()` (`apps/api/src/config.ts`), membuat logger Pino (`packages/core/src/logger.ts`), menyambungkan PostgreSQL (`packages/db/src/client.ts`) dan dua koneksi Redis (`packages/core/src/redis.ts` — satu untuk *rate-limit*/pub-sub, satu khusus antrean BullMQ agar request HTTP tidak terblokir), membuat 5 produser antrean (`apps/api/src/queues/`), lalu memanggil `buildApp()` dan mendaftarkan *graceful shutdown* (`packages/core/src/shutdown.ts`).
- **`apps/api/src/app.ts` (Perakit Aplikasi Fastify):** Mengonfigurasi validator/serializer Zod, penghapusan parser `text/plain`, plugin keamanan & CORS (`apps/api/src/http/security.ts`), WebSocket, *error handler* (`apps/api/src/http/error-handler.ts`), hook otorisasi bawaan-tolak (`apps/api/src/http/route-access.ts` + `apps/api/src/modules/auth/auth.hook.ts`), inisialisasi seluruh service domain, pembersih media berkala, serta registrasi seluruh plugin rute modul (40+ folder di `apps/api/src/modules/`).
- **`apps/api/src/config.ts` & `.env.example`:** Menetapkan batas ketat antara infrastruktur (`.env`) dan pengaturan bisnis (UI/database). Variabel yang dibaca meliputi `NODE_ENV`, `APP_URL`, `API_URL`, `API_HOST`, `API_PORT`, `LOG_LEVEL`, `TRUST_PROXY`, `DATABASE_URL`, `REDIS_URL`, `BALESIN_MASTER_KEY`, `SESSION_SECRET`, `SETUP_TOKEN`, cadangan `SMTP_*`, `META_GRAPH_VERSION`, `META_GRAPH_BASE_URL` (khusus non-produksi), `MEDIA_DIR`, dan `OUTBOUND_PRIVATE_ALLOWLIST`.
- **`apps/api/src/cli/migrate.ts` & `reset-owner-password.ts`:** Titik masuk terpisah di `apps/api/tsup.config.ts` untuk menjalankan migrasi Drizzle + pembuatan peran database runtime berhak minimal (`db-roles.ts`) dan pemulihan password Owner tanpa SMTP lewat STDIN.

#### 2. Jalur Worker Latar Belakang (`apps/worker/`)
- **`apps/worker/src/index.ts` (Entry point Worker):** Memuat `WorkerConfig` (`apps/worker/src/config.ts`), membuka koneksi Redis (`role: 'queue'`) dan PostgreSQL, menginisialisasi `SecretBox` (`packages/core/src/crypto.ts`), klien Meta Graph, klien Telegram, serta `MediaStore` bersama `api`, lalu memanggil `startWorkers()`.
- **`apps/worker/src/runtime.ts` (Orkestrator Antrean BullMQ):** Menjalankan seluruh *worker* dan penjadwal (*scheduler*) untuk antrean: `system`, `email` (email notifikasi sistem), `webhooks` (event masuk WA/Telegram/Email/FB/IG), `messages` (pengiriman pesan keluar), `notifications` (Web Push), `maintenance` (retensi payload), `webhooks-out` (webhook keluar), `broadcast` (kampanye massal), `channels` (polling IMAP kanal Inbox), `email-outbound` (antrean email API 9.1), `ai-agent` (balasan Claude), serta gugus antrean modul Email `mail` (`mail`, `mail-schedule`, `mail-send`) beserta `IdleSupervisor` (`apps/worker/src/mail-idle/supervisor.ts`) untuk koneksi IMAP IDLE *real-time*.

#### 3. Jalur Frontend Web & PWA (`apps/web/`)
- **`apps/web/index.html` & `apps/web/src/main.tsx` (Entry point Web):** Memuat `public/theme-init.js` lebih dulu agar tidak ada *flash* tema, menonaktifkan probe `Function('')` Zod (`src/zod-config.ts`) demi CSP ketat, menyetel pesan error Zod berbahasa Indonesia (`configureZodLocale`), mendaftarkan Service Worker (`src/pwa/service-worker.ts`), lalu merender `AppProviders` (`QueryClientProvider`, `BrandProvider`, `ThemeProvider`, `TooltipProvider`) dan `RouterProvider`.
- **`apps/web/src/app/router.ts` & `apps/web/src/app/guards.ts`:** Mendefinisikan seluruh rute berbahasa Indonesia (`/setup`, `/masuk`, `/inbox`, `/email`, `/kontak`, `/broadcast`, `/tiket`, `/laporan`, `/ai-agent`, `/pengaturan/*`, dll.) dengan *lazy loading* per halaman di `apps/web/src/features/` dan pemeriksaan sesi/izin sebelum rute dimuat.
- **`apps/web/vite.config.ts` & `apps/web/vite/`:** Selain proxy `/api` (termasuk WebSocket) ke backend, plugin internal `designTokens` mengompilasi `packages/shared/src/design-tokens.ts` menjadi `virtual:design-tokens.css`, sedangkan `serviceWorker` mem-bundle `src/sw/sw.ts` menjadi `sw.js` dan menghasilkan `manifest.webmanifest`.

#### 4. Paket Bersama (`packages/`)
- **`packages/shared/src/index.ts`:** Kontrak tunggal tipe data, skema validasi Zod, alamat endpoint (`api-routes.ts`), token desain (`design-tokens.ts`), dan matriks RBAC (`permissions.ts`). Dilarang mengimpor modul Node.js karena ikut di-bundle ke browser.
- **`packages/core/src/index.ts`:** Logika dan klien eksternal khusus server (`api` dan `worker`): enkripsi `SecretBox`, `Secret` + redaksi log (`redact.ts`), klien Graph API Meta, klien IMAP/SMTP (`imapflow`/`nodemailer`/`mailparser`/`htmlparser2`/`sanitize-html`), generator PNG QRIS, Web Push RFC 8291, pemanggil Claude SDK, serta proteksi SSRF untuk webhook keluar.
- **`packages/db/src/index.ts` & `packages/db/src/schema/index.ts`:** Definisi skema PostgreSQL menggunakan Drizzle ORM (38 berkas modul skema di `packages/db/src/schema/`) dan 44 berkas migrasi SQL berurutan (`0000`–`0043`) di `packages/db/drizzle/`, serta generator ID (`ids.ts`, UUIDv7).

#### 5. Infrastruktur & Deploy (`deploy/`)
- **`deploy/docker/Dockerfile` & `deploy/docker-compose.yml`:** Satu Dockerfile menghasilkan tiga image produksi non-root (`api`, `worker`, `web` berbasis nginx-unprivileged) dengan filesystem *read-only* dan `THIRD-PARTY-NOTICES` untuk kepatuhan lisensi native `sharp`/`libvips`. Compose memisahkan jaringan internal `data` (Postgres + Redis) dan jaringan `edge` (`web` gateway + `api` + `worker` + opsional profil `caddy` atau `cloudflared`).
- **`deploy/install.sh` & `deploy/balesin`:** Skrip instalasi satu perintah dan CLI operasi harian (`status`, `logs`, `backup` terenkripsi, `restore`, `update` dengan verifikasi checksum + tanda tangan `cosign` + rollback otomatis, serta `reset-owner-password`).

---

## 4. Tech Stack

| Kategori | Teknologi | Versi | Kegunaan di proyek ini | Bukti (file) |
|---|---|---|---|---|
| **Bahasa** | TypeScript | `6.0.3` (ES2023, `strict`) | Bahasa utama backend, worker, frontend, & paket bersama | `pnpm-workspace.yaml`, `tsconfig.base.json` |
| **Bahasa** | Bash (POSIX/GNU) | — | Skrip installer produksi & CLI manajemen server `balesin` | `deploy/install.sh`, `deploy/balesin` |
| **Bahasa** | SQL (PostgreSQL) | — | Berkas migrasi skema Drizzle & inisialisasi DB tes | `packages/db/drizzle/0000_fondasi_akun.sql`, `deploy/dev/init-test-db.sql` |
| **Framework** | Fastify | `5.12.8` | Framework HTTP REST API & WebSocket | `apps/api/package.json`, `apps/api/src/app.ts` |
| **Framework** | React | `19.3.1` | Pustaka UI utama antarmuka web SPA/PWA | `apps/web/package.json`, `apps/web/src/main.tsx` |
| **Frontend** | Vite | `8.3.8` | *Dev server*, *bundler* produksi, & plugin SW/design token | `apps/web/package.json`, `apps/web/vite.config.ts` |
| **Frontend** | TanStack Router & Query | `1.170.46` / `5.107.1` | *Routing* berbasis tipe dengan *guard* izin & manajemen state server | `apps/web/src/app/router.ts`, `apps/web/src/app/AppProviders.tsx` |
| **Frontend** | Radix UI & Lucide React | `1.8.1` / `1.72.0` | Primitif aksesibel (menu, tooltip, dialog) & ikon UI | `apps/web/package.json`, `apps/web/src/components/ui/` |
| **Frontend** | Fontsource Variable (Plus Jakarta Sans & JetBrains Mono) | `5.3.0` | Font *self-hosted* tanpa CDN (termasuk preload & fallback metrik) | `apps/web/src/styles/fonts.css` |
| **Backend** | Node.js | `>=22` (`22.23.5-alpine3.24` di Docker) | Runtime JavaScript server untuk `api` dan `worker` | `.nvmrc`, `package.json`, `deploy/docker/Dockerfile` |
| **Backend** | BullMQ | `6.7.2` | Antrean job asinkron & penjadwal berkala di atas Redis | `apps/api/src/queues/`, `apps/worker/src/runtime.ts` |
| **Backend** | Zod & `fastify-type-provider-zod` | `4.6.7` / `7.0.0` | Validasi skema bersama, penyaringan respons API, & OpenAPI | `packages/shared/src/index.ts`, `apps/api/src/app.ts` |
| **Backend** | `@node-rs/argon2` & `crypto` bawaan Node | `2.2.2` | Hashing password (Argon2id), enkripsi rahasia AES-256-GCM, & TOTP | `apps/api/src/modules/auth/password-hasher.ts`, `packages/core/src/crypto.ts` |
| **Database** | PostgreSQL | `16` (`16.15-alpine3.24` di produksi) | Penyimpanan utama relasional, *audit log*, full-text & trigram search | `deploy/docker-compose.yml`, `deploy/docker-compose.dev.yml` |
| **Database** | Drizzle ORM & `pg` | `0.45.4` / `8.23.1` | Query builder SQL *type-safe*, definisi skema, & *connection pool* | `packages/db/src/client.ts`, `packages/db/src/schema/index.ts` |
| **Database** | Redis | `7` (`7.4.12-alpine3.22` di produksi) | Broker antrean BullMQ, *rate limit*, kunci akun, & pub/sub real-time | `deploy/docker-compose.yml`, `packages/core/src/redis.ts` |
| **AI/ML** | `@anthropic-ai/sdk` | `1.25.0` | Pemanggilan model Claude (Anthropic API) untuk AI Agent server | `packages/core/src/ai/claude-agent.ts` |
| **AI/ML** | `@modelcontextprotocol/server` | `2.6.0` | Server MCP (`POST /api/mcp`) untuk konektor Aplikasi Claude | `apps/api/src/modules/claude-app/claude-mcp.ts` |
| **API Eksternal** | Meta Graph API (WhatsApp Cloud, Messenger, Instagram) | `v26.0` (bawaan, dapat dikonfigurasi) | Pengiriman/penerimaan pesan resmi Meta, template, & profil bisnis | `.env.example`, `packages/core/src/meta/graph-client.ts` |
| **API Eksternal** | Telegram Bot API | — (HTTPS `api.telegram.org`) | Kanal chat Telegram CS & alarm operasional ke grup Telegram | `packages/core/src/net/telegram.ts`, `apps/api/src/modules/broadcasts/` |
| **API Eksternal** | IMAP / SMTP (`imapflow`, `nodemailer`, `mailparser`) | `2.12.1` / `10.5.0` / `3.14.5` | Koneksi kotak surat eksternal (Inbox Email & modul Email 9A/9B) | `packages/core/src/mail-client/`, `packages/core/src/mail/` |
| **API Eksternal** | Webhook keluar & Web Push | — (fetch + RFC 8291/VAPID) | Integrasi ke n8n / *billing* (termasuk mode MobiChat) & notifikasi push | `packages/core/src/net/outgoing-webhook.ts`, `packages/core/src/push/web-push.ts` |
| **Tools** | `pnpm`, `tsup`, `tsx`, `drizzle-kit` | `12.18.0` / `9.0.0` / `4.23.15` / `0.31.11` | Manajemen monorepo, bundling server, dev runner, & generator migrasi | `package.json`, `apps/api/tsup.config.ts`, `packages/db/drizzle.config.ts` |
| **Tools** | Vitest, Playwright, ESLint, Prettier, Shellcheck | `5.1.0` / `1.65.0` / `10.14.0` / `3.9.10` | Pengujian unit/integrasi/E2E, analisis statis, & pemformatan kode | `package.json`, `e2e/package.json`, `.github/workflows/ci.yml` |
| **Deployment** | Docker, Docker Compose, Nginx, Caddy, Cloudflare Tunnel, Cosign, Trivy | Nginx `1.30.7`, Caddy `2.11.9`, Cloudflared `2026.11.0`, Cosign `v3.1.4` | Orkestrasi kontainer multi-arsitektur (`amd64`/`arm64`), gateway, TLS, verifikasi tanda tangan, & pindai CVE | `deploy/docker-compose.yml`, `deploy/docker/Dockerfile`, `.github/workflows/rilis.yml` |

---

## 5. Package yang Dipakai

Catatan monorepo:
- Versi bertanda `catalog:` mengacu pada kunci versi terpusat di `pnpm-workspace.yaml`.
- Paket internal antar-workspace adalah `@balesin/shared` (`packages/shared`), `@balesin/core` (`packages/core`), dan `@balesin/db` (`packages/db`). Karena `tsup` mem-bundle `@balesin/*` ke dalam `apps/api` dan `apps/worker` sembari menjaga dependensi pihak ketiga tetap eksternal, seluruh paket pihak ketiga yang dipakai `@balesin/core` dan `@balesin/db` juga dideklarasikan ulang di `apps/api/package.json` dan `apps/worker/package.json` (diverifikasi saat build oleh `packages/core/scripts/check-bundle-deps.mjs`).

### 5.1 Dependencies (Produksi)

#### A. Backend & Server (`apps/api`, `apps/worker`, `packages/core`, `packages/db`, `packages/shared`)

| Package | Versi | Kegunaan di proyek ini | Dipakai di file |
|---|---|---|---|
| `@anthropic-ai/sdk` | `1.25.0` | Klien resmi Anthropic API untuk fitur AI Agent Claude | `packages/core/src/ai/claude-agent.ts` |
| `@fastify/cors` | `11.4.1` | Pengaturan CORS ketat (hanya `APP_URL`) di API | `apps/api/src/http/security.ts` |
| `@fastify/helmet` | `13.2.0` | Header keamanan HTTP (CSP, CORP, COOP, HSTS, X-Frame-Options) | `apps/api/src/http/security.ts` |
| `@fastify/multipart` | `10.1.8` | Unggah berkas (media chat, lampiran email, impor CSV/XLSX, logo) | `apps/api/src/modules/broadcasts/broadcasts.routes.ts`, `apps/api/src/modules/contacts/crm.routes.ts`, `apps/api/src/modules/email-send/email-send.routes.ts`, `apps/api/src/modules/mail/mail-compose.routes.ts`, `apps/api/src/modules/messages/outbound.routes.ts`, `apps/api/src/modules/public-api/public-api.routes.ts` |
| `@fastify/websocket` | `11.3.7` | Koneksi WebSocket real-time untuk pembaruan Inbox & modul Email | `apps/api/src/app.ts`, `apps/api/src/modules/realtime/inbox-stream.routes.ts` |
| `@modelcontextprotocol/server` | `2.6.0` | Menyajikan server Model Context Protocol (`/api/mcp`) bagi Aplikasi Claude | `apps/api/src/modules/claude-app/claude-mcp.ts`, `apps/api/src/modules/claude-app/claude-mcp.routes.ts` |
| `@node-rs/argon2` | `2.2.2` | Hashing dan verifikasi password pengguna dengan Argon2id | `apps/api/src/modules/auth/password-hasher.ts` |
| `@zxcvbn-ts/language-common` | `3.0.4` | Daftar kata sandi umum (±49 ribu entri) untuk menolak password lemah | `apps/api/src/modules/auth/common-passwords.ts` |
| `bullmq` | `6.7.2` | Antrean job latar belakang, retry, *rate limit*, dan job berjadwal | `apps/api/src/queues/*.ts`, `apps/worker/src/runtime.ts`, `apps/worker/src/queues/*.ts` |
| `drizzle-orm` | `0.45.4` (`catalog:`) | ORM, definisi skema tabel, dan query SQL *type-safe* ke PostgreSQL | `packages/db/src/client.ts`, `packages/db/src/schema/*.ts`, `apps/api/src/modules/**/*.ts`, `apps/worker/src/**/*.ts` |
| `fastify` | `5.12.8` | Server HTTP inti dan siklus hook/plugin API | `apps/api/src/app.ts`, `apps/api/src/http/*.ts`, `apps/api/src/modules/*/*.routes.ts` |
| `fastify-plugin` | `6.0.1` | Pembungkus plugin Fastify lintas enkapsulasi (keamanan, webhook raw body) | `apps/api/src/http/security.ts`, `apps/api/src/modules/webhooks/whatsapp-webhook.routes.ts`, `apps/api/src/modules/webhooks/channel-webhooks.routes.ts` |
| `fastify-type-provider-zod` | `7.0.0` | Integrasi validator & serializer Zod langsung pada definisi rute Fastify | `apps/api/src/app.ts`, `apps/api/src/http/error-handler.ts`, `apps/api/src/modules/*/*.routes.ts` |
| `htmlparser2` | `12.0.0` | Parsing DOM/HTML aman untuk penjaga HTML & penyaringan tampilan email | `packages/core/src/mail/html-guard.ts`, `packages/core/src/mail-client/display-html.ts` |
| `imapflow` | `2.12.1` | Klien IMAP & IDLE untuk sinkronisasi kotak masuk Email (Fase 6 & 9) | `packages/core/src/channels/email-imap.ts`, `packages/core/src/mail-client/imap-account.ts` |
| `ioredis` | `6.0.0` (`catalog:`) | Klien Redis untuk *rate limiter*, kunci sesi/login, pub/sub WS, & BullMQ | `packages/core/src/redis.ts`, `apps/api/src/queues/*.ts`, `apps/worker/src/queues/*.ts` |
| `mailparser` | `3.14.5` | Parsing email mentah (header, MIME body, lampiran, dan laporan DSN/bounce) | `packages/core/src/channels/email-message.ts`, `packages/core/src/mail/dsn.ts`, `packages/core/src/mail-client/body.ts`, `packages/core/src/mail-client/headers.ts` |
| `nodemailer` | `10.5.0` | Pengiriman email via SMTP & penyusunan pesan MIME untuk draf/kirim email | `packages/core/src/mail/smtp.ts`, `packages/core/src/mail/api-smtp.ts`, `packages/core/src/mail-client/compose-mime.ts` |
| `pg` | `8.23.1` (`catalog:`) | Driver PostgreSQL & `Pool` di balik Drizzle ORM serta utilitas CLI | `packages/db/src/client.ts`, `apps/api/src/cli/db-roles.ts` |
| `pino` | `10.4.0` (`catalog:`) | Logger JSON terstruktur dengan jalur redaksi otomatis rahasia/token | `packages/core/src/logger.ts` |
| `qrcode-generator` | `2.0.4` | Membuat matriks QR untuk payload QRIS (PNG di server) | `packages/core/src/mail/qris.ts` |
| `sanitize-html` | `2.18.2` | Sanitasi HTML konten email masuk/keluar & template email agar bebas XSS | `packages/core/src/channels/email-message.ts`, `packages/core/src/mail/compose-html.ts`, `packages/core/src/mail/html-guard.ts`, `packages/core/src/mail/outbound-html.ts`, `apps/api/src/modules/email-message-templates/email-message-templates.service.ts` |
| `sharp` | `0.35.5` | Olah ulang logo white-label & pembuatan ikon PWA/favicon dengan batas piksel ketat | `apps/api/src/modules/branding/icons.ts` |
| `uuid` | `14.0.3` (`catalog:`) | Pembuat UUIDv7 berurutan waktu untuk primary key tabel | `packages/db/src/ids.ts` |
| `zod` | `4.6.7` (`catalog:`) | Skema validasi request, respons, konfigurasi env, & tipe bersama | `packages/shared/src/*.ts`, `apps/api/src/config.ts`, `apps/worker/src/config.ts`, `apps/api/src/modules/*/*.routes.ts` |

#### B. Frontend (`apps/web`)

| Package | Versi | Kegunaan di proyek ini | Dipakai di file |
|---|---|---|---|
| `@balesin/shared` | `workspace:*` | Berbagi skema Zod, izin, rute API, & token desain dengan backend | `apps/web/src/main.tsx`, `apps/web/src/app/router.ts`, `apps/web/vite/design-tokens-plugin.ts` |
| `@fontsource-variable/jetbrains-mono` | `5.3.0` | Font monospace lokal (untuk kode, ID, dan header teknis) | `apps/web/src/styles/fonts.css` |
| `@fontsource-variable/plus-jakarta-sans` | `5.3.0` | Font utama UI lokal berbahasa Indonesia | `apps/web/src/styles/fonts.css` |
| `@tanstack/react-query` | `5.107.1` | Caching, sinkronisasi, mutasi, & infinite query data dari API | `apps/web/src/app/AppProviders.tsx`, `apps/web/src/app/query-client.ts`, `apps/web/src/app/guards.ts`, `apps/web/src/features/**` |
| `@tanstack/react-router` | `1.170.46` | Router klien *type-safe*, validasi *search params*, & proteksi izin rute | `apps/web/src/main.tsx`, `apps/web/src/app/router.ts`, `apps/web/src/app/guards.ts`, `apps/web/src/components/shell/AppShell.tsx` |
| `lucide-react` | `1.72.0` | Set ikon vektor konsisten di navigasi & seluruh komponen UI | `apps/web/src/components/shell/nav-items.ts`, `apps/web/src/components/ui/*`, `apps/web/src/features/**` |
| `qrcode-generator` | `2.0.4` | Merender path SVG kode QR pendaftaran 2FA TOTP langsung di browser | `apps/web/src/features/two-factor/qr-path.ts` |
| `radix-ui` | `1.8.1` | Komponen UI aksesibel (DropdownMenu, Tooltip, Dialog, Slot, dll.) | `apps/web/src/components/ui/Button.tsx`, `apps/web/src/components/ui/Tooltip.tsx`, `apps/web/src/components/shell/ThemeMenu.tsx`, `apps/web/src/components/shell/UserMenu.tsx`, `apps/web/src/features/channels/ChannelAccessCard.tsx` |
| `react` | `19.3.1` | Pustaka inti komponen & *hooks* antarmuka pengguna | `apps/web/src/main.tsx`, `apps/web/src/app/AppProviders.tsx`, `apps/web/src/features/**` |
| `react-dom` | `19.3.1` | Rendering aplikasi React ke DOM (`#root`) | `apps/web/src/main.tsx` |
| `zod` | `4.6.7` (`catalog:`) | Validasi formulir & parsing *search params* di sisi klien (non-CSP eval) | `apps/web/src/zod-config.ts`, `apps/web/src/features/*/*-search.ts` |

---

### 5.2 DevDependencies (Pengembangan, Build, Linting, & Pengujian)

| Package | Versi | Ruang lingkup (`package.json`) | Kegunaan di proyek ini | Dipakai di file / skrip |
|---|---|---|---|---|
| `@eslint/js` | `10.0.1` | Root | Aturan dasar JavaScript ESLint | `eslint.config.js` |
| `@modelcontextprotocol/client` | `2.6.0` | `apps/api` | Klien MCP resmi untuk menguji server `/api/mcp` Aplikasi Claude | `apps/api/src/modules/claude-app/claude-app.integration.test.ts` |
| `@playwright/test` | `1.65.0` | `e2e` | Kerangka tes E2E browser Chromium & skrip tangkap layar | `e2e/playwright.config.ts`, `e2e/tests/*.spec.ts`, `e2e/capture/*.ts` |
| `@testing-library/jest-dom` | `7.0.1` | `apps/web` | Matcher DOM tambahan (`toBeInTheDocument`, dll.) pada Vitest | `apps/web/src/test/setup.ts` |
| `@testing-library/react` | `16.3.3` | `apps/web` | Utilitas render & interaksi komponen React untuk unit tes | `apps/web/src/app/guards.test.tsx`, `apps/web/src/components/shell/AppShell.test.tsx`, `apps/web/src/features/**/*.test.tsx` |
| `@types/node` | `22.20.5` (`catalog:`) | Semua workspace server & `e2e` | Definisi tipe TypeScript API bawaan Node.js | `tsconfig.json` & berkas `node:*` di `apps/api`, `apps/worker`, `packages/core`, `packages/db`, `e2e` |
| `@types/pg` | `8.23.1` | `packages/db`, `e2e` | Definisi tipe TypeScript untuk driver `pg` | `packages/db/src/client.ts`, `packages/db/src/testing/index.ts` |
| `@types/react` | `19.3.0` | `apps/web` | Definisi tipe TypeScript untuk React 19 | Seluruh berkas `.tsx`/`.ts` di `apps/web/src/` |
| `@types/react-dom` | `19.3.0` | `apps/web` | Definisi tipe TypeScript untuk `react-dom` | `apps/web/src/main.tsx` |
| `@types/sanitize-html` | `2.16.2` | `packages/core` | Definisi tipe TypeScript untuk `sanitize-html` | `packages/core/src/mail/html-guard.ts`, `packages/core/src/mail/compose-html.ts` |
| `@types/ws` | `8.18.2` | `apps/api` | Tipe objek `WebSocket` untuk hub & tes WebSocket | `apps/api/src/modules/realtime/inbox-stream.ts`, `apps/api/src/modules/mail/mail-stream.integration.test.ts` |
| `@vitejs/plugin-react` | `6.3.0` | `apps/web` | Integrasi JSX & Fast Refresh React di Vite | `apps/web/vite.config.ts` |
| `drizzle-kit` | `0.31.11` | `packages/db` | Generator migrasi SQL & pemeriksa *schema drift* di tes | `packages/db/drizzle.config.ts`, `packages/db/src/schema-drift.test.ts`, skrip `db:generate` |
| `eslint` | `10.14.0` | Root | Linter kode statis & penegak aturan arsitektur/keamanan | `eslint.config.js`, skrip `lint` di `package.json` |
| `eslint-config-prettier` | `10.1.8` | Root | Mematikan aturan format ESLint agar tidak bentrok dengan Prettier | `eslint.config.js` |
| `eslint-plugin-react-hooks` | `7.1.1` | Root | Validasi aturan React Hooks pada komponen frontend | `eslint.config.js` |
| `eslint-plugin-react-refresh` | `0.5.7` | Root | Memastikan modul React aman untuk HMR Fast Refresh | `eslint.config.js` |
| `globals` | `17.14.0` | Root | Daftar variabel global `node`/`browser` untuk konfigurasi ESLint | `eslint.config.js` |
| `ioredis` & `pg` *(di `e2e`)* | `6.0.0` / `8.23.1` (`catalog:`) | `e2e` | Reset database `balesin_e2e` & Redis db 14 sebelum tes E2E | `e2e/stack/start-backend.mjs` |
| `jsdom` | `31.0.0` | `apps/web` | Simulasi DOM browser untuk unit tes komponen Vitest | `apps/web/vite.config.ts` |
| `pino-pretty` | `13.2.0` (`catalog:`) | `apps/api`, `apps/worker`, `packages/core` | Pemformat log Pino agar mudah dibaca saat `NODE_ENV=development` | `packages/core/src/logger.ts` |
| `prettier` | `3.9.10` | Root | Pemformat kode konsisten & hook otomatis pasca-edit | `package.json` (`format`, `format:check`), `.claude/hooks/after-edit.mjs` |
| `tsup` | `9.0.0` (`catalog:`) | `apps/api`, `apps/worker` | *Bundler* produksi berbasis esbuild untuk API, worker, & CLI | `apps/api/tsup.config.ts`, `apps/worker/tsup.config.ts` |
| `tsx` | `4.23.15` (`catalog:`) | `apps/api`, `apps/worker`, `packages/db` | Eksekutor TypeScript langsung saat `dev`, migrasi, & stack E2E | `apps/api/package.json`, `apps/worker/package.json`, `packages/db/package.json`, `e2e/stack/start-backend.mjs` |
| `typescript` | `6.0.3` (`catalog:`) | Root & semua workspace | Pemeriksa tipe statis (`tsc --noEmit`) di seluruh paket | `tsconfig.base.json`, skrip `typecheck` di semua `package.json` |
| `typescript-eslint` | `8.72.2` | Root | Parser & aturan lint berbasis tipe (`recommendedTypeChecked`) | `eslint.config.js` |
| `vite` | `8.3.8` | `apps/web` | Build tool frontend & runner konfigurasi plugin internal | `apps/web/package.json`, `apps/web/vite/design-tokens-plugin.ts`, `apps/web/vite/service-worker-plugin.ts` |
| `vitest` | `5.1.0` (`catalog:`) | Semua workspace (`apps/*`, `packages/*`) | Kerangka tes unit & integrasi di seluruh monorepo | `apps/api/vitest*.config.ts`, `apps/worker/vitest.config.ts`, `packages/db/vitest.config.ts`, `apps/web/vite.config.ts`, berkas `*.test.ts(x)` |
