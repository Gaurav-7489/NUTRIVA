import type { STAFF_ROLES } from '@nutriva/domain';
import { describe, expect, it } from 'vitest';
import {
  type Actor,
  AuthorisationError,
  decideAccess,
  GUEST,
  permissionMatrix,
  requireActor,
  STAFF_PERMISSIONS,
  staffPermissions,
} from '../src/index.ts';

const session = { userId: 'u1', sessionId: 's1' };
const customer: Actor = { kind: 'customer', ...session };
const supplier: Actor = {
  kind: 'supplier',
  ...session,
  organisationId: 'o1',
  supplierId: 'x1',
  role: 'owner',
};
const staff = (...roles: Extract<Actor, { kind: 'staff' }>['roles']): Actor => ({
  kind: 'staff',
  ...session,
  roles,
});
const system: Actor = { kind: 'system', job: 'test' };

describe('access rules (SEC-01)', () => {
  it('asks a guest to sign in and tells everyone else no', () => {
    expect(decideAccess(GUEST, { kind: 'customer' })).toBe('sign_in_required');
    expect(decideAccess(supplier, { kind: 'customer' })).toBe('forbidden');
    expect(decideAccess(customer, { kind: 'supplier' })).toBe('forbidden');
    expect(decideAccess(customer, { kind: 'staff', permission: 'order.read' })).toBe('forbidden');
    expect(decideAccess(staff('super_admin'), { kind: 'supplier' })).toBe('forbidden');
    expect(decideAccess(system, { kind: 'staff', permission: 'order.read' })).toBe('forbidden');
  });

  it('lets anyone use public endpoints', () => {
    for (const actor of [GUEST, customer, supplier, staff('analyst')]) {
      expect(decideAccess(actor, { kind: 'public' })).toBe('allowed');
    }
  });

  it('separates the duties named in the specification', () => {
    const can = (role: (typeof STAFF_ROLES)[number]) => staffPermissions([role]);
    expect(can('reviewer')).not.toContain('supplier.decide');
    expect(can('reviewer')).not.toContain('order.read');
    expect(can('operations')).not.toContain('review.decide');
    expect(can('operations')).not.toContain('product.publish');
    expect(can('support')).not.toContain('order.intervene');
    expect(can('analyst')).not.toContain('order.read');
    expect(can('analyst')).not.toContain('enquiry.read');
  });

  it('keeps the audit log for the privileged role', () => {
    expect(
      permissionMatrix()
        .filter((row) => row.permissions.includes('audit.read'))
        .map((row) => row.role),
    ).toEqual(['super_admin']);
  });

  it('gives every permission to at least one role, and none to a person without a role', () => {
    const granted = new Set(permissionMatrix().flatMap((row) => row.permissions));
    expect([...granted].sort()).toEqual([...STAFF_PERMISSIONS].sort());
    expect(staffPermissions([])).toEqual([]);
  });

  it('adds up the permissions of several roles', () => {
    expect(staffPermissions(['reviewer', 'operations'])).toEqual(
      STAFF_PERMISSIONS.filter(
        (entry) =>
          staffPermissions(['reviewer']).includes(entry) || staffPermissions(['operations']).includes(entry),
      ),
    );
  });

  it('narrows an actor or fails loudly', () => {
    expect(requireActor(supplier, 'supplier').supplierId).toBe('x1');
    expect(() => requireActor(customer, 'supplier')).toThrow(AuthorisationError);
  });
});
