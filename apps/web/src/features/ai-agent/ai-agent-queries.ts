import { queryOptions } from '@tanstack/react-query';
import { endpoints } from '../../lib/api/endpoints';

export const aiAgentKeys = {
  settings: ['ai-agent', 'settings'] as const,
  list: ['ai-agent', 'list'] as const,
  agent: (id: string) => ['ai-agent', 'agent', id] as const,
};

export const aiSettingsQuery = queryOptions({
  queryKey: aiAgentKeys.settings,
  queryFn: ({ signal }) => endpoints.aiAgents.settings(signal),
});
export const aiAgentsQuery = queryOptions({
  queryKey: aiAgentKeys.list,
  queryFn: ({ signal }) => endpoints.aiAgents.list(signal),
});
export const aiAgentQuery = (id: string) =>
  queryOptions({
    queryKey: aiAgentKeys.agent(id),
    queryFn: ({ signal }) => endpoints.aiAgents.get(id, signal),
  });
