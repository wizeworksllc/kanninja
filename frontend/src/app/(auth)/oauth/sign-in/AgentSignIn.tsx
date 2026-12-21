'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth-client';
import { heldRequest, holdRequest, resumeRequest, signedQuery } from '@/lib/agent-request';
import { AgentLost, AgentPage, AgentWaiting } from '../AgentPage';

/**
 * An agent asked to connect and the API needs a sign-in first. Holds the
 * request, sends the person through the normal sign-in, and comes back here.
 */
export function AgentSignIn() {
    const router = useRouter();
    const [state, setState] = useState<'waiting' | 'again' | 'lost'>('waiting');
    const [leaving, setLeaving] = useState(false);

    useEffect(() => {
        const signed = signedQuery();
        if (signed) {
            holdRequest(signed);
            window.history.replaceState(null, '', window.location.pathname);
        }
        const waiting = heldRequest();
        if (!waiting) {
            setState('lost');
            return;
        }
        let current = true;
        void authClient.getSession().then(({ data }) => {
            if (!current) return;
            if (!data) {
                router.replace('/sign-in');
                return;
            }
            const signedInAt = new Date(data.session.createdAt).getTime();
            // Anyone can make a link that asks for a fresh sign-in, so the link
            // alone never ends a session. The person decides.
            if (waiting.signInAfter && signedInAt < waiting.signInAfter) setState('again');
            else resumeRequest(waiting);
        });
        return () => {
            current = false;
        };
    }, [router]);

    async function signInAgain() {
        setLeaving(true);
        await authClient.signOut();
        router.replace('/sign-in');
    }

    if (state === 'waiting') return <AgentWaiting />;
    if (state === 'lost') {
        return <AgentLost message="That request ran out. Connect again from your agent." />;
    }
    return (
        <AgentPage title="Sign in" accent="once more.">
            <p className="mt-8 text-base leading-relaxed text-base-content/70">
                Your agent wants to be sure it is you. This signs you out here first.
            </p>
            <button
                type="button"
                onClick={signInAgain}
                disabled={leaving}
                className="btn btn-primary mt-12 focus-visible:shadow-focus"
            >
                {leaving ? 'One moment…' : 'Sign in again'}
            </button>
        </AgentPage>
    );
}
