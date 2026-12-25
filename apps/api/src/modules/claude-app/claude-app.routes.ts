import {
  API_ROUTES,
  claudeAppConfirmationRequestSchema,
  claudeAppResponseSchema,
  claudeFireTestResponseSchema,
  errorEnvelopeSchema,
  updateClaudeAppRequestSchema,
  updateClaudeTriggerRequestSchema,
} from '@balesin/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

import { clientInfo } from '../../http/client-info';
import { readDeviceToken } from '../../http/cookies';
import { enforceRateLimit, type RateLimitRule, type RateLimiter } from '../../http/rate-limit';
import { requirePermission } from '../../http/route-access';
import { requireAuth } from '../auth/auth.hook';
import type { ClaudeAppContext, ClaudeAppService } from './claude-app.service';

const WRITE_RULE: RateLimitRule = { name: 'claude-app-simpan', limit: 30, windowSeconds: 60 };
/** Setiap panggilan membuka sesi baru di akun Claude pengguna. */
const TEST_RULE: RateLimitRule = { name: 'claude-app-uji', limit: 3, windowSeconds: 60 };
const MANAGE = requirePermission('integrations.manage');

const errors = {
  400: errorEnvelopeSchema,
  401: errorEnvelopeSchema,
  403: errorEnvelopeSchema,
  409: errorEnvelopeSchema,
  429: errorEnvelopeSchema,
  503: errorEnvelopeSchema,
};

/** Sambungan aplikasi Claude di menu AI Agent (docs/KONTRAK-API-AI-AGENT.md). CSRF lewat hook auth. */
export const claudeAppRoutes: FastifyPluginCallbackZod<{
  claudeApp: ClaudeAppService;
  limiter: RateLimiter;
  cookieSecure: boolean;
}> = (app, { claudeApp, limiter, cookieSecure }, done) => {
  const routes = API_ROUTES.aiAgents;
  const contextOf = (request: FastifyRequest): ClaudeAppContext => ({
    client: clientInfo(request),
    log: request.log,
    presentedDeviceToken: readDeviceToken(request.headers.cookie, cookieSecure),
  });
  const begin = async (request: FastifyRequest, reply: FastifyReply, rule = WRITE_RULE) => {
    const auth = requireAuth(request);
    await enforceRateLimit(
      limiter,
      rule,
      auth.user.id,
      (wait) => `Terlalu banyak permintaan. Coba lagi dalam ${wait}.`,
    );
    // Jawaban bisa memuat API key utuh.
    void reply.header('cache-control', 'no-store');
    return auth;
  };
  const response = { 200: claudeAppResponseSchema, ...errors };

  app.get(
    routes.claudeApp,
    { config: { access: MANAGE }, schema: { response } },
    async (request) => ({
      app: await claudeApp.view(requireAuth(request).organizationId),
      secret: null,
    }),
  );

  app.put(
    routes.claudeApp,
    { config: { access: MANAGE }, schema: { body: updateClaudeAppRequestSchema, response } },
    async (request, reply) => {
      const auth = await begin(request, reply);
      const { confirmation, ...input } = request.body;
      return claudeApp.save(auth, input, confirmation, contextOf(request));
    },
  );

  app.delete(
    routes.claudeApp,
    { config: { access: MANAGE }, schema: { body: claudeAppConfirmationRequestSchema, response } },
    async (request, reply) => {
      const auth = await begin(request, reply);
      return claudeApp.remove(auth, request.body.confirmation, contextOf(request));
    },
  );

  app.post(
    routes.claudeAppKey,
    { config: { access: MANAGE }, schema: { body: claudeAppConfirmationRequestSchema, response } },
    async (request, reply) => {
      const auth = await begin(request, reply);
      return claudeApp.rotateKey(auth, request.body.confirmation, contextOf(request));
    },
  );

  app.put(
    routes.claudeTrigger,
    { config: { access: MANAGE }, schema: { body: updateClaudeTriggerRequestSchema, response } },
    async (request, reply) => {
      const auth = await begin(request, reply);
      return claudeApp.saveTrigger(auth, request.body, contextOf(request));
    },
  );

  app.post(
    routes.claudeTriggerTest,
    {
      config: { access: MANAGE },
      schema: { response: { 200: claudeFireTestResponseSchema, ...errors } },
    },
    async (request, reply) => claudeApp.testTrigger(await begin(request, reply, TEST_RULE)),
  );

  done();
};
