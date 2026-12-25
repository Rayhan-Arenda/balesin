import { describe, expect, it } from 'vitest';

import {
  AI_AGENT_LIMITS,
  aiAgentInputSchema,
  aiApiKeySchema,
  matchesHandoffKeyword,
  testAiAgentRequestSchema,
} from './ai-agents';

const input = {
  name: ' Rani ',
  description: 'CS internet rumah',
  enabled: true,
  model: 'claude-opus-5-6',
  speed: 'fast',
  tone: 'friendly',
  replyLength: 'short',
  skill: '',
  documents: [],
  handoffKeywords: ['CS', 'cs', 'Admin'],
  handoffMessage: '',
  maxReplies: 20,
  channelIds: [],
};

describe('kata kunci serah terima', () => {
  it('cocok sebagai kata/frasa utuh, tanpa membedakan huruf besar dan tanda baca', () => {
    expect(matchesHandoffKeyword('mau ke CS, dong', ['cs'])).toBe(true);
    expect(matchesHandoffKeyword('Bicara dengan   Orang!', ['dengan orang'])).toBe(true);
    expect(matchesHandoffKeyword('acs mati', ['cs'])).toBe(false);
    expect(matchesHandoffKeyword('administrasi', ['admin'])).toBe(false);
    expect(matchesHandoffKeyword('halo', [])).toBe(false);
    expect(matchesHandoffKeyword('halo', ['!!'])).toBe(false);
  });
});

describe('isian agent', () => {
  it('merapikan nama, kata kunci kembar, dan pesan serah terima kosong', () => {
    expect(aiAgentInputSchema.parse(input)).toMatchObject({
      name: 'Rani',
      handoffKeywords: ['cs', 'admin'],
      handoffMessage: null,
    });
  });

  it('menolak model asing, batas balasan di luar rentang, dan pengetahuan yang terlalu panjang', () => {
    expect(aiAgentInputSchema.safeParse({ ...input, model: 'model-lain' }).success).toBe(false);
    expect(aiAgentInputSchema.safeParse({ ...input, maxReplies: 0 }).success).toBe(false);
    expect(aiAgentInputSchema.parse({ ...input, maxReplies: null }).maxReplies).toBeNull();
    const content = 'a'.repeat(AI_AGENT_LIMITS.documentContent);
    const result = aiAgentInputSchema.safeParse({
      ...input,
      skill: 'b',
      documents: [
        { title: 'a.md', content },
        { title: 'b.md', content },
      ],
    });
    expect(result.error?.issues[0]?.path).toEqual(['documents']);
  });

  it('API key: hanya kunci biasa, bukan admin key atau token langganan claude.ai', () => {
    expect(aiApiKeySchema.safeParse(`sk-ant-api03-${'a'.repeat(40)}`).success).toBe(true);
    expect(aiApiKeySchema.safeParse(`sk-ant-admin01-${'a'.repeat(40)}`).success).toBe(false);
    expect(aiApiKeySchema.safeParse(`sk-ant-oat01-${'a'.repeat(40)}`).success).toBe(false);
    expect(aiApiKeySchema.safeParse('kunci').success).toBe(false);
  });

  it('uji coba: pesan terakhir harus dari pelanggan', () => {
    const messages = [{ role: 'agent', text: 'Halo' }];
    expect(testAiAgentRequestSchema.safeParse({ agent: input, messages }).success).toBe(false);
  });
});
