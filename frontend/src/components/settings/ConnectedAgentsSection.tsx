'use client';

import { useOAuthGrants } from '@/hooks/use-oauth-grants';
import { AgentGrantRow } from '@/components/settings/AgentGrantRow';

export function ConnectedAgentsSection() {
  const { data: grants, isLoading, error, refetch, isFetching } = useOAuthGrants();

  return (
    <section className="bg-base-100 rounded-lg shadow-e1 p-8">
      <p className="text-eyebrow font-mono uppercase tracking-widest text-primary">
        Connected agents
      </p>
      <h2 className="mt-4 font-display text-2xl font-medium tracking-tight">
        Agents in your{' '}
        <span className="italic text-primary">dojo.</span>
      </h2>
      <p className="mt-3 text-sm text-base-content/60 max-w-lg">
        Apps you authorized — Claude, ChatGPT, anything else — to act on your
        kanNINJA account. Disconnect to immediately revoke access.
      </p>

      {isLoading && (
        <p
          role="status"
          aria-live="polite"
          className="mt-8 text-eyebrow font-mono uppercase tracking-widest text-base-content/60"
        >
          Looking up your agents…
        </p>
      )}

      {error && (
        <div role="alert" className="mt-8">
          <p className="text-eyebrow font-mono uppercase tracking-widest text-error">
            Something on our end
          </p>
          <h3 className="mt-3 font-display text-xl font-medium tracking-tight">
            We couldn&rsquo;t load your connected agents.
          </h3>
          <p className="mt-3 text-sm text-base-content/70">
            {error.message || 'Try again in a moment.'}
          </p>
          <button
            type="button"
            className="btn btn-secondary mt-4"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            {isFetching ? 'Trying…' : 'Try again'}
          </button>
        </div>
      )}

      {grants && !error && (
        <div className="mt-8">
          {grants.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-base-content/50">
                No agents connected yet. Authorize one from inside ChatGPT or Claude.
              </p>
            </div>
          ) : (
            <ul>
              {grants.map((g) => (
                <AgentGrantRow key={g.id} grant={g} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
