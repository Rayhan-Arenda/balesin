/**
 * Server Claude TIRUAN untuk stack E2E, dijalankan `start-backend.mjs` (lewat tsx). Menjawab tetap
 * menurut pesan terakhir pelanggan; tidak pernah meneruskan apa pun ke Anthropic.
 */
import { startFakeClaude } from '../../packages/core/src/ai/testing/fake-claude';
import { FAKE_CLAUDE, FAKE_CLAUDE_READY_PREFIX } from './fake-claude-data';

const claude = await startFakeClaude();
claude.validKeys.add(FAKE_CLAUDE.apiKey);
claude.answer = ({ body }) => {
  const last = body.messages.filter((message) => message.role === 'user').at(-1)?.content ?? '';
  return last.includes(FAKE_CLAUDE.unknownQuestion)
    ? { action: 'handoff', message: FAKE_CLAUDE.handoff, reason: 'not_in_knowledge' }
    : { action: 'reply', message: FAKE_CLAUDE.reply };
};

process.stdout.write(`${FAKE_CLAUDE_READY_PREFIX}${claude.url}\n`);

const stop = () => {
  void claude.close().finally(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
