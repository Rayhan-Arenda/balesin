# Kontrak API: AI Agent (Claude + bot n8n)

Menu **AI Agent** (`/ai-agent`). Semua rute di sini butuh izin `integrations.manage` (Owner, Admin).
Skema: `packages/shared/src/ai-agents.ts`, `packages/shared/src/claude-app.ts`.

## Tiga cara menjawab

| Jenis | Siapa yang membuat balasan | Cara kerja |
|---|---|---|
| **Aplikasi Claude** | Claude milik pengguna (langganan Pro/Max/Ultra/Team) | Claude **membuka** chat di Balesin lewat konektor `/api/mcp` dan memakai skill di akun Claude-nya |
| **Agent di server** (API key) | Balesin memanggil Claude langsung | Skill ditulis/diunggah di menu ini, dijalankan worker |
| **Bot n8n / bot lain** | Workflow di luar Balesin | Webhook `message.received` + API key yang sudah ada (`API-N8N.md`); tidak ada entitas baru |

Satu channel dijawab paling banyak satu: agent di server (`channels.ai_agent_id`) **atau** aplikasi
Claude (`channels.claude_app_enabled`), dijaga check `channels_single_claude`. Selama salah satunya aktif,
endpoint webhook ber-`botOnly` atau berformat MobiChat **tidak** menerima `message.received` /
`conversation.bot_resumed` dari channel tersebut, supaya pelanggan tidak mendapat dua balasan.
Endpoint lain (pencatatan) tetap menerimanya.

## Rute

| Metode & jalur | Isi |
|---|---|
| `GET /ai/settings` | Status koneksi, 4 karakter akhir API key, batas & pemakaian 24 jam, hasil tes terakhir |
| `PUT /ai/settings` | `apiKey?`, `dailyReplyLimit` (`null` = tanpa batas), `confirmation`. Kunci diperiksa ke Claude sebelum disimpan; ditolak → 400 di `apiKey` dan kunci lama tetap |
| `DELETE /ai/settings` | `confirmation`. Kunci dihapus; chat yang dipegang agent masuk antrian tim |
| `POST /ai/settings/test` | Periksa kunci tersimpan (tanpa biaya: `GET /v1/models/:id`) |
| `GET /ai/agents` | Agent + angka 7 hari, bot eksternal, semua channel beserta agent-nya |
| `POST /ai/agents` | Buat agent (maks. 20 per organisasi) |
| `GET / PUT / DELETE /ai/agents/:agentId` | Baca, ubah, hapus (hapus lunak, isi skill dikosongkan) |
| `POST /ai/agents/test` | Uji coba isi formulir. Tidak disimpan, tidak dikirim ke pelanggan. 20 per menit per pengguna |
| `GET /ai/claude-app` | Sambungan aplikasi Claude: alamat konektor, terjangkau internet atau tidak, izin, channel, panggilan otomatis, 8 panggilan terakhir |
| `PUT /ai/claude-app` | `mode` (`read`/`suggest`/`reply`), `channelIds`, `hidePhone`, `confirmation`. Pertama kali: jawaban memuat `secret` (sekali saja) |
| `DELETE /ai/claude-app` | `confirmation`. Kunci dicabut; chat yang menunggu Claude masuk antrian tim |
| `POST /ai/claude-app/key` | `confirmation`. Ganti kunci; yang lama langsung mati |
| `PUT /ai/claude-app/trigger` | `enabled`, `fireUrl?`, `token?`, `confirmation`. Panggilan otomatis |
| `POST /ai/claude-app/trigger/test` | Panggil tugas Claude sekali sekarang |
| `POST /api/mcp` | Konektor MCP untuk Claude (di luar `/api/v1`), `Authorization: Bearer <kunci sambungan>` |

Rute `claude-app` menuntut `integrations.manage` **dan** `api_keys.manage`.

Memasang agent ke channel menyalakan bot channel itu dengan batas waktu 15 menit bila belum diatur.
Jam kerja bot, "hanya pengirim terverifikasi" (Email), dan batas waktu bot berlaku sama seperti bot
eksternal.

## Aplikasi Claude (langganan Pro/Max/Ultra)

