import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Server Claude TIRUAN di loopback (tes & stack E2E): `GET /v1/models/:id`, `POST /v1/messages`, dan
 * pemicu tugas `POST /v1/claude_code/routines/:id/fire`.
 * Tidak pernah memanggil Anthropic.
 */
export interface FakeClaudeRequest {
  apiKey: string;
  beta: string;
  body: {
    model: string;
    system: { text: string }[];
    messages: { role: string; content: string }[];
    [key: string]: unknown;
  };
}

/** Jawaban agent, atau galat/`stop_reason` mentah. */
export type FakeClaudeAnswer =
  | { action: 'reply' | 'handoff'; message: string; reason?: string }
  | { status: number; type?: string }
  | { stopReason: string; text?: string };

/** Satu panggilan ke tugas Claude. */
export interface FakeClaudeFire {
  routineId: string;
  token: string;
  text: string;
}

export interface FakeClaude {
  url: string;
  fires: FakeClaudeFire[];
  /** Jawaban pemicu tugas: status HTTP + `Retry-After` opsional. */
  fireAnswer: { status: number; retryAfter?: number };
  /** Dipanggil setelah tugas diterima (mis. meniru Claude yang membuka konektor). */
  onFire: ((fire: FakeClaudeFire) => void) | null;
  requests: FakeClaudeRequest[];
  /** Kunci yang diterima; kosong = semua kunci diterima. */
  validKeys: Set<string>;
  answer: (request: FakeClaudeRequest) => FakeClaudeAnswer;
  reset(): void;
  close(): Promise<void>;
}

const DEFAULT_ANSWER = (): FakeClaudeAnswer => ({
  action: 'reply',
  message: 'Halo, ada yang bisa dibantu?',
});

export async function startFakeClaude(port = 0): Promise<FakeClaude> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const send = (status: number, body: unknown) => {
        // `x-should-retry: false`: SDK tidak mengulang sendiri, supaya jumlah panggilan bisa dihitung.
        response.writeHead(status, {
          'content-type': 'application/json',
          'x-should-retry': 'false',
        });
        response.end(JSON.stringify(body));
      };
      const fail = (status: number, type = 'api_error') =>
        send(status, { type: 'error', error: { type, message: 'galat tiruan rahasia' } });
      const apiKey = (request.headers.authorization ?? '').replace(/^Bearer /, '');
      const routine = /^\/v1\/claude_code\/routines\/([^/]+)\/fire$/.exec(request.url ?? '');
      if (request.method === 'POST' && routine) {
        const { text } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text: string };
        const fire = { routineId: routine[1] ?? '', token: apiKey, text };
        fake.fires.push(fire);
        if (fake.fireAnswer.status !== 200) {
          if (fake.fireAnswer.retryAfter !== undefined) {
            response.setHeader('retry-after', String(fake.fireAnswer.retryAfter));
          }
          fail(fake.fireAnswer.status);
          return;
        }
        const id = `session_tiruan${String(fake.fires.length)}`;
        send(200, {
          type: 'routine_fire',
          claude_code_session_id: id,
          claude_code_session_url: `https://claude.ai/code/${id}`,
        });
        fake.onFire?.(fire);
        return;
      }
      if (fake.validKeys.size > 0 && !fake.validKeys.has(apiKey)) {
        fail(401, 'authentication_error');
        return;
      }
      const path = (request.url ?? '').split('?')[0] ?? '';
      if (request.method === 'GET' && path.startsWith('/v1/models/')) {
        const id = decodeURIComponent(path.slice('/v1/models/'.length));
        send(200, { type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' });
        return;
      }
      if (request.method !== 'POST' || path !== '/v1/messages') {
        fail(404, 'not_found_error');
        return;
      }
      const entry: FakeClaudeRequest = {
        apiKey,
        beta: String(request.headers['anthropic-beta'] ?? ''),
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as FakeClaudeRequest['body'],
      };
      fake.requests.push(entry);
      const answer = fake.answer(entry);
      if ('status' in answer) {
        fail(answer.status, answer.type);
        return;
      }
      const text =
        'stopReason' in answer
          ? (answer.text ?? '')
          : JSON.stringify({
              action: answer.action,
              message: answer.message,
              reason: answer.reason ?? 'none',
            });
      send(200, {
        id: `msg_tiruan_${String(fake.requests.length)}`,
        type: 'message',
        role: 'assistant',
        model: entry.body.model,
        content: text === '' ? [] : [{ type: 'text', text, citations: null }],
        stop_reason: 'stopReason' in answer ? answer.stopReason : 'end_turn',
        stop_sequence: null,
        usage: {
          input_tokens: 20,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 80,
          output_tokens: 12,
        },
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const fake: FakeClaude = {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    requests: [],
    fires: [],
    fireAnswer: { status: 200 },
    onFire: null,
    validKeys: new Set(),
    answer: DEFAULT_ANSWER,
    reset() {
      fake.requests.length = 0;
      fake.fires.length = 0;
      fake.fireAnswer = { status: 200 };
      fake.onFire = null;
      fake.validKeys.clear();
      fake.answer = DEFAULT_ANSWER;
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return fake;
}
