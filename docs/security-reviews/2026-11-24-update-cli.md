# Review keamanan: `balesin update` tanpa sukses palsu + migrasi kebijakan tanda tangan (kandidat 1.1.1)

- Commit: `6b1eba0` (`fix(deploy): balesin update tidak lagi lapor sukses tanpa menjalankan versi target — kandidat 1.1.1`)
- Lingkup: `deploy/balesin` (`release_url`, `download`, `fetch_release`, `ensure_signature_policy`,
  `compose_targets_version`, `running_version`, `cmd_status`, `cmd_update`), `deploy/install.sh`
  (`write_env`), tes `apps/api/src/cli/update-versi-berjalan-deploy.test.ts`, penjaga
  `security-review-audit-akhir-deploy.test.ts`, dokumen BUTUH-TOBING #23 / DEPLOY §6 / panduan bab 8
- Acuan: `docs/SECURITY.md` (rahasia, rantai pasok rilis), review audit akhir A3/A4, DECISIONS 2026-11-24
- Peninjau: subagent `security`
- Model ancaman: (1) kanal rilis disusupi (aset GitHub Release/registry diganti) — tanda tangan cosign
  + checksum + digest adalah satu-satunya pertahanan; (2) jaringan tidak andal/MITM (TLS); (3) akun
  CS curian di aplikasi — tidak punya jalur ke `.env` (compose hanya me-mount `./Caddyfile:ro`, `.env`
  tidak pernah masuk kontainer), jadi tidak bisa memalsukan penanda/kebijakan; (4) kesalahan operasi
  admin root yang membuat kontrol mati diam-diam.

## Putusan: **AMAN**

Tidak ada temuan Kritis/Tinggi. Ada **1 Sedang (S1)** — disarankan kuat diperbaiki SEBELUM tag
`v1.1.1` karena murah dan langsung menyentuh tujuan commit ini — dan 5 Rendah (R1–R5).
Tes `it.fails` untuk S1 ditambahkan (lulus sebagai "expected fail"; ubah ke `it` setelah perbaikan).

Pemeriksaan yang dijalankan:
- `bash -n deploy/balesin` dan `bash -n deploy/install.sh`: bersih (shellcheck tidak terpasang di mesin ini).
- `pnpm --filter @balesin/api test:deploy`: 3 berkas, **80 lulus + 1 expected fail (S1)**; 12 tes
  perilaku bash+stub benar-benar berjalan (Git Bash), tidak di-skip.
- Uji lokal tambahan (salinan skrip di scratchpad, tanpa jaringan/Docker): S1 direproduksi, dan
  perbaikan yang diusulkan diverifikasi (`REQ=1 MIG=1`).
- `pnpm audit` tidak dijalankan: commit tidak mengubah dependensi.

---

## A. Yang diperiksa dan lolos

1. **Tidak ada jalur baru melewati tanda tangan/checksum.**
   - Cabang cadangan "compose lama" kini hanya bila `BALESIN_NO_PULL=1` (variabel proses, bukan
     `.env`) **dan** tanda tangan tidak wajib **dan** compose sekarang mengikuti `${BALESIN_VERSION}`
     (`deploy/balesin:822-829`). Selain itu `die` sebelum backup/pull (`:830-841`). Di jalur itu tidak
     ada berkas rilis yang dipasang (`balesin`/`Caddyfile` dihapus dari stage, langkah 6 hanya
     menyimpan versi) dan image wajib sudah ada lokal (`images_present`). Hanya root yang bisa memicunya.
   - `ensure_signature_policy` dipanggil sebelum `fetch_release` (`:813`), jadi pada instalasi
     v1.0.0 di kanal resmi nilai 0 dinaikkan dulu → jalur pengembang otomatis tertutup.
   - `fetch_release` tetap `die` pada tanda tangan tidak valid / checksum salah walau dipanggil di
     dalam `if` (`die` = `exit`, bukan `return`). Unduhan tanda tangan yang gagal 3× → berkas
     dibuang → `require=1` menolak ("Rilis tanpa tanda tangan … ditolak"): fail-closed.
   - `curl --proto '=https'` juga membatasi redirect; `--tlsv1.2`; tidak ada `-k`.
   - Pengaman akhir `compose_targets_version` (`:843-844`) memaksa compose yang dipakai merujuk tag
     target; parsing gagal (`found<3`, tanda kutip, digest tanpa tag) = fail-closed.
   - Verifikasi pasca-start (`:878-881`) membandingkan tag image kontainer + label OCI api/worker;
     `rilis.yml:89,216` menulis label = versi tanpa `v`, cocok dengan tag. Digest dijamin compose rilis
     yang ditandatangani.
