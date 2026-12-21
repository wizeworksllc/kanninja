'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth-client';
import { holdRequest, signedQuery } from '@/lib/agent-request';
import { AGENT_PERMISSIONS, type AgentPermission } from '@/lib/agent-permissions';
import { AgentLost, AgentPage, AgentWaiting } from '../AgentPage';

interface Review {
    name: string;
    /** Set when the agent proved it owns this address. Otherwise its name is only a claim. */
    verified_host: string | null;
    destination: { kind: 'web' | 'local' | 'app'; name: string };
    account: string;
}

const post = <T,>(path: string, body: unknown) =>
    authClient.$fetch<T>(path, { method: 'POST', body });

function Destination({ review }: { review: Review }) {
    const { kind, name } = review.destination;
    const host = <strong className="font-medium text-base-content">{name}</strong>;
    return (
        <p className="mt-4 text-sm leading-relaxed text-base-content/70">
            {kind === 'web' && <>Access goes to {host}. </>}
            {kind === 'local' && <>Access goes to an app on this computer ({host}). </>}
            {kind === 'app' && <>Access goes to an app that opens {host} links. </>}
            {review.verified_host
                ? `It proved it belongs to ${review.verified_host}.`
                : 'Agents pick their own name and we have not checked this one. Allow it only if you just started this.'}
        </p>
    );
}

export function AgentConsent() {
    const router = useRouter();
    const [query, setQuery] = useState<string | null>(null);
    const [review, setReview] = useState<Review | null>(null);
    const [lost, setLost] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);
    const [granted, setGranted] = useState<AgentPermission[]>(['read']);

    useEffect(() => {
        const signed = signedQuery();
        if (!signed) {
            setLost('There is no request here. Start from your agent.');
            return;
        }
        setQuery(signed);
        let current = true;
        void post<Review>('/mcp/oauth-review', { oauth_query: signed }).then(({ data, error: failed }) => {
            if (!current) return;
            if (data) setReview(data);
            else if (failed?.status === 401) {
                holdRequest(signed);
                router.replace('/sign-in');
            } else {
                setLost(failed?.message ?? 'Something on our end. Connect again from your agent.');
            }
        });
        return () => {
            current = false;
        };
    }, [router]);

    if (lost) return <AgentLost message={lost} />;
    if (!review || !query) return <AgentWaiting />;

    async function decide(accept: boolean) {
        setError(null);
        setBusy(accept ? 'allow' : 'deny');
        const fail = (message?: string) => {
            setError(message ?? 'Something on our end. Try again in a moment.');
            setBusy(null);
        };
        try {
            // The choice first, then the consent that is tied to it.
            if (accept) {
                const saved = await post('/mcp/oauth-grant', { oauth_query: query, permissions: granted });
                if (saved.error) return fail(saved.error.message);
            }
            const done = await post<{ url?: string; redirect_uri?: string }>('/oauth2/consent', {
                accept,
                oauth_query: query,
            });
            const next = done.data?.url ?? done.data?.redirect_uri;
            if (!next) return fail(done.error?.message);
            window.location.assign(next);
        } catch {
            fail();
        }
    }

    const toggle = (id: AgentPermission) =>
        setGranted((now) => (now.includes(id) ? now.filter((p) => p !== id) : [...now, id]));

    return (
        <AgentPage title={review.name} accent="wants in.">
            <Destination review={review} />
            <p className="mt-2 text-sm text-base-content/70">
                Your account: <span className="text-base-content">{review.account}</span>
            </p>

            <fieldset className="mt-10 space-y-5" disabled={busy !== null}>
                <legend className="text-eyebrow font-mono uppercase tracking-widest text-base-content/60 mb-5">
                    It may
                </legend>
                {AGENT_PERMISSIONS.map((p) => (
                    <label
                        key={p.id}
                        htmlFor={`allow-${p.id}`}
                        className="flex items-start gap-4 cursor-pointer has-[:disabled]:cursor-default"
                    >
                        <input
                            id={`allow-${p.id}`}
                            type="checkbox"
                            className="checkbox checkbox-primary mt-1 focus-visible:shadow-focus"
                            checked={granted.includes(p.id)}
                            disabled={p.id === 'read'}
                            aria-describedby={`allow-${p.id}-detail`}
                            onChange={() => toggle(p.id)}
                        />
                        <span>
                            <span className="block font-display text-lg font-medium tracking-tight">
                                {p.title}
                            </span>
                            <span
                                id={`allow-${p.id}-detail`}
                                className="block mt-1 text-sm text-base-content/60"
                            >
                                {p.detail}
                            </span>
                        </span>
                    </label>
                ))}
            </fieldset>

            <p className="mt-10 text-sm text-base-content/60">
                It never sees your password, your keys or your billing. Disconnect it any
                time in Settings.
            </p>

            {error && (
                <p role="alert" className="mt-8 text-sm text-error border-l-2 border-error pl-4">
                    {error}
                </p>
            )}

            <div className="mt-10 flex flex-wrap gap-4">
                <button
                    type="button"
                    onClick={() => decide(true)}
                    disabled={busy !== null}
                    className="btn btn-primary focus-visible:shadow-focus"
                >
                    {busy === 'allow' ? 'Returning to your agent…' : 'Allow'}
                </button>
                <button
                    type="button"
                    onClick={() => decide(false)}
                    disabled={busy !== null}
                    className="btn btn-outline btn-secondary focus-visible:shadow-focus"
                >
                    Deny
                </button>
            </div>
        </AgentPage>
    );
}
