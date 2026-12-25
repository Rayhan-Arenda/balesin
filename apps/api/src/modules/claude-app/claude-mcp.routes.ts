import { AppError } from '@balesin/core';
import { CLAUDE_MCP_ROUTE } from '@balesin/shared';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { clientInfo } from '../../http/client-info';
import { requireApiKeyScope } from '../../http/route-access';
import { requireApiKey } from '../api-keys/api-key-auth';
import { buildClaudeMcpServer, findClaudeApp, type ClaudeMcpDeps } from './claude-mcp';

const BODY_LIMIT = 256 * 1024;
/** Hanya header protokol yang diteruskan ke SDK; `Authorization` sudah diperiksa hook auth. */
const FORWARDED = ['accept', 'content-type', 'mcp-protocol-version', 'mcp-method', 'mcp-name'];
const RETURNED = new Set(['content-type', 'mcp-protocol-version']);

/**
 * Konektor Claude: MCP Streamable HTTP tanpa sesi di `/api/mcp` (docs/KONTRAK-API-AI-AGENT.md).
 * `Authorization: Bearer <API key sambungan>`; key lain ditolak walau scope-nya cukup. Tidak ada
 * aliran berlangganan: setiap permintaan dijawab lalu ditutup (GET/DELETE → 405).
 */
export const claudeMcpRoutes: FastifyPluginCallbackZod<{ mcp: ClaudeMcpDeps }> = (
  app,
  { mcp },
  done,
) => {
  app.post(
    CLAUDE_MCP_ROUTE,
    {
      bodyLimit: BODY_LIMIT,
      config: { access: requireApiKeyScope('messages:read'), rawResponse: true },
      schema: { body: z.unknown() },
    },
    async (request, reply) => {
      const key = requireApiKey(request);
      const connection = await findClaudeApp(mcp.db, key);
      // Jenis key sudah diperiksa hook auth; ini hanya bila sambungan diputus di tengah permintaan.
      if (!connection) {
        throw new AppError('UNAUTHENTICATED', {
          message: 'Sambungan aplikasi Claude sudah diputus. Buat lagi di menu AI Agent.',
        });
      }
      const client = clientInfo(request);
      const handler = createMcpHandler(
        () => buildClaudeMcpServer(mcp, connection, { key, client }),
        {
          keepAliveMs: 0,
          maxSubscriptions: 0,
          onerror: () => undefined,
        },
      );
      const headers = new Headers();
      for (const name of FORWARDED) {
        const value = request.headers[name];
        if (typeof value === 'string') headers.set(name, value);
      }
      const response = await handler.fetch(
        new Request(`http://balesin.invalid${CLAUDE_MCP_ROUTE}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(request.body),
        }),
        { parsedBody: request.body },
      );
      const body = await response.text();
      void handler.close();
      void reply.code(response.status).header('cache-control', 'no-store');
      for (const [name, value] of response.headers) {
        if (RETURNED.has(name)) void reply.header(name, value);
      }
      return reply.send(body);
    },
  );
  done();
};