2. **Penanda migrasi tidak bisa dipalsukan dari aplikasi.** `BALESIN_SIGNATURE_POLICY_MIGRATED` hanya
   di `/opt/balesin/.env` (root, 600). Tidak ada kontainer yang me-mount `.env`/folder instalasi
   (`deploy/docker-compose.yml:232` hanya Caddyfile `:ro`); pengaturan UI disimpan di DB. Variabel
   lingkungan `BALESIN_REQUIRE_SIGNATURE`/`…_OVERRIDE` hanya dari root (sudo `env_reset`).
3. **Injeksi shell/quoting.** Semua nilai `.env`, label kontainer, dan isi compose dipakai dalam
   `[[ ]]`/argumen berkutip; tidak ada `eval`/`source .env`. Versi yang ditulis ke `.env` (koreksi awal
   `:793-797` dan simpan `:884`) lolos regex `version_pattern` lebih dulu, jadi `awk -v` di `env_set`
   tidak menerima escape/baris baru. Substitusi `${base//\{VERSI\}/$1}` aman dari `&`
   (`patsub_replacement` bash 5.2) karena versi tervalidasi.
4. **`.env` dan izin berkas.** `env_set` tetap tulis-sementara (mktemp di `BALESIN_HOME`) → `chmod 600`
   → `mv`; `umask 077` global; log gagal di `logs/` 700/600. Tidak ada rahasia baru yang dicetak/
   di-log (pesan hanya memuat versi, path, URL rilis).
5. **Kunci dipindah lebih awal** (`acquire_lock` sebelum membaca/mengoreksi `BALESIN_VERSION`,
   `:788`) — tidak ada balapan dua `update` yang saling menimpa catatan versi.
6. **install.sh** menulis `.env` (`write_env`) sebelum `release_files`/`install_cosign`, jadi nilai 1
   hasil migrasi langsung berlaku untuk unduhan rilis di eksekusi installer yang sama.
7. **Migrasi 0→1 tidak mengunci admin.** Yang terkunci paling jauh adalah `update` (bukan aplikasi
   atau login); pesan peringatan (`:520`) menjelaskan asal nilai 0 dan cara mengembalikannya, dan
   penanda mencegah pengulangan. Admin root selalu bisa memperbaiki `.env`.
8. **Penjaga tes lama** (`security-review-audit-akhir-deploy.test.ts`) disesuaikan, bukan dilemahkan:
   bawaan `DEFAULT_REQUIRE_SIGNATURE=1`, larangan `:-0`, urutan `ensure_signature_policy` sebelum
   `fetch_release`, dan `die` saat unduhan gagal tetap diperiksa.

---

## B. Temuan

### S1 — Sedang: `BALESIN_RELEASE_BASE_OVERRIDE` menghabiskan migrasi sekali → 0 bawaan v1.0.0 terkunci selamanya

**Bukti.** `deploy/balesin:517-523`: perbandingan kanal memakai `release_source` (yang mendahulukan
variabel proses `BALESIN_RELEASE_BASE_OVERRIDE`, `:421-425`), tetapi penanda ditulis tanpa syarat:

```bash
if [[ "$(env_get BALESIN_REQUIRE_SIGNATURE)" != "1" && "$(release_source)" == "$OFFICIAL_RELEASE_BASE" ]]; then
  env_set BALESIN_REQUIRE_SIGNATURE 1 ...
fi
env_set BALESIN_SIGNATURE_POLICY_MIGRATED 1
```

Direproduksi: `.env` = kanal resmi + `BALESIN_REQUIRE_SIGNATURE=0` (installer v1.0.0), dijalankan
`BALESIN_RELEASE_BASE_OVERRIDE=/root/rilis-v1.1.1 balesin update …` → `.env` tetap `=0`, penanda
`=1` tertulis. Sejak itu semua update dari GitHub resmi menerima rilis **tanpa** tanda tangan
(hanya checksum dari host yang sama) — tanpa peringatan apa pun.

