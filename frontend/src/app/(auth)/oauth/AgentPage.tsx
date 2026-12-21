// Shared by the three /oauth pages: the eyebrow, the headline, and what follows.

export function AgentPage({
    title,
    accent,
    children,
}: {
    title: React.ReactNode;
    accent: string;
    children?: React.ReactNode;
}) {
    return (
        <div>
            <p className="hanko-eyebrow text-eyebrow font-mono uppercase tracking-widest text-primary">
                Connect an agent
            </p>
            <h1 className="mt-8 font-display text-4xl md:text-5xl font-medium tracking-tight [overflow-wrap:anywhere]">
                {title} <span className="italic text-primary">{accent}</span>
            </h1>
            {children}
        </div>
    );
}

export function AgentWaiting() {
    return (
        <p
            role="status"
            aria-live="polite"
            className="text-eyebrow font-mono uppercase tracking-widest text-base-content/60"
        >
            Looking up the request…
        </p>
    );
}

export function AgentLost({ message }: { message: string }) {
    return (
        <AgentPage title="We couldn't" accent="finish that.">
            <p className="mt-8 text-base leading-relaxed text-base-content/70">{message}</p>
            <p className="mt-4 text-base leading-relaxed text-base-content/70">
                Nothing was connected.
            </p>
        </AgentPage>
    );
}
