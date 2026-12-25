# Review desain: aplikasi Claude (25 Des 2026)

Dinilai sendiri oleh sesi utama dengan rubrik `docs/DESIGN.md`, **bukan** oleh agent `kritikus-desain`
yang terpisah. Layar: `ai-agent`, `ai-agent-kosong`, `ai-agent-claude`, `-baru`, `-pasang`, `-lokal`
di 390 px dan 1440 px, terang dan gelap. Hasil: lolos setelah perbaikan berikut.

- "Buka sesi" kehilangan spasi di riwayat panggilan.
- Kartu kosong "Belum ada agent" disembunyikan selama API key belum dipakai, supaya pengguna aplikasi
  Claude tidak mengira wajib membuat agent.
- Peringatan alamat lokal tidak lagi menunjuk "instruksi di bawah" saat instruksinya tertutup.
- Status langkah 2 dan 3 tidak lagi menyebut hal yang sama.
- Teks langkah 2 dan 3 yang belum terbuka dibedakan.
