'use client';

import { useOAuthGrants } from '@/hooks/use-oauth-grants';
import { AgentGrantRow } from '@/components/settings/AgentGrantRow';

export function ConnectedPanel({ onConnect }: { onConnect: () => void }) {
    const { data: grants, isLoading, error, refetch, isFetching } = useOAuthGrants();

    return (
        <div className="bg-base-100 rounded-lg shadow-e1 p-8">
            <div className="flex items-baseline justify-between gap-4 flex-wrap">
                <h2 className="font-display text-2xl font-medium tracking-tight">
                    Who holds a key.
                </h2>
                <button
                    type="button"
                    className="btn btn-ghost btn-sm text-base-content/60 hover:text-primary"
                    onClick={() => refetch()}
                    disabled={isFetching}
                >
                    {isFetching ? 'Checking…' : 'Refresh'}
                </button>
            </div>
            <p className="mt-3 text-sm text-base-content/70 max-w-xl">
                Every agent you have approved, and what it can reach. Disconnect one
                and its tokens stop working on the next call.
            </p>

            <div className="mt-8">
                {isLoading && (
                    <p className="text-sm text-base-content/50">Looking for your agents…</p>
                )}

                {error && (
                    <p className="text-sm text-base-content/70">
                        We couldn&apos;t read your connections. Try refreshing.
                    </p>
                )}

                {grants && grants.length === 0 && (
                    <div className="py-4">
                        <p className="text-sm text-base-content/70">
                            No agent connected yet. Wire one up and it shows here.
                        </p>
                        <button
                            type="button"
                            onClick={onConnect}
                            className="mt-4 text-eyebrow font-mono uppercase tracking-widest text-primary hover:underline focus-visible:shadow-focus"
                        >
                            Connect an agent →
                        </button>
                    </div>
                )}

                {grants && grants.length > 0 && (
                    <ul>
                        {grants.map((grant) => (
                            <AgentGrantRow key={grant.id} grant={grant} />
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
