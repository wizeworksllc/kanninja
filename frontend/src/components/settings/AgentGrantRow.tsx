'use client';

import { useRevokeOAuthGrant, type OAuthGrant } from '@/hooks/use-oauth-grants';
import { permissionSummary } from '@/lib/agent-permissions';

const day = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** One connected agent, in Settings and on the Agents page. */
export function AgentGrantRow({ grant }: { grant: OAuthGrant }) {
    const revoke = useRevokeOAuthGrant();
    return (
        <li className="border-t border-base-300 first:border-t-0 py-5 flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
                <p className="font-display text-lg font-medium tracking-tight [overflow-wrap:anywhere]">
                    {grant.client_name}
                </p>
                <p className="mt-1 text-xs font-mono text-base-content/60 uppercase tracking-wider">
                    {permissionSummary(grant.permissions)}
                </p>
                <p className="mt-1 text-xs text-base-content/60">
                    Connected {day(grant.authorized_at)} ·{' '}
                    {grant.last_used_at ? `last used ${day(grant.last_used_at)}` : 'not used yet'}
                </p>
            </div>
            <button
                type="button"
                className="btn btn-outline btn-secondary btn-sm shrink-0 focus-visible:shadow-focus"
                aria-label={`Disconnect ${grant.client_name}`}
                onClick={() => revoke.mutate(grant.id)}
                disabled={revoke.isPending}
            >
                {revoke.isPending ? 'Disconnecting…' : 'Disconnect'}
            </button>
        </li>
    );
}
