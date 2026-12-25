# 11. AI Agent

Untuk Owner dan Admin. Menu **AI Agent** membuat chat pelanggan dijawab Claude memakai skill Anda.
Yang tidak bisa dijawab diserahkan ke tim.

| | Aplikasi Claude | Balas langsung dari server |
|---|---|---|
| Yang dipakai | Langganan Pro, Max, Ultra, atau Team | API key Claude Console, ditagih per pemakaian |
| Skill | Yang sudah ada di akun Claude Anda | Ditempel atau diunggah di Balesin |
| Cara kerja | Claude membuka chat di Balesin | Balesin meminta jawaban ke Claude |
| Kecepatan | Lebih lambat, Claude membuka sesi dulu setiap dipanggil | Hitungan detik |

Keduanya bisa dipakai bersamaan di channel yang berbeda.

## 11.1 Aplikasi Claude

Buka **AI Agent → Aplikasi Claude → Hubungkan**, lalu ikuti tiga langkah di layar.

**1. Izin dan channel.** Pilih yang boleh dilakukan Claude: *Balas pelanggan*, *Siapkan saran* (saran
muncul di tab Catatan, tim yang mengirim), atau *Baca saja*. Centang channel yang boleh dibuka.
Nomor telepon disembunyikan kecuali Anda mengizinkannya.

**2. Pasang di Claude.** Salin alamat dan kunci ke claude.ai (**Customize → Connectors → Add → Add
custom connector**). Kunci hanya tampil sekali. Status berubah menjadi *Terhubung* begitu Claude
membuka Balesin. Kalau kunci diganti, hapus konektor lama di Claude lalu tambahkan lagi, karena Claude
tidak bisa mengubah kunci konektor yang sudah ada.

claude.ai hanya bisa menjangkau alamat HTTPS di internet. Untuk Balesin yang masih berjalan di
komputer sendiri, pakai tab **Claude Code**.

**3. Balasan otomatis (opsional).** Tanpa langkah ini Claude mengecek chat saat Anda memintanya. Supaya
berjalan sendiri, buat tugas di claude.ai dengan instruksi yang disediakan, pilih pemicu **API**, lalu
tempel **Fire URL** dan tokennya. Mulai saat itu Claude dipanggil setiap ada chat menunggu.

Balesin tidak membatasi jumlah balasan. Yang membatasi adalah Claude: 30 panggilan per jam untuk satu
tugas dan kuota langganan Anda. Satu panggilan menjawab semua chat yang menunggu. Chat yang tidak
terjawab sampai batas waktu bot (15 menit, bisa diubah di pengaturan channel) masuk antrian tim.

> **Privasi.** Balesin tidak mengirim semua chat ke Claude. Claude membaca chat yang ia buka, dan isinya
> diproses Anthropic lewat akun Claude Anda. Cantumkan hal ini di kebijakan privasi Anda.

## 11.2 Balas langsung dari server

1. Buka [Claude Console](https://platform.claude.com), isi saldo, lalu buat API key di menu
   **API keys**.
2. Di Balesin buka **AI Agent**, tekan **Pakai API key**, tempel kuncinya, lalu tekan **Hubungkan**.
   Balesin memeriksa kunci itu dan meminta password serta kode verifikasi Anda. **Batas balasan per
   hari** boleh dikosongkan (tanpa batas).

Kunci disimpan terenkripsi dan tidak bisa ditampilkan lagi.

> **Privasi.** Isi chat dan nama pelanggan di channel yang dijawab agent dikirim ke Anthropic untuk
> dibuatkan balasan. Nomor telepon tidak ikut dikirim. Cantumkan hal ini di kebijakan privasi Anda.

## 11.3 Buat agent

Tekan **Buat agent**, lalu isi:

- **Profil**: nama, tugas, gaya bicara, dan panjang balasan.
- **Skill**: tempel isi `SKILL.md` Anda, atau tekan **Unggah berkas**. `SKILL.md` mengisi kotak
  skill; berkas `.md` dan `.txt` lain menjadi berkas pendukung. Tulis harga, aturan, dan jawaban
  baku di sini, karena agent hanya menjawab dari yang tertulis.
- **Serah terima ke tim**: kata kunci yang langsung memindahkan chat ke tim, pesan penutup, dan
  batas balasan per chat (opsional).
- **Model dan kecepatan**: mulai dari pilihan bawaan, ganti bila perlu lebih murah.
- **Channel**: centang channel yang dijawab agent. Satu channel hanya bisa dijawab satu agent.

Jangan menaruh password, kunci, atau informasi internal di skill. Agent dilarang menampilkan isinya,
tetapi larangan itu tidak bisa dijamin sepenuhnya.

Skill yang menyuruh memakai alat (mis. "cek tagihan di sistem billing") belum bisa dijalankan agent.
Untuk hal itu agent menyerahkan chat ke tim. Kalau balasan perlu data dari sistem lain, pakai bot
n8n ([Bab 7](07-bot-api-n8n.md)).

## 11.4 Coba dulu

Panel **Uji coba** memakai isian yang sedang Anda ubah, tanpa perlu disimpan dan tanpa mengirim apa
pun ke pelanggan. Coba pertanyaan yang paling sering masuk, lalu yang jawabannya **tidak** ada di
skill, untuk memastikan agent menyerahkan ke tim dan tidak menebak. Uji coba tetap memakai saldo
Claude.

## 11.5 Kapan chat pindah ke tim

- Pelanggan memintanya, menulis kata kunci, atau mengeluh.
- Jawabannya tidak ada di skill, atau perlu tindakan tim.
- Pelanggan mengirim gambar, suara, atau berkas tanpa teks.
- Batas per chat atau per hari tercapai (bila diisi), atau ada 20 balasan dalam 10 menit pada satu
  chat, tanda lawan bicaranya juga bot.
- Claude gagal menjawab, atau agent dimatikan.

Anggota tim juga bisa mengambil chat kapan saja; agent langsung berhenti membalas chat itu.

## 11.6 Bot n8n

Bagian **Bot n8n dan bot lain** menampilkan webhook yang menerima pesan masuk. Tekan **Hubungkan
n8n** untuk melihat langkahnya. Channel yang sudah dijawab agent Claude tidak dikirim ke bot n8n,
supaya pelanggan tidak menerima dua balasan.