**Mengapa relevan.** Override folder lokal adalah jalur pemulihan yang didokumentasikan justru untuk
gejala insiden ini (unduhan GitHub timeout; BUTUH-TOBING #23 langkah 4). Pelanggan white-label lain
yang terpasang dari v1.0.0 dan mengikuti cara yang sama setelah memakai CLI 1.1.1 akan diam-diam
kehilangan kontrol yang dimaksud commit ini. Dampak nyata butuh kanal rilis disusupi (karena itu
Sedang, bukan Tinggi), tetapi tanda tangan memang dipasang tepat untuk skenario itu.

**Perbaikan (diverifikasi lokal):** keputusan migrasi berdasarkan kanal yang TERCATAT di `.env`,
bukan override sekali jalan.

```diff
--- a/deploy/balesin
+++ b/deploy/balesin
@@ ensure_signature_policy() {
   if [[ -z "${BALESIN_REQUIRE_SIGNATURE:-}" && "$(env_get BALESIN_SIGNATURE_POLICY_MIGRATED)" != "1" ]]; then
-    if [[ "$(env_get BALESIN_REQUIRE_SIGNATURE)" != "1" && "$(release_source)" == "$OFFICIAL_RELEASE_BASE" ]]; then
+    # Kanal yang TERCATAT di .env, bukan BALESIN_RELEASE_BASE_OVERRIDE sekali jalan (folder unduhan
+    # manual) — override tidak boleh menghabiskan migrasi sekali (review 2026-11-24-update-cli S1).
+    if [[ "$(env_get BALESIN_REQUIRE_SIGNATURE)" != "1" && "$(env_get BALESIN_RELEASE_BASE)" == "$OFFICIAL_RELEASE_BASE" ]]; then
```

Lalu ubah `it.fails('S1: …')` di `apps/api/src/cli/update-versi-berjalan-deploy.test.ts` menjadi
`it(...)`. Catatan: dengan perbaikan ini, override folder pada instalasi v1.0.0 akan mewajibkan
`SHA256SUMS.sigstore.json` di folder itu + cosign — sesuai langkah 2 BUTUH-TOBING #23 yang sudah
mengunduh berkas tanda tangan.

### R1 — Rendah: pemasangan cosign setelah migrasi tanpa coba-ulang, pesan gagal tanpa jalan keluar

**Bukti.** `deploy/balesin:534-543`: satu kali `curl --max-time 120` tanpa `--connect-timeout` /
percobaan ulang — padahal kondisi insiden adalah unduhan GitHub yang timeout. Setelah migrasi 0→1 di
server tanpa cosign, `update` berhenti dengan "cosign … gagal dipasang … Update dibatalkan" tanpa
menyebut cara memasang manual. Bukan penguncian akun/aplikasi (versi berjalan tetap), tetapi admin
bisa terdorong mengembalikan `BALESIN_REQUIRE_SIGNATURE=0` sebagai jalan pintas.

**Perbaikan.**

```diff
-  if curl -fsSL --proto '=https' --tlsv1.2 --max-time 120     "https://github.com/sigstore/cosign/releases/download/$COSIGN_VERSION/cosign-linux-$arch" -o "$tmp" &&
+  if RELEASE_FETCH_TIMEOUT=180 download "https://github.com/sigstore/cosign/releases/download/$COSIGN_VERSION/cosign-linux-$arch" "$tmp" &&
     [[ "$(sha256sum "$tmp" | awk '{print $1}')" == "$expected" ]]; then
 ...
-  die "cosign $COSIGN_VERSION gagal dipasang (unduhan/checksum), padahal tanda tangan rilis wajib. Update dibatalkan; versi sekarang tetap berjalan."
+  die "cosign $COSIGN_VERSION gagal dipasang (unduhan/checksum), padahal tanda tangan rilis wajib. Update dibatalkan; versi sekarang tetap berjalan.
+  Pasang manual: unduh cosign-linux-$arch versi $COSIGN_VERSION dari github.com/sigstore/cosign/releases, cocokkan SHA-256 $expected, lalu: sudo install -m 755 <berkas> /usr/local/bin/cosign — dan ulangi update."
```

(`RELEASE_FETCH_TIMEOUT` perlu dibuat non-`readonly` atau `download` diberi argumen batas waktu ketiga.)

### R2 — Rendah: nilai kebijakan diurai fail-open (bukan tepat "1" = tidak wajib)

**Bukti.** `deploy/balesin:483,485,490,525,823` dan `install.sh:540,565,577`: hanya string persis `1`
yang berarti wajib. `true`, `yes`, `1 ` atau `1\r` (`.env` disunting di Windows) → tidak wajib, tanpa
peringatan. Sejak penanda ada, migrasi tidak lagi menolong. (Pra-ada, bukan dari commit ini; CRLF
tidak bisa dibuktikan di Git Bash karena MSYS membuang `\r` pada substitusi perintah — di Linux tidak.)

**Perbaikan.** Satu fungsi `signature_required` yang fail-closed: `0` = tidak wajib, nilai lain = wajib;
dan `env_get` membuang `\r` akhir (`value="${value%$'\r'}"`).

### R3 — Rendah (pra-ada, bersebelahan): langkah 6 menyimpan versi sebelum berkas dipasang; kegagalan `install` tidak menghentikan skrip

**Bukti.** `deploy/balesin:884-891`: `env_set BALESIN_VERSION` lebih dulu, lalu
`install … && mv …`. Di bawah `set -e`, kegagalan perintah non-terakhir dalam daftar `&&` tidak
memicu errexit → bila `install` gagal (disk penuh/IO), CLI tetap mencetak "sekarang versi X
(terverifikasi …)" padahal `docker-compose.yml` di disk masih mengunci digest LAMA. `balesin restart`
berikutnya menjalankan image lama di atas skema yang sudah dimigrasi — bentuk lain "sukses palsu"
(koreksi awal `update` berikutnya ikut menutupinya karena hanya melihat kontainer).

**Perbaikan.** Pasang berkas dulu dengan `|| die`, `env_set` terakhir:

```diff
-      env_set BALESIN_VERSION "$target"
       if [[ -f "$stage/balesin" ]]; then
         cp "$COMPOSE_FILE" "$COMPOSE_FILE.sebelumnya"
-        install -m 600 "$stage/docker-compose.yml" "$COMPOSE_FILE.new" && mv -f "$COMPOSE_FILE.new" "$COMPOSE_FILE"
-        install -m 600 "$stage/Caddyfile" "$BALESIN_HOME/Caddyfile.new" && mv -f "$BALESIN_HOME/Caddyfile.new" "$BALESIN_HOME/Caddyfile"
-        install -m 755 "$stage/balesin" "$BALESIN_HOME/balesin.new" && mv -f "$BALESIN_HOME/balesin.new" "$BALESIN_HOME/balesin"
+        { install -m 600 "$stage/docker-compose.yml" "$COMPOSE_FILE.new" && mv -f "$COMPOSE_FILE.new" "$COMPOSE_FILE" &&
+          install -m 600 "$stage/Caddyfile" "$BALESIN_HOME/Caddyfile.new" && mv -f "$BALESIN_HOME/Caddyfile.new" "$BALESIN_HOME/Caddyfile" &&
+          install -m 755 "$stage/balesin" "$BALESIN_HOME/balesin.new" && mv -f "$BALESIN_HOME/balesin.new" "$BALESIN_HOME/balesin"; } ||
+          die "Versi $target berjalan, tetapi berkas compose/CLI tidak bisa disimpan di $BALESIN_HOME (disk?). Jangan restart; ulangi: sudo balesin update $target"
       fi
+      env_set BALESIN_VERSION "$target"
```

### R4 — Rendah: verifikasi versi pasca-start tanpa coba-ulang → rollback + restore DB karena gangguan sesaat

**Bukti.** `deploy/balesin:878-881` + `running_version` `:600,611`: satu kali `docker inspect` yang
gagal sesaat (daemon sibuk) menghasilkan "image … tanpa tag versi" → rollback, dan bila migrasi sudah
jalan database dipulihkan dari backup (pesan masuk selama jendela update hilang). Bukan celah
keamanan, tetapi risiko integritas data dari pengaman baru.

**Perbaikan.** Ulang `running_version` hingga 3× (jeda 2 s) sebelum menyatakan tidak cocok; tetap
rollback bila hasil stabil tidak sama dengan target.

### R5 — Rendah: pesan gagal unduh mencetak URL kanal utuh

**Bukti.** `deploy/balesin:838-840` mencetak `$src` dari `.env` dan menyarankan
`curl -fsSIL $src/VERSION` tanpa kutip. Bila admin memakai mirror privat ber-userinfo
(`https://user:token@…`), token tampil di terminal / tempelan tiket dukungan.

**Perbaikan.** Samarkan userinfo sebelum mencetak: `shown="$(sed -E 's#(://)[^/@]+@#\1***@#' <<<"$src")"`
dan kutip URL di saran perintah (`curl -fsSIL '$shown/VERSION'`).

### Info

- **I1 (pra-ada):** `fetch_release` hanya memeriksa baris `SHA256SUMS` yang ADA untuk tiga berkas
  (`:471`). Dengan tanda tangan wajib `SHA256SUMS` sudah terlindungi, jadi tidak bisa dieksploitasi;
  pengerasan murah: pastikan tepat 3 baris cocok sebelum `sha256sum -c`.
- **I2 (bootstrap):** perbaikan ini baru berlaku setelah CLI 1.1.1 terpasang; CLI v1.0.0/1.1.0 yang
  menjalankan update ke 1.1.1 masih punya cabang compose lama bila `.env` = 0. Dokumen sudah meminta
  admin menyetel `BALESIN_REQUIRE_SIGNATURE=1` manual lebih dulu (DEPLOY §11, panduan bab 8,
  BUTUH-TOBING #23) — dengan nilai 1, CLI lama pun menolak unduhan gagal dan rilis tanpa tanda tangan.
  Sarankan catatan rilis v1.1.1 di GitHub menaruh langkah ini PALING ATAS.
- **I3:** BUTUH-TOBING #23 langkah 3 hanya menyetel 1 "bila `cosign version` jalan"; tanpa cosign,
  rilis 1.1.0 yang diunduh manual hanya terlindungi TLS + checksum. Sarankan memasang cosign v3.1.4
  (checksum dipin di CLI) sebelum langkah 4.
