import {
  API_ROUTES,
  aiAgentListResponseSchema,
  aiAgentResponseSchema,
  aiConnectionTestResponseSchema,
  aiSettingsResponseSchema,
  apiPath,
  claudeAppResponseSchema,
  claudeFireTestResponseSchema,
  testAiAgentResponseSchema,
  type AiAgentInput,
  type IdentityConfirmation,
  type TestAiAgentRequest,
  type UpdateAiSettingsRequest,
  type UpdateClaudeAppRequest,
  type UpdateClaudeTriggerRequest,
} from '@balesin/shared';
import { z } from 'zod';
import type { ApiClient } from './client';

const deleted = z.object({ deleted: z.literal(true) });

/** Menu AI Agent (docs/KONTRAK-API-AI-AGENT.md). */
export function createAiEndpoints(client: ApiClient) {
  const routes = API_ROUTES.aiAgents;
  return {
    settings: (signal?: AbortSignal) =>
      client.request(routes.settings, { schema: aiSettingsResponseSchema, signal }),
    updateSettings: (body: UpdateAiSettingsRequest) =>
      client.request(routes.settings, { method: 'PUT', body, schema: aiSettingsResponseSchema }),
    removeSettings: (confirmation: IdentityConfirmation) =>
      client.request(routes.settings, {
        method: 'DELETE',
        body: { confirmation },
        schema: aiSettingsResponseSchema,
      }),
    testSettings: () =>
      client.request(routes.settingsTest, {
        method: 'POST',
        schema: aiConnectionTestResponseSchema,
      }),
    list: (signal?: AbortSignal) =>
      client.request(routes.list, { schema: aiAgentListResponseSchema, signal }),
    get: (agentId: string, signal?: AbortSignal) =>
      client.request(apiPath(routes.agent, { agentId }), { schema: aiAgentResponseSchema, signal }),
    create: (body: AiAgentInput) =>
      client.request(routes.list, { method: 'POST', body, schema: aiAgentResponseSchema }),
    update: (agentId: string, body: AiAgentInput) =>
      client.request(apiPath(routes.agent, { agentId }), {
        method: 'PUT',
        body,
        schema: aiAgentResponseSchema,
      }),
    remove: (agentId: string) =>
      client.request(apiPath(routes.agent, { agentId }), { method: 'DELETE', schema: deleted }),
    test: (body: TestAiAgentRequest) =>
      client.request(routes.test, { method: 'POST', body, schema: testAiAgentResponseSchema }),
    claudeApp: (signal?: AbortSignal) =>
      client.request(routes.claudeApp, { schema: claudeAppResponseSchema, signal }),
    updateClaudeApp: (body: UpdateClaudeAppRequest) =>
      client.request(routes.claudeApp, { method: 'PUT', body, schema: claudeAppResponseSchema }),
    removeClaudeApp: (confirmation: IdentityConfirmation) =>
      client.request(routes.claudeApp, {
        method: 'DELETE',
        body: { confirmation },
        schema: claudeAppResponseSchema,
      }),
    rotateClaudeAppKey: (confirmation: IdentityConfirmation) =>
      client.request(routes.claudeAppKey, {
        method: 'POST',
        body: { confirmation },
        schema: claudeAppResponseSchema,
      }),
    updateClaudeTrigger: (body: UpdateClaudeTriggerRequest) =>
      client.request(routes.claudeTrigger, {
        method: 'PUT',
        body,
        schema: claudeAppResponseSchema,
      }),
    testClaudeTrigger: () =>
      client.request(routes.claudeTriggerTest, {
        method: 'POST',
        schema: claudeFireTestResponseSchema,
      }),
  };
}
