import { STAFF_ROLES, type StaffRole } from '@nutriva/domain';
import type { Actor, ActorKind } from './actor.ts';

export const STAFF_PERMISSIONS = [
  'overview.read',
  'review.read',
  'review.decide',
  'product.publish',
  'product.suspend',
  'supplier.read',
  'supplier.decide',
  'order.read',
  'order.intervene',
  'demand.read',
  'enquiry.read',
  'demand.triage',
  'analytics.read',
  'audit.read',
] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

/** Least privilege. A role that is not listed for an action cannot do it. */
const ROLE_PERMISSIONS: Readonly<Record<StaffRole, readonly StaffPermission[]>> = {
  reviewer: ['overview.read', 'review.read', 'review.decide', 'product.publish', 'product.suspend'],
  operations: [
    'overview.read',
    'supplier.read',
    'supplier.decide',
    'order.read',
    'order.intervene',
    'demand.read',
    'enquiry.read',
    'demand.triage',
  ],
  support: ['overview.read', 'order.read'],
  finance: ['overview.read', 'order.read'],
  analyst: ['overview.read', 'analytics.read', 'demand.read'],
  super_admin: STAFF_PERMISSIONS,
};

export function staffPermissions(roles: readonly StaffRole[]): StaffPermission[] {
  return STAFF_PERMISSIONS.filter((permission) =>
    roles.some((role) => ROLE_PERMISSIONS[role].includes(permission)),
  );
}

/** Who may call an endpoint. Ownership of the record itself is checked where the record is loaded. */
export type AccessRule =
  | { readonly kind: 'public' }
  | { readonly kind: 'signed_in' }
  | { readonly kind: 'customer' }
  | { readonly kind: 'supplier' }
  | { readonly kind: 'staff'; readonly permission: StaffPermission };

export type AccessDecision = 'allowed' | 'sign_in_required' | 'forbidden';

export function decideAccess(actor: Actor, rule: AccessRule): AccessDecision {
  if (rule.kind === 'public') return 'allowed';
  if (actor.kind === 'guest') return 'sign_in_required';
  if (rule.kind === 'signed_in') return 'allowed';
  if (rule.kind !== actor.kind) return 'forbidden';
  if (rule.kind === 'staff' && actor.kind === 'staff') {
    return staffPermissions(actor.roles).includes(rule.permission) ? 'allowed' : 'forbidden';
  }
  return 'allowed';
}

/** Every combination, for documentation and for tests that walk the whole matrix. */
export function permissionMatrix(): { role: StaffRole; permissions: StaffPermission[] }[] {
  return STAFF_ROLES.map((role) => ({ role, permissions: staffPermissions([role]) }));
}

export class AuthorisationError extends Error {
  override readonly name = 'AuthorisationError';
}

/** Narrows the actor inside a use case. A failure here means a route was registered wrongly. */
export function requireActor<Kind extends ActorKind>(
  actor: Actor,
  kind: Kind,
): Extract<Actor, { kind: Kind }> {
  if (actor.kind !== kind) throw new AuthorisationError(`Expected a ${kind} actor, received ${actor.kind}`);
  return actor as Extract<Actor, { kind: Kind }>;
}
