import { describe, expect, it } from 'vitest';
import {
  availableTransitions,
  checkTransition,
  isRevisionEditable,
  ORDER_ACTORS,
  projectOrderStatus,
  REVISION_RULES,
  REVISION_STATUSES,
  refundDueMinor,
  SUPPLIER_ORDER_STATUSES,
  SUPPLIER_RULES,
  SUPPLIER_STATUSES,
  type SupplierOrderStatus,
  supplierOrderRules,
} from '../src/index.ts';

describe('supplier order transitions (ORD-01)', () => {
  const ambient = supplierOrderRules('ambient');

  it('walks the normal path', () => {
    const path: [SupplierOrderStatus, SupplierOrderStatus][] = [
      ['awaiting_acceptance', 'accepted'],
      ['accepted', 'preparing'],
      ['preparing', 'packed'],
      ['packed', 'dispatched'],
      ['dispatched', 'delivered'],
    ];
    for (const [from, to] of path) {
      expect(
        checkTransition(ambient, { from, to, actor: 'supplier', evidence: ['tracking_reference'] }),
      ).toEqual({ allowed: true });
    }
  });

  it('allows only the transitions in the table', () => {
    const permitted = new Set(ambient.map((rule) => `${rule.from}>${rule.to}`));
    for (const from of SUPPLIER_ORDER_STATUSES) {
      for (const to of SUPPLIER_ORDER_STATUSES) {
        const evidence = ['reason', 'tracking_reference', 'dispatch_temperature'] as const;
        const outcomes = ORDER_ACTORS.map(
          (actor) => checkTransition(ambient, { from, to, actor, evidence }).allowed,
        );
        expect(outcomes.some(Boolean), `${from} to ${to}`).toBe(permitted.has(`${from}>${to}`));
      }
    }
  });

  it('refuses to skip steps, go back or act for someone else', () => {
    expect(checkTransition(ambient, { from: 'accepted', to: 'dispatched', actor: 'supplier' })).toMatchObject(
      { code: 'INVALID_TRANSITION' },
    );
    expect(
      checkTransition(ambient, { from: 'delivered', to: 'dispatched', actor: 'operations' }),
    ).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(
      checkTransition(ambient, { from: 'awaiting_acceptance', to: 'accepted', actor: 'customer' }),
    ).toMatchObject({ code: 'ACTOR_NOT_PERMITTED' });
    expect(
      checkTransition(ambient, { from: 'awaiting_acceptance', to: 'rejected', actor: 'supplier' }),
    ).toEqual({
      allowed: false,
      code: 'EVIDENCE_REQUIRED',
      missing: ['reason'],
    });
  });

  it('needs a recorded temperature before cold goods leave', () => {
    const request = {
      from: 'packed',
      to: 'dispatched',
      actor: 'supplier',
      evidence: ['tracking_reference'],
    } as const;
    expect(checkTransition(ambient, request).allowed).toBe(true);
    for (const lane of ['chilled', 'frozen'] as const) {
      expect(checkTransition(supplierOrderRules(lane), request)).toMatchObject({
        missing: ['dispatch_temperature'],
      });
    }
  });
});

describe('product revision transitions (CAT-01, SUP-01)', () => {
  it('never lets a supplier approve, publish or reject', () => {
    for (const from of REVISION_STATUSES) {
      const targets = availableTransitions(REVISION_RULES, from, 'supplier').map((entry) => entry.to);
      expect(targets).not.toContain('approved');
      expect(targets).not.toContain('published');
      expect(targets).not.toContain('rejected');
    }
  });

  it('publishes only from approved', () => {
    expect(REVISION_RULES.filter((rule) => rule.to === 'published').map((rule) => rule.from)).toEqual([
      'approved',
    ]);
  });

  it('never brings a suspended revision back to shoppers', () => {
    expect(REVISION_RULES.filter((rule) => rule.from === 'suspended').map((rule) => rule.to)).toEqual([
      'archived',
    ]);
  });

  it('freezes content once it is submitted', () => {
    expect(REVISION_STATUSES.filter(isRevisionEditable)).toEqual(['draft', 'correction_required']);
  });
});

describe('supplier onboarding', () => {
  it('reaches active only through an approval by operations', () => {
    const intoActive = SUPPLIER_RULES.filter((rule) => rule.to === 'active');
    expect(intoActive.map((rule) => rule.from).sort()).toEqual(['approved', 'suspended']);
    expect(intoActive.every((rule) => rule.by.length === 1 && rule.by[0] === 'operations')).toBe(true);
  });

  it('can reach every status from the start', () => {
    const reached = new Set(['documentation_pending']);
    for (const _ of SUPPLIER_STATUSES) {
      for (const rule of SUPPLIER_RULES) if (reached.has(rule.from)) reached.add(rule.to);
    }
    expect([...reached].sort()).toEqual([...SUPPLIER_STATUSES].sort());
  });
});

describe('parent order projection (ORD-01, CHK-02)', () => {
  it.each([
    ['placed', ['awaiting_acceptance', 'awaiting_acceptance']],
    ['in_progress', ['accepted', 'awaiting_acceptance']],
    ['in_progress', ['dispatched', 'packed']],
    ['in_progress', ['delivery_failed']],
    ['partially_delivered', ['delivered', 'dispatched']],
    ['delivered', ['delivered', 'completed']],
    ['completed', ['completed', 'completed']],
    ['cancelled', ['rejected', 'cancelled']],
    // A rejected part leaves the rest of the order standing on its own.
    ['delivered', ['delivered', 'rejected']],
    ['placed', ['awaiting_acceptance', 'rejected']],
  ] as [string, SupplierOrderStatus[]][])('is %s for %j', (expected, children) => {
    expect(projectOrderStatus(children)).toBe(expected);
  });

  it('owes back only the parts that will never arrive', () => {
    expect(
      refundDueMinor([
        { status: 'rejected', totalMinor: 4_500 },
        { status: 'delivered', totalMinor: 9_000 },
        { status: 'cancelled', totalMinor: 1_000 },
        { status: 'delivery_failed', totalMinor: 7_000 },
      ]),
    ).toBe(5_500);
  });
});
