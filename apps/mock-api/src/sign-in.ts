import { randomInt } from 'node:crypto';
import {
  audit,
  type Context,
  claimGuestCart,
  DEMO_TOKEN_PREFIX,
  found,
  type HandlersOf,
  Problem,
  presentIdentity,
  resolveActor,
} from '@nutriva/backend';
import { isFictionalEmail, isFictionalPhone } from '@nutriva/config';
import type { demoEndpoints, Session } from '@nutriva/contracts';
import { identity, newToken, sha256 } from '@nutriva/db';
import { idOf, PEOPLE, PERSONAS, type Words } from '@nutriva/test-fixtures';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const SESSION_HOURS = 12;
const CODE_MINUTES = 10;
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export const inLocale = ({ locale }: Context, [en, ar]: Words): string => (locale === 'ar' ? ar : en);

const ACTOR_KIND = { storefront: 'customer', supplier: 'supplier', admin: 'staff' } as const;
type ActorKind = (typeof ACTOR_KIND)[keyof typeof ACTOR_KIND];

async function startSession(context: Context, userId: string, actorKind: ActorKind): Promise<Session> {
  const { db, mode, now, actor } = context;
  // The browser is about to forget its old token, so that token must stop working too.
  if ('sessionId' in actor) await identity.revokeSession(db, actor.sessionId, now);
  const token = newToken(DEMO_TOKEN_PREFIX);
  const expiresAt = new Date(now.getTime() + SESSION_HOURS * HOUR_MS);
  const membership = actorKind === 'supplier' ? await identity.findMembership(db, userId) : undefined;
  await identity.createSession(db, {
    id: context.newId(),
    userId,
    tokenHash: sha256(token),
    actorKind,
    organisationId: membership?.organisationId ?? null,
    createdAt: now,
    expiresAt,
  });
  if (actorKind === 'customer') await claimGuestCart(context, userId);
  const signedIn = await resolveActor(db, mode, token, now);
  return { token, expiresAt: expiresAt.toISOString(), identity: await presentIdentity(context, signedIn) };
}

/** `050 000 0101` and `00971 50 000 0101` are the same number as `+971500000101`. */
function normaliseContact(contact: string): string {
  if (contact.includes('@')) return contact.toLowerCase();
  const digits = contact.replace(/[\s().-]/g, '');
  return digits.replace(/^00/, '+').replace(/^0(?=\d{9}$)/, '+971');
}

const hashCode = (challengeId: string, code: string): string => sha256(`${challengeId}:${code}`);

async function findOrCreateCustomer(context: Context, contact: string): Promise<string> {
  const known = await identity.findUserByContact(context.db, contact);
  if (known) return known.id;
  const id = context.newId();
  const isEmail = contact.includes('@');
  await identity.createUser(context.db, {
    id,
    displayName: context.locale === 'ar' ? 'عميل تجريبي' : 'Demo customer',
    email: isEmail ? contact : null,
    phone: isEmail ? null : contact,
    locale: context.locale,
    isSimulated: true,
  });
  await audit(context, { action: 'identity.customer_created', entityType: 'user', entityId: id });
  return id;
}

type SignInEndpoints = Pick<
  typeof demoEndpoints,
  'listPersonas' | 'signInAsPersona' | 'requestOtp' | 'confirmOtp'
>;

/**
 * Sign-in without proof of identity. None of this protects anything: it lets one person show
 * every role. Real authentication replaces this file in Stage 07.
 */
export const signInHandlers: HandlersOf<SignInEndpoints> = {
  listPersonas: async (context) => ({
    items: PERSONAS.map(({ id, app, description }) => ({
      id,
      app,
      name: PEOPLE.find((person) => person.key === id)?.name ?? id,
      description: inLocale(context, description),
    })),
  }),

  signInAsPersona: async (context, { body }) => {
    const { id, app } = found(
      PERSONAS.find((persona) => persona.id === body.personaId),
      'Persona',
    );
    return startSession(context, idOf.user(id), ACTOR_KIND[app]);
  },

  requestOtp: async (context, { body }) => {
    const { db, now } = context;
    const contact = normaliseContact(body.contact);
    if (!isFictionalEmail(contact) && !isFictionalPhone(contact)) {
      const message = 'In the demo, use an address that ends in @example.com or a number like 050 000 0101';
      throw new Problem('DEMO_CONTACT_REQUIRED', message, { fieldErrors: { contact: [message] } });
    }
    const recent = await identity.countChallengesSince(db, contact, new Date(now.getTime() - HOUR_MS));
    if (recent >= MAX_CODES_PER_HOUR) {
      throw new Problem('TOO_MANY_ATTEMPTS', `At most ${MAX_CODES_PER_HOUR} codes an hour for one contact`);
    }
    const id = context.newId();
    const demoCode = String(randomInt(1_000_000)).padStart(6, '0');
    const expiresAt = new Date(now.getTime() + CODE_MINUTES * MINUTE_MS);
    await identity.createChallenge(db, {
      id,
      contact,
      codeHash: hashCode(id, demoCode),
      createdAt: now,
      expiresAt,
    });
    return { challengeId: id, expiresAt: expiresAt.toISOString(), demoCode };
  },

  confirmOtp: async (context, { body: { challengeId, code } }) => {
    const { db, now } = context;
    // These problems are returned, not thrown, so the attempt stays counted.
    const challenge = await identity.recordChallengeAttempt(db, challengeId);
    if (!challenge || challenge.expiresAt <= now) {
      return new Problem('CODE_INCORRECT', 'This code has expired or was already used');
    }
    if (challenge.attempts > MAX_ATTEMPTS) {
      return new Problem('TOO_MANY_ATTEMPTS', 'Ask for a new code');
    }
    if (challenge.codeHash !== hashCode(challengeId, code)) {
      return new Problem('CODE_INCORRECT', 'That code is not correct');
    }
    await identity.consumeChallenge(db, challengeId, now);
    return startSession(context, await findOrCreateCustomer(context, challenge.contact), 'customer');
  },
};