Anthropic melarang aplikasi lain memakai login claude.ai atau kuota langganan orang lain
(<https://code.claude.com/docs/en/legal-and-compliance>). Karena itu arahnya dibalik: Balesin tidak
memanggil Claude, tetapi **Claude yang membuka Balesin** sebagai konektor milik pengguna.

- **Kunci**: satu API key khusus per organisasi, tampil sekali. Hanya berlaku di `/api/mcp`; API
  publik dan lapisan MobiChat menolaknya (403) karena tidak mengenal batas channel dan nomor
  tersembunyi. Sebaliknya, API key biasa ditolak di `/api/mcp`.
- **Protokol**: MCP Streamable HTTP tanpa sesi, versi 2025 dan 2026-07-28. Setiap permintaan dijawab
  lalu ditutup; `GET` → 405.
- **Terjangkau**: claude.ai butuh alamat HTTPS di internet. Untuk alamat lokal, layar mengarahkan ke
  Claude Code di komputer yang sama.

### Alat konektor

| Alat | Izin | Isi |
|---|---|---|
| `list_waiting_chats` | semua | Chat yang belum dibalas, terlama dulu |
| `read_chat` | semua | Isi satu chat + `last_customer_message_id` |
| `search_chats` | semua | Cari menurut nama/nomor/status |
| `list_quick_replies` | semua | Balasan cepat tim |
| `save_suggestion` | `suggest`, `reply` | Saran balasan di tab Catatan |
| `hand_over_to_team` | `suggest`, `reply` | Serahkan ke tim + alasan di tab Catatan |
| `send_reply` | `reply` | Kirim balasan teks |

`send_reply` menolak bila: pesan terakhir pelanggan bukan yang dibaca Claude, pesan itu sudah
dibalas (kecuali `follow_up`), chat dipegang tim atau selesai, jendela 24 jam tertutup, atau sudah
20 balasan dalam 10 menit (kemungkinan bot lawan bot). Kunci idempotensi = pesan pelanggan, jadi dua
sesi Claude bersamaan tidak membalas dobel. Tidak ada alat kirim massal, mulai percakapan, ubah
kontak, atau hapus. Satu jawaban alat paling banyak ±100.000 karakter teks.

### Panggilan otomatis

Pengguna membuat tugas terjadwal di claude.ai dengan pemicu API, lalu menempel **Fire URL** dan
tokennya. Saat ada chat menunggu, worker memanggil tugas itu
(`POST https://api.anthropic.com/v1/claude_code/routines/{id}/fire`). Yang dikirim hanya kalimat
"Ada N chat pelanggan yang menunggu balasan." Hanya ID tugas yang disimpan; alamatnya disusun server.

- Menyala = channel terpilih memakai status `bot` (batas waktu bot 15 menit bila belum diatur). Yang
  tidak dijawab sampai batas waktu masuk antrian tim.
- Dipanggil setelah pelanggan tenang 4 detik; satu panggilan untuk semua chat yang menunggu. Diulang
  bila ada chat baru, atau bila masih ada yang menunggu setelah 4 menit.
- Laju: 29 per jam (batas Claude 30 per tugas). 15 pertama berjarak 15 detik, sisanya 3 menit.
- Token salah, tugas dijeda/dihapus, atau akun tidak berhak → panggilan otomatis dimatikan dan chat
  langsung diserahkan ke tim. Batas laju atau server Claude mati → dicoba lagi sesuai `Retry-After`.
- Riwayat panggilan (waktu, jumlah chat, hasil, tautan sesi) disimpan 30 hari.

## Alur balasan agent di server (worker, antrian `ai-agent`)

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

`ai_agent_runs.inbound_message_id` unik per organisasi: satu pesan pelanggan tidak dijawab dua kali. Pesan yang
pernah diserahkan ke tim lalu dikembalikan ke bot boleh dijawab (barisnya diperbarui); yang sudah
dibalas langsung ke tim tanpa memanggil Claude. "Sudah dijawab" ditentukan oleh urutan kedatangan
(`messages.number`), bukan `occurred_at`: waktu dari Meta hanya teliti sampai detik.

### Alasan serah terima

`customer_request`, `not_in_knowledge`, `needs_action`, `complaint` (keputusan Claude);
`keyword`, `max_replies`, `daily_limit`, `loop`, `unsupported_message`, `agent_unavailable` (aturan Balesin);
`refused`, `failed` (Claude menolak atau gagal).

## Prompt

- `system` = profil + aturan tetap + skill + berkas pendukung. Isinya sama selama agent tidak diubah,
  jadi cache prompt Claude terpakai.
- Pesan dan nama pelanggan hanya masuk sebagai pesan `user`, tidak pernah ke `system`.
- Riwayat paling banyak 40 pesan terakhir di percakapan itu. Waktu sekarang ditempel di akhir.
- Agent tidak punya alat. Pesan pelanggan tidak bisa membuatnya melakukan aksi di Balesin.

## Keamanan & privasi (agent di server)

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
| Balasan per chat | Opsional 1–500, bawaan **tanpa batas**; mulai lagi bila tim mengembalikan chat ke bot |
| Balasan per hari | Opsional 1–1.000.000, bawaan **tanpa batas** (24 jam bergulir, seluruh organisasi) |
| Pengaman bot lawan bot | 20 balasan dalam 10 menit pada satu chat → diserahkan ke tim (selalu aktif) |
| Kunci aplikasi Claude | 100.000 pesan per hari, 300 permintaan per menit; pengaman pengiriman organisasi tetap berlaku |

## Belum ada

Agent di server memanggil workflow n8n sebagai alat (cek tagihan/gangguan), membaca gambar, dan unggah
paket skill `.zip`.
