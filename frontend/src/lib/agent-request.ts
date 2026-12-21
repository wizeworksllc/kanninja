// An agent (Claude, ChatGPT, …) asking to connect. The API sends the browser to
// /oauth/sign-in or /oauth/consent with a signed query after the `#`, so it
// never reaches a server log. See backend/src/lib/mcp-oauth.ts.

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
const KEY = 'kn-agent-request';
/** As long as the API keeps a request open. */
const WAIT_MS = 10 * 60_000;
/** What the API added to the agent's own request. The rest is that request. */
const SIGNING = ['sig', 'exp', 'ba_iat', 'ba_pl', 'ba_param'];

interface Waiting {
    /** The agent's request, unsigned: the API checks and signs it again. */
    request: string;
    /** The agent wants a sign-in newer than this (server time, ms). */
    signInAfter: number | null;
    since: number;
}

/** The signed query of this page, or null. */
export function signedQuery(): string | null {
    const [name, ...rest] = window.location.hash.slice(1).split('?');
    return name === 'request' && rest.length > 0 ? rest.join('?') : null;
}

/**
 * Keep the request while the person signs in: that can take a second page, an
 * emailed code, or a trip to Google. Only this tab sees it.
 */
export function holdRequest(signed: string): void {
    const params = new URLSearchParams(signed);
    const prompt = (params.get('prompt') ?? '').split(' ');
    const again = prompt.includes('login') || params.has('max_age');
    const signInAfter = again ? Number(params.get('ba_iat')) || Date.now() : null;

    for (const name of SIGNING) params.delete(name);
    // Answered by signing in. Left in, they would ask forever.
    params.delete('max_age');
    const left = prompt.filter((p) => p && p !== 'login' && p !== 'create');
    if (left.length > 0) params.set('prompt', left.join(' '));
    else params.delete('prompt');

    const waiting: Waiting = { request: params.toString(), signInAfter, since: Date.now() };
    try {
        sessionStorage.setItem(KEY, JSON.stringify(waiting));
    } catch {
        // Storage is off. The person signs in and connects again from the agent.
    }
}

export function heldRequest(): Waiting | null {
    try {
        const waiting = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Waiting | null;
        return waiting && Date.now() - waiting.since < WAIT_MS ? waiting : null;
    } catch {
        return null;
    }
}

/** Back to the API, now signed in. It sends the browser on to the consent page. */
export function resumeRequest({ request }: Waiting): void {
    sessionStorage.removeItem(KEY);
    window.location.replace(`${API}/api/auth/oauth2/authorize?${request}`);
}

/** Where a finished sign-in goes: on with the agent's request, or home. */
export const afterSignIn = (): '/oauth/sign-in' | '/dashboard' =>
    heldRequest() ? '/oauth/sign-in' : '/dashboard';
