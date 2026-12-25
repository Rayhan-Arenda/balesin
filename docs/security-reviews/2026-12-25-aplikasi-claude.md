# Review keamanan: aplikasi Claude (25 Des 2026)

Ditinjau sendiri oleh sesi utama terhadap `docs/SECURITY.md`, **bukan** oleh agent `security` yang
terpisah. Hasil: tidak ada temuan Tinggi/Kritis yang tersisa.

| Hal | Hasil |
|---|---|
| Izin | 6 rute `integrations.manage` + `api_keys.manage` di service; `/api/mcp` hanya kunci sambungan (matriks peran × rute) |
| Kunci sambungan | HMAC berlada seperti API key lain; tampil sekali; tidak di cache web, log, audit, atau GET; ganti/putus langsung berlaku |
| Token tugas | Terenkripsi dengan konteks organisasi; UI hanya 4 karakter akhir; alamat baru wajib token baru |
| SSRF | Hanya ID `trig_…` yang disimpan; host selalu `api.anthropic.com`, tanpa redirect |
| Batas channel | Semua alat menyaring `claude_app_enabled` + organisasi; channel lain dijawab "tidak ditemukan" |
| Prompt injection | Isi chat ditandai data; tidak ada alat kirim massal, mulai percakapan, ubah kontak, atau hapus; balasan hanya ke chat yang sama |
| Data pribadi | Nomor disembunyikan bawaan; panggilan otomatis hanya membawa jumlah chat |
| Balasan ganda | Idempotensi per pesan pelanggan, diuji dengan dua sesi bersamaan |
| Aksi sensitif | Buat, ubah, ganti kunci, putus, dan atur otomatis = konfirmasi identitas + audit |

## Diperbaiki saat review

- **Tinggi**: kunci sambungan bisa dipakai di API publik dan lapisan MobiChat, sehingga batas channel
  dan nomor tersembunyi bisa dilewati. Sekarang ditolak 403 di luar `/api/mcp` (ada tes). Aturan sebaliknya
  (key lain ditolak di `/api/mcp`) diperiksa di tempat yang sama, `api-key-auth.ts`, sehingga daftar
  pengecualian penjaga pola 403 tidak bertambah.
- **Sedang**: tidak ada pengaman bot lawan bot di `send_reply`. Sekarang 20 balasan per 10 menit (ada tes).
- **Rendah**: jawaban alat bisa melewati batas Claude bila chat berisi email panjang. Sekarang ±100.000
  karakter (ada tes).
- **Sedang** (agent tahap 1, biaya): chat yang diserahkan ke tim lalu dikembalikan ke bot membuat Claude
  dipanggil tiap beberapa detik dan jawabannya selalu dibuang. Sekarang dijawab sekali; yang sudah pernah
  dibalas langsung ke tim tanpa memanggil Claude (ada tes).

## Risiko yang diterima

- Isi chat yang dibuka Claude diproses Anthropic; tidak bisa dihindari. Layar dan panduan menyebutkannya.
- Di Claude Code, kunci tersimpan di komputer pengguna. Kerusakannya terbatas: hanya channel terpilih dan
  alat sesuai izin.
- Agen yang mengambil chat tepat di detik yang sama bisa didahului satu balasan Claude (Rendah).
