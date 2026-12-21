// What an agent can be allowed. The API enforces these per request; see
// backend/src/middleware/mcp-permissions.ts.

export type AgentPermission = 'read' | 'write' | 'integrations';

export const AGENT_PERMISSIONS: {
    id: AgentPermission;
    title: string;
    detail: string;
    short: string;
}[] = [
    {
        id: 'read',
        title: 'Read your dojos and katas.',
        detail: 'Every board, column and task you can see. Always part of a connection.',
        short: 'Read boards',
    },
    {
        id: 'write',
        title: 'Create, change and delete.',
        detail: 'Boards, columns, tasks, labels and comments, in your name.',
        short: 'Edit boards',
    },
    {
        id: 'integrations',
        title: 'See your integrations.',
        detail: 'Which services you connected and what came in. It can also start a sync.',
        short: 'See integrations',
    },
];

export const permissionSummary = (permissions: string[]): string =>
    AGENT_PERMISSIONS.filter((p) => permissions.includes(p.id))
        .map((p) => p.short)
        .join(' · ');
