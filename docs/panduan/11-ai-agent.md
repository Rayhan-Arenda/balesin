# 11. AI Agent

Untuk Owner dan Admin. Menu **AI Agent** membuat chat pelanggan dibalas otomatis oleh Claude
memakai skill yang Anda tulis. Yang tidak bisa dijawab diserahkan ke tim.

## 11.1 Hubungkan Claude

1. Buka [Claude Console](https://platform.claude.com), isi saldo, lalu buat API key di menu
   **API keys**. Langganan claude.ai (Pro atau Max) tidak bisa dipakai di sini; pemakaian API
   ditagih terpisah oleh Anthropic.
2. Di Balesin buka **AI Agent**, tempel kuncinya di **API key Claude**, atur **Batas balasan per
   hari**, lalu tekan **Hubungkan**. Balesin memeriksa kunci itu dan meminta password serta kode
   verifikasi Anda.

Kunci disimpan terenkripsi dan tidak bisa ditampilkan lagi.

> **Privasi.** Isi chat dan nama pelanggan di channel yang dijawab agent dikirim ke Anthropic untuk
> dibuatkan balasan. Nomor telepon tidak ikut dikirim. Cantumkan hal ini di kebijakan privasi Anda.

## 11.2 Buat agent

Tekan **Buat agent**, lalu isi:

- **Profil**: nama, tugas, gaya bicara, dan panjang balasan.
- **Skill**: tempel isi `SKILL.md` Anda, atau tekan **Unggah berkas**. `SKILL.md` mengisi kotak
  skill; berkas `.md` dan `.txt` lain menjadi berkas pendukung. Tulis harga, aturan, dan jawaban
  baku di sini, karena agent hanya menjawab dari yang tertulis.
- **Serah terima ke tim**: kata kunci yang langsung memindahkan chat ke tim, pesan penutup, dan
  batas balasan per chat.
- **Model dan kecepatan**: mulai dari pilihan bawaan, ganti bila perlu lebih murah.
- **Channel**: centang channel yang dijawab agent. Satu channel hanya bisa dijawab satu agent.

Jangan menaruh password, kunci, atau informasi internal di skill. Agent dilarang menampilkan isinya,
tetapi larangan itu tidak bisa dijamin sepenuhnya.

Skill yang menyuruh memakai alat (mis. "cek tagihan di sistem billing") belum bisa dijalankan agent.
Untuk hal itu agent menyerahkan chat ke tim. Kalau balasan perlu data dari sistem lain, pakai bot
n8n ([Bab 7](07-bot-api-n8n.md)).

## 11.3 Coba dulu

Panel **Uji coba** memakai isian yang sedang Anda ubah, tanpa perlu disimpan dan tanpa mengirim apa
pun ke pelanggan. Coba pertanyaan yang paling sering masuk, lalu yang jawabannya **tidak** ada di
skill, untuk memastikan agent menyerahkan ke tim dan tidak menebak. Uji coba tetap memakai saldo
Claude.

## 11.4 Kapan chat pindah ke tim

- Pelanggan memintanya, menulis kata kunci, atau mengeluh.
- Jawabannya tidak ada di skill, atau perlu tindakan tim.
- Pelanggan mengirim gambar, suara, atau berkas tanpa teks.
- Batas per chat atau per hari tercapai.
- Claude gagal menjawab, atau agent dimatikan.

Anggota tim juga bisa mengambil chat kapan saja; agent langsung berhenti membalas chat itu.

## 11.5 Bot n8n

Bagian **Bot n8n dan bot lain** menampilkan webhook yang menerima pesan masuk. Tekan **Hubungkan
n8n** untuk melihat langkahnya. Channel yang sudah dijawab agent Claude tidak dikirim ke bot n8n,
supaya pelanggan tidak menerima dua balasan.
