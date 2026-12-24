import { AppError } from '@balesin/core';
import {
  API_ROUTES,
  aiAgentIdParamsSchema,
  aiAgentInputSchema,
  aiAgentListResponseSchema,
  aiAgentResponseSchema,
  aiConnectionTestResponseSchema,
  aiSettingsResponseSchema,
  deleteAiSettingsRequestSchema,
  deletedResponseSchema,
  errorEnvelopeSchema,
  testAiAgentRequestSchema,
  testAiAgentResponseSchema,
  updateAiSettingsRequestSchema,
} from '@balesin/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { clientInfo } from '../../http/client-info';
import { readDeviceToken } from '../../http/cookies';
import { enforceRateLimit, type RateLimitRule, type RateLimiter } from '../../http/rate-limit';
import { requirePermission } from '../../http/route-access';
import { requireAuth } from '../auth/auth.hook';

import {
  AI_AGENT_NOT_FOUND,
  type AiAgentsContext,
  type AiAgentsService,
} from './ai-agents.service';

export interface AiAgentsRoutesOptions {
  aiAgents: AiAgentsService;
  limiter: RateLimiter;
  cookieSecure: boolean;
}

const WRITE_RULE: RateLimitRule = { name: 'ai-agent-simpan', limit: 60, windowSeconds: 60 };
/** Uji coba memanggil Claude (berbayar) dari proses api. */
const TEST_RULE: RateLimitRule = { name: 'ai-agent-uji', limit: 20, windowSeconds: 60 };
const MANAGE = requirePermission('integrations.manage');
const UUID = z.uuid();
/** Skill + berkas pendukung maks. 200.000 karakter (UTF-8 bisa 3–4 byte per karakter). */
const AGENT_BODY_LIMIT = 1024 * 1024;

const errors = {
  400: errorEnvelopeSchema,
  401: errorEnvelopeSchema,
  403: errorEnvelopeSchema,
  404: errorEnvelopeSchema,
  409: errorEnvelopeSchema,
  413: errorEnvelopeSchema,
  429: errorEnvelopeSchema,
  503: errorEnvelopeSchema,
};

/** Menu AI Agent (docs/KONTRAK-API-AI-AGENT.md). CSRF lewat hook auth. */
export const aiAgentsRoutes: FastifyPluginCallbackZod<AiAgentsRoutesOptions> = (
  app,
  options,
  done,
) => {
  const { aiAgents, limiter, cookieSecure } = options;
  const routes = API_ROUTES.aiAgents;
  const contextOf = (request: FastifyRequest): AiAgentsContext => ({
    client: clientInfo(request),
    log: request.log,
    presentedDeviceToken: readDeviceToken(request.headers.cookie, cookieSecure),
  });
  const limit = (rule: RateLimitRule, userId: string) =>
    enforceRateLimit(
      limiter,
      rule,
      userId,
      (wait) => `Terlalu banyak permintaan. Coba lagi dalam ${wait}.`,
    );
  const idOf = (value: string) => {
    if (!UUID.safeParse(value).success) {
      throw new AppError('NOT_FOUND', { message: AI_AGENT_NOT_FOUND });
    }
    return value;
  };

  app.get(
    routes.settings,
    {
      config: { access: MANAGE },
      schema: { response: { 200: aiSettingsResponseSchema, ...errors } },
    },
    async (request) => ({
      settings: await aiAgents.getSettings(requireAuth(request).organizationId),
    }),
  );

  app.put(
    routes.settings,
    {
      config: { access: MANAGE },
      schema: {
        body: updateAiSettingsRequestSchema,
        response: { 200: aiSettingsResponseSchema, ...errors },
      },
    },
    async (request) => {
      const auth = requireAuth(request);
      await limit(WRITE_RULE, auth.user.id);
      return { settings: await aiAgents.updateSettings(auth, request.body, contextOf(request)) };
    },
  );

  app.delete(
    routes.settings,
    {
      config: { access: MANAGE },
      schema: {
        body: deleteAiSettingsRequestSchema,
        response: { 200: aiSettingsResponseSchema, ...errors },
      },
    },
    async (request) => {
      const auth = requireAuth(request);
      await limit(WRITE_RULE, auth.user.id);
      return {
        settings: await aiAgents.deleteSettings(
          auth,
          request.body.confirmation,
          contextOf(request),
        ),
      };
    },
  );

  app.post(
    routes.settingsTest,
    {
      config: { access: MANAGE },
      schema: { response: { 200: aiConnectionTestResponseSchema, ...errors } },
    },
    async (request) => {
      const auth = requireAuth(request);
      await limit(TEST_RULE, auth.user.id);
      return aiAgents.testSettings(auth);
    },
  );

  app.get(
    routes.list,
    {
      config: { access: MANAGE },
      schema: { response: { 200: aiAgentListResponseSchema, ...errors } },
    },
    async (request) => aiAgents.list(requireAuth(request).organizationId),
  );

  app.post(
    routes.list,
    {
      bodyLimit: AGENT_BODY_LIMIT,
      config: { access: MANAGE },
      schema: { body: aiAgentInputSchema, response: { 201: aiAgentResponseSchema, ...errors } },
    },
    async (request, reply) => {
      const auth = requireAuth(request);
      await limit(WRITE_RULE, auth.user.id);
      const agent = await aiAgents.create(auth, request.body, contextOf(request));
      void reply.code(201);
      return { agent };
    },
  );

  app.post(
    routes.test,
    {
      bodyLimit: AGENT_BODY_LIMIT,
      config: { access: MANAGE },
      schema: {
        body: testAiAgentRequestSchema,
        response: { 200: testAiAgentResponseSchema, ...errors },
      },
    },
    async (request) => {
      const auth = requireAuth(request);
      await limit(TEST_RULE, auth.user.id);
      return aiAgents.test(auth, request.body);
    },
  );

  app.get(
    routes.agent,
    {
      config: { access: MANAGE },
      schema: {
        params: aiAgentIdParamsSchema,
        response: { 200: aiAgentResponseSchema, ...errors },
      },
    },
    async (request) => ({
      agent: await aiAgents.get(requireAuth(request).organizationId, idOf(request.params.agentId)),
    }),
  );

  app.put(
    routes.agent,
    {
      bodyLimit: AGENT_BODY_LIMIT,
      config: { access: MANAGE },
      schema: {
        params: aiAgentIdParamsSchema,
        body: aiAgentInputSchema,
        response: { 200: aiAgentResponseSchema, ...errors },
      },
    },
    async (request) => {
      const auth = requireAuth(request);
      await limit(WRITE_RULE, auth.user.id);
      return {
        agent: await aiAgents.update(
          auth,
          idOf(request.params.agentId),
          request.body,
          contextOf(request),
        ),
      };
    },
  );

  app.delete(
    routes.agent,
    {
      config: { access: MANAGE },
      schema: {
        params: aiAgentIdParamsSchema,
        response: { 200: deletedResponseSchema, ...errors },
      },
    },
    async (request) => {
      const auth = requireAuth(request);
      await limit(WRITE_RULE, auth.user.id);
      await aiAgents.remove(auth, idOf(request.params.agentId), contextOf(request));
      return { deleted: true as const };
    },
  );

  done();
};
