import { eq } from 'drizzle-orm';
import { ensureDatabaseSchema } from './ensureSchema.ts';
import { classifyDatabaseError, db } from './index.ts';
import { users } from './schema.ts';

async function runUserSyncQuery(uid: string, email: string, fullName?: string) {
  const cleanUid = uid.trim();
  if (!cleanUid) {
    throw new Error('Authenticated user UID is missing.');
  }

  const normalizedEmail = (email || '').trim();
  const normalizedName = (fullName || '').trim();
  const today = new Date().toISOString().slice(0, 10);

  console.log('[workspace-sync] Looking up student user record in PostgreSQL');
  const existing = await db.select().from(users).where(eq(users.uid, cleanUid)).limit(1);
  if (existing.length > 0) {
    const current = existing[0];
    const needsDailyUpdate = current.lastActiveDate !== today;
    const shouldBackfillName = !current.fullName && Boolean(normalizedName);
    const shouldBackfillEmail = Boolean(normalizedEmail) && normalizedEmail !== current.email;

    if (needsDailyUpdate || shouldBackfillName || shouldBackfillEmail) {
      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const nextStreak = needsDailyUpdate
        ? current.lastActiveDate === yesterday
          ? Math.max(1, current.streakDays) + 1
          : 1
        : current.streakDays;

      const [updated] = await db
        .update(users)
        .set({
          email: normalizedEmail || current.email,
          fullName: current.fullName || normalizedName,
          lastActiveDate: today,
          streakDays: nextStreak,
          updatedAt: new Date(),
        })
        .where(eq(users.uid, cleanUid))
        .returning();
      const resolved = updated || current;
      console.log(`[workspace-sync] Existing user synced (userId=${resolved.id})`);
      return resolved;
    }
    console.log(`[workspace-sync] Existing user loaded (userId=${current.id})`);
    return current;
  }

  console.log('[workspace-sync] Initializing new student workspace record');
  const inserted = await db
    .insert(users)
    .values({
      uid: cleanUid,
      email: normalizedEmail,
      fullName: normalizedName,
      streakDays: 1,
      lastActiveDate: today,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
        updatedAt: new Date(),
      },
    })
    .returning();

  if (inserted[0]) {
    console.log(`[workspace-sync] Workspace initialized (userId=${inserted[0].id})`);
    return inserted[0];
  }

  const fallback = await db.select().from(users).where(eq(users.uid, cleanUid)).limit(1);
  if (!fallback[0]) {
    throw new Error('User record could not be retrieved after synchronization.');
  }
  console.log(`[workspace-sync] Workspace retrieved after conflict (userId=${fallback[0].id})`);
  return fallback[0];
}

export async function getOrCreateUser(uid: string, email: string, fullName?: string) {
  try {
    return await runUserSyncQuery(uid, email, fullName);
  } catch (error) {
    const classified = classifyDatabaseError(error);
    if (classified.category === 'missing_table' || classified.category === 'missing_column') {
      console.warn(
        `[workspace-sync] Schema mismatch detected (${classified.category}/${classified.code}); attempting non-destructive schema bootstrap`
      );
      const healed = await ensureDatabaseSchema(true);
      if (healed) {
        return await runUserSyncQuery(uid, email, fullName);
      }
    }
    console.error(
      `[workspace-sync] Database error in getOrCreateUser [category=${classified.category}, code=${classified.code}]:`,
      classified.technicalDetail
    );
    throw new Error('Failed to synchronize user profile.', { cause: error });
  }
}
