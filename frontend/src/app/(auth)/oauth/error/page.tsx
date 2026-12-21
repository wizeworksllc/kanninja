import { AgentLost } from '../AgentPage';

export const metadata = { title: 'kanNINJA — Not connected' };

// Better Auth sends refused requests here: an agent we do not know (any more),
// a return address it never registered, or a sign-in that went wrong.
export default function AuthErrorPage() {
    return (
        <AgentLost message="kanNINJA refused that request. Remove kanNINJA from your agent, then add it again." />
    );
}
