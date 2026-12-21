import type { ToolDefinition } from 'kanninja-mcp/registry';

/** What a person can let an agent do. The API enforces it (backend mcp-permissions.ts). */
export type Permission = 'read' | 'write' | 'integrations';

const INTEGRATION_TOOLS = new Set([
  'list_connected_integrations',
  'list_available_providers',
  'get_integration_events',
  'sync_integration',
]);

export function permissionOf(tool: Pick<ToolDefinition, 'name' | 'readOnly'>): Permission {
  if (INTEGRATION_TOOLS.has(tool.name)) return 'integrations';
  return tool.readOnly ? 'read' : 'write';
}

/** The tools this connection can use, so an agent never sees one that must fail. */
export const toolsFor = (
  tools: ToolDefinition[],
  permissions: Permission[] | undefined,
): ToolDefinition[] =>
  permissions ? tools.filter((t) => permissions.includes(permissionOf(t))) : tools;
