import type { OrganisationRole, StaffRole } from '@nutriva/domain';

/**
 * Who is making a request. The server builds this from the session. Nothing in a request body,
 * query string or header can set a user, an organisation or a role.
 */
export type Actor = GuestActor | CustomerActor | SupplierActor | StaffActor | SystemActor;

export interface GuestActor {
  readonly kind: 'guest';
}
interface SignedInActor {
  readonly userId: string;
  readonly sessionId: string;
}
export interface CustomerActor extends SignedInActor {
  readonly kind: 'customer';
}
export interface SupplierActor extends SignedInActor {
  readonly kind: 'supplier';
  readonly organisationId: string;
  readonly supplierId: string;
  readonly role: OrganisationRole;
}
export interface StaffActor extends SignedInActor {
  readonly kind: 'staff';
  readonly roles: readonly StaffRole[];
}
/** Scheduled work. It has no session and is never built from an HTTP request. */
export interface SystemActor {
  readonly kind: 'system';
  readonly job: string;
}

export type ActorKind = Actor['kind'];
export type ActorOf<Kind extends ActorKind> = Extract<Actor, { kind: Kind }>;

export const GUEST: GuestActor = { kind: 'guest' };
