# Kontrak API: AI Agent (Claude + bot n8n)

Menu **AI Agent** (`/ai-agent`). Semua rute di sini butuh izin `integrations.manage` (Owner, Admin).
Skema: `packages/shared/src/ai-agents.ts`.

## Dua jenis agent

| Jenis | Siapa yang membuat balasan | Cara kerja |
|---|---|---|
| **Agent Claude** | Balesin memanggil Claude langsung | Skill ditulis/diunggah di menu ini, dijalankan worker |
| **Bot n8n / bot lain** | Workflow di luar Balesin | Webhook `message.received` + API key yang sudah ada (`API-N8N.md`); tidak ada entitas baru |

Satu channel dijawab paling banyak satu agent Claude (`channels.ai_agent_id`). Selama agent itu aktif,
endpoint webhook ber-`botOnly` atau berformat MobiChat **tidak** menerima `message.received` /
`conversation.bot_resumed` dari channel tersebut, supaya pelanggan tidak mendapat dua balasan.
Endpoint lain (pencatatan) tetap menerimanya.

## Rute

| Metode & jalur | Isi |
|---|---|
| `GET /ai/settings` | Status koneksi, 4 karakter akhir API key, batas & pemakaian 24 jam, hasil tes terakhir |
| `PUT /ai/settings` | `apiKey?`, `dailyReplyLimit`, `confirmation`. Kunci diperiksa ke Claude sebelum disimpan; ditolak → 400 di `apiKey` dan kunci lama tetap |
| `DELETE /ai/settings` | `confirmation`. Kunci dihapus; chat yang dipegang agent masuk antrian tim |
| `POST /ai/settings/test` | Periksa kunci tersimpan (tanpa biaya: `GET /v1/models/:id`) |
| `GET /ai/agents` | Agent + angka 7 hari, bot eksternal, semua channel beserta agent-nya |
| `POST /ai/agents` | Buat agent (maks. 20 per organisasi) |
| `GET / PUT / DELETE /ai/agents/:agentId` | Baca, ubah, hapus (hapus lunak, isi skill dikosongkan) |
| `POST /ai/agents/test` | Uji coba isi formulir. Tidak disimpan, tidak dikirim ke pelanggan. 20 per menit per pengguna |

Memasang agent ke channel menyalakan bot channel itu dengan batas waktu 15 menit bila belum diatur.
Jam kerja bot, "hanya pengirim terverifikasi" (Email), dan batas waktu bot berlaku sama seperti bot
eksternal.

## Alur balasan (worker, antrian `ai-agent`)

1. `tick` tiap 2 detik mencari percakapan berstatus `bot` yang menunggu balasan dan sudah tenang
   4 detik (paling lama 20 detik bila pelanggan terus mengetik).
2. Aturan Balesin diperiksa dulu tanpa memanggil Claude: agent mati, kata kunci serah terima, pesan
   gambar/suara/berkas tanpa teks, batas per chat, batas harian.
3. Claude menjawab dengan keluaran terstruktur `{action: reply | handoff, message, reason}`.
4. Hasil disimpan dalam satu transaksi setelah percakapan dikunci dan diperiksa ulang. Bila agen
   manusia sudah mengambil chat atau ada pesan baru, hasilnya dibuang.
5. Balasan dikirim lewat antrian `messages` yang sama dengan pesan lain (rem darurat, jendela 24 jam,
   dan status kirim berlaku).

**Semua kegagalan berakhir sebagai serah terima ke tim**, tidak pernah diam. Galat sementara (batas
laju, server Claude) diulang sekali dulu.

`ai_agent_runs.inbound_message_id` unik per organisasi: satu pesan pelanggan tidak dijawab dua kali.

### Alasan serah terima

`customer_request`, `not_in_knowledge`, `needs_action`, `complaint` (keputusan Claude);
`keyword`, `max_replies`, `daily_limit`, `unsupported_message`, `agent_unavailable` (aturan Balesin);
`refused`, `failed` (Claude menolak atau gagal).

## Prompt

- `system` = profil + aturan tetap + skill + berkas pendukung. Isinya sama selama agent tidak diubah,
  jadi cache prompt Claude terpakai.
- Pesan dan nama pelanggan hanya masuk sebagai pesan `user`, tidak pernah ke `system`.
- Riwayat paling banyak 40 pesan terakhir di percakapan itu. Waktu sekarang ditempel di akhir.
- Agent tidak punya alat. Pesan pelanggan tidak bisa membuatnya melakukan aksi di Balesin.

## Keamanan & privasi

- API key terenkripsi (`SecretBox`, konteks `ai_settings.api_key` + organisasi), tidak pernah dikirim
  balik ke browser, tidak masuk log/audit. Simpan & putus = konfirmasi identitas.
- Alamat Claude dikunci ke `https://api.anthropic.com`; `ANTHROPIC_BASE_URL` di server diabaikan.
  Server tiruan (`BALESIN_TEST_ANTHROPIC_BASE_URL`) hanya loopback dan ditolak di produksi.
- Yang dikirim ke Anthropic: isi chat percakapan itu, nama pelanggan, skill, dan berkas pendukung.
  **Nomor telepon tidak dikirim.** Menu ini mengingatkan Owner/Admin untuk mencantumkannya di
  kebijakan privasi (UU PDP).
- `ai_agent_runs` dan audit tidak menyimpan isi pesan atau skill.

## Batas

| Hal | Nilai |
|---|---|
| Skill | 60.000 karakter |
| Berkas pendukung | 10 berkas, masing-masing 100.000 karakter |
| Skill + berkas | 200.000 karakter |
| Balasan per chat | 1–50, bawaan 20; mulai lagi bila tim mengembalikan chat ke bot |
| Balasan per hari | 1–50.000, bawaan 500 (24 jam bergulir, seluruh organisasi) |

## Belum ada

Agent Claude memanggil workflow n8n sebagai alat (cek tagihan/gangguan), membaca gambar, dan unggah
paket skill `.zip`.
