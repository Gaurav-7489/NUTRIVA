import { type Actor, GUEST } from '@nutriva/auth';
import { capabilitiesFor } from '@nutriva/config';
import { type Db, identity, sha256 } from '@nutriva/db';
import type { RuntimeMode } from '@nutriva/domain';

export const DEMO_TOKEN_PREFIX = 'demo';

/**
 * Turns a bearer token into an actor. An unknown, expired or revoked token is simply a guest, so
 * public pages keep working after a session ends and protected ones ask for a new sign-in.
 */
export async function resolveActor(
  db: Db,
  mode: RuntimeMode,
  token: string | null,
  now: Date,
): Promise<Actor> {
  if (!token) return GUEST;
  // A demo token opens nothing anywhere else, even if its hash were copied into another database.
  if (token.startsWith(`${DEMO_TOKEN_PREFIX}_`) && !capabilitiesFor(mode).demoIdentity) return GUEST;
  const session = await identity.findSession(db, sha256(token), now);
  if (!session) return GUEST;
  const { sessionId, userId } = session;

  if (session.actorKind === 'customer') return { kind: 'customer', userId, sessionId };
  if (session.actorKind === 'staff') {
    return session.staffRoles.length > 0
      ? { kind: 'staff', userId, sessionId, roles: session.staffRoles }
      : GUEST;
  }
  const { organisationId, supplierId, role } = session;
  return organisationId && supplierId && role
    ? { kind: 'supplier', userId, sessionId, organisationId, supplierId, role }
    : GUEST;
}
