import type { StaffRole } from '@nutriva/domain';
import { sql } from 'kysely';
import type { Db } from '../store.ts';

export type SessionRecord = NonNullable<Awaited<ReturnType<typeof findSession>>>;

/** Resolves a session and everything needed to build its actor. Expired and revoked ones are absent. */
export function findSession(db: Db, tokenHash: string, now: Date) {
  return db
    .selectFrom('identity.sessions as s')
    .innerJoin('identity.users as u', 'u.id', 's.userId')
    .leftJoin('identity.memberships as m', (join) =>
      join.onRef('m.userId', '=', 's.userId').onRef('m.organisationId', '=', 's.organisationId'),
    )
    .leftJoin('supply.suppliers as x', 'x.organisationId', 's.organisationId')
    .select([
      's.id as sessionId',
      's.actorKind',
      's.organisationId',
      's.expiresAt',
      'u.id as userId',
      'u.displayName',
      'm.role',
      'x.id as supplierId',
      'x.tradingName as supplierName',
      'x.status as supplierStatus',
      sql<StaffRole[]>`(select coalesce(array_agg(r.role order by r.role), '{}')
        from identity.staff_roles r where r.user_id = u.id)`.as('staffRoles'),
    ])
    .where('s.tokenHash', '=', tokenHash)
    .where('s.revokedAt', 'is', null)
    .where('s.expiresAt', '>', now)
    .executeTakeFirst();
}

export interface NewSession {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly actorKind: 'customer' | 'supplier' | 'staff';
  readonly organisationId: string | null;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export async function createSession(db: Db, session: NewSession): Promise<void> {
  await db.insertInto('identity.sessions').values(session).execute();
}

export async function revokeSession(db: Db, sessionId: string, now: Date): Promise<void> {
  await db.updateTable('identity.sessions').set({ revokedAt: now }).where('id', '=', sessionId).execute();
}

export function findUser(db: Db, userId: string) {
  return db.selectFrom('identity.users').selectAll().where('id', '=', userId).executeTakeFirst();
}

export function findUserByContact(db: Db, contact: string) {
  return db
    .selectFrom('identity.users')
    .selectAll()
    .where((eb) => eb.or([eb('email', '=', contact), eb('phone', '=', contact)]))
    .executeTakeFirst();
}

export interface NewUser {
  readonly id: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly locale: 'en' | 'ar';
  readonly isSimulated: boolean;
}

export async function createUser(db: Db, user: NewUser): Promise<void> {
  await db.insertInto('identity.users').values(user).execute();
}

export function findMembership(db: Db, userId: string) {
  return db.selectFrom('identity.memberships').selectAll().where('userId', '=', userId).executeTakeFirst();
}

export interface NewChallenge {
  readonly id: string;
  readonly contact: string;
  readonly codeHash: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export async function createChallenge(db: Db, challenge: NewChallenge): Promise<void> {
  await db.insertInto('identity.otpChallenges').values(challenge).execute();
}

export async function countChallengesSince(db: Db, contact: string, since: Date): Promise<number> {
  const row = await db
    .selectFrom('identity.otpChallenges')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('contact', '=', contact)
    .where('createdAt', '>=', since)
    .executeTakeFirstOrThrow();
  return row.count;
}

/** Counts the attempt before the code is checked, so guesses in parallel cannot exceed the limit. */
export function recordChallengeAttempt(db: Db, challengeId: string) {
  return db
    .updateTable('identity.otpChallenges')
    .set((eb) => ({ attempts: eb('attempts', '+', 1) }))
    .where('id', '=', challengeId)
    .where('consumedAt', 'is', null)
    .returningAll()
    .executeTakeFirst();
}

export async function consumeChallenge(db: Db, challengeId: string, now: Date): Promise<void> {
  await db
    .updateTable('identity.otpChallenges')
    .set({ consumedAt: now })
    .where('id', '=', challengeId)
    .execute();
}
