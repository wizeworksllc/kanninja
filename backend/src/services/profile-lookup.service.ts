import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { profiles } from '../db/schema/profiles.js';

/**
 * Translates a Better Auth user id into the application identity
 * (`profiles.id`), which is the only identity the rest of the app reads.
 */
export async function resolveProfileId(key: { userId?: string }): Promise<string | null> {
  if (!key.userId) return null;

  const [profile] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.userId, key.userId))
    .limit(1);
  return profile?.id ?? null;
}
