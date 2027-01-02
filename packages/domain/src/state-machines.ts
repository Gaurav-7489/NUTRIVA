import type { RevisionStatus, StorageClass, SupplierOrderStatus, SupplierStatus } from './vocabulary.ts';

export interface TransitionRule<State extends string, Actor extends string, Evidence extends string> {
  readonly from: State;
  readonly to: State;
  readonly by: readonly Actor[];
  readonly requires?: readonly Evidence[];
}

export type TransitionCheck<Evidence extends string> =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: 'INVALID_TRANSITION' }
  | { readonly allowed: false; readonly code: 'ACTOR_NOT_PERMITTED' }
  | { readonly allowed: false; readonly code: 'EVIDENCE_REQUIRED'; readonly missing: readonly Evidence[] };

export interface TransitionRequest<State extends string, Actor extends string, Evidence extends string> {
  readonly from: State;
  readonly to: State;
  readonly actor: Actor;
  readonly evidence?: readonly Evidence[];
}

export function checkTransition<State extends string, Actor extends string, Evidence extends string>(
  rules: readonly TransitionRule<State, Actor, Evidence>[],
  request: TransitionRequest<State, Actor, Evidence>,
): TransitionCheck<Evidence> {
  const rule = rules.find((entry) => entry.from === request.from && entry.to === request.to);
  if (!rule) return { allowed: false, code: 'INVALID_TRANSITION' };
  if (!rule.by.includes(request.actor)) return { allowed: false, code: 'ACTOR_NOT_PERMITTED' };
  const missing = (rule.requires ?? []).filter((item) => !request.evidence?.includes(item));
  if (missing.length > 0) return { allowed: false, code: 'EVIDENCE_REQUIRED', missing };
  return { allowed: true };
}

/** What this actor may do next. Screens use it to show only actions that will work. */
export function availableTransitions<State extends string, Actor extends string, Evidence extends string>(
  rules: readonly TransitionRule<State, Actor, Evidence>[],
  from: State,
  actor: Actor,
): { to: State; requires: readonly Evidence[] }[] {
  return rules
    .filter((rule) => rule.from === from && rule.by.includes(actor))
    .map((rule) => ({ to: rule.to, requires: rule.requires ?? [] }));
}

// Supplier orders ------------------------------------------------------------------------------

export const ORDER_ACTORS = ['supplier', 'operations', 'customer', 'system'] as const;
export type OrderActor = (typeof ORDER_ACTORS)[number];
export const ORDER_EVIDENCE = ['reason', 'tracking_reference', 'dispatch_temperature'] as const;
export type OrderEvidence = (typeof ORDER_EVIDENCE)[number];
type OrderRule = TransitionRule<SupplierOrderStatus, OrderActor, OrderEvidence>;

const SUPPLIER_ORDER_RULES: readonly OrderRule[] = [
  { from: 'awaiting_acceptance', to: 'accepted', by: ['supplier'] },
  { from: 'awaiting_acceptance', to: 'rejected', by: ['supplier'], requires: ['reason'] },
  { from: 'awaiting_acceptance', to: 'cancelled', by: ['operations', 'system'], requires: ['reason'] },
  { from: 'accepted', to: 'preparing', by: ['supplier'] },
  { from: 'accepted', to: 'cancelled', by: ['supplier', 'operations'], requires: ['reason'] },
  { from: 'preparing', to: 'packed', by: ['supplier'] },
  { from: 'preparing', to: 'cancelled', by: ['supplier', 'operations'], requires: ['reason'] },
  { from: 'packed', to: 'dispatched', by: ['supplier'], requires: ['tracking_reference'] },
  { from: 'packed', to: 'cancelled', by: ['operations'], requires: ['reason'] },
  { from: 'dispatched', to: 'delivered', by: ['supplier', 'operations'] },
  { from: 'dispatched', to: 'delivery_failed', by: ['supplier', 'operations'], requires: ['reason'] },
  { from: 'delivery_failed', to: 'dispatched', by: ['supplier'], requires: ['tracking_reference'] },
  { from: 'delivery_failed', to: 'cancelled', by: ['operations'], requires: ['reason'] },
  { from: 'delivered', to: 'completed', by: ['customer', 'operations', 'system'] },
];

/** Chilled and frozen goods cannot leave without a recorded dispatch temperature. */
export function supplierOrderRules(lane: StorageClass): readonly OrderRule[] {
  if (lane === 'ambient') return SUPPLIER_ORDER_RULES;
  return SUPPLIER_ORDER_RULES.map((rule) =>
    rule.to === 'dispatched'
      ? { ...rule, requires: [...(rule.requires ?? []), 'dispatch_temperature'] }
      : rule,
  );
}

// Product revisions ----------------------------------------------------------------------------

export const REVISION_ACTORS = ['supplier', 'reviewer', 'system'] as const;
export type RevisionActor = (typeof REVISION_ACTORS)[number];

export const REVISION_RULES: readonly TransitionRule<RevisionStatus, RevisionActor, 'reason'>[] = [
  { from: 'draft', to: 'submitted', by: ['supplier'] },
  { from: 'draft', to: 'archived', by: ['supplier'] },
  { from: 'submitted', to: 'in_review', by: ['reviewer'] },
  { from: 'resubmitted', to: 'in_review', by: ['reviewer'] },
  { from: 'in_review', to: 'correction_required', by: ['reviewer'], requires: ['reason'] },
  { from: 'in_review', to: 'rejected', by: ['reviewer'], requires: ['reason'] },
  { from: 'in_review', to: 'approved', by: ['reviewer'] },
  { from: 'correction_required', to: 'resubmitted', by: ['supplier'] },
  { from: 'correction_required', to: 'archived', by: ['supplier'] },
  { from: 'approved', to: 'published', by: ['reviewer'] },
  { from: 'published', to: 'suspended', by: ['reviewer', 'system'], requires: ['reason'] },
  // A newer published revision replaces the old one. Nobody archives a live revision directly.
  { from: 'published', to: 'archived', by: ['system'] },
  // A suspended revision never comes back. Its replacement goes through the whole review again.
  { from: 'suspended', to: 'archived', by: ['reviewer', 'system'] },
];

/** States in which the supplier may still change the content. */
export const EDITABLE_REVISION_STATUSES = [
  'draft',
  'correction_required',
] as const satisfies readonly RevisionStatus[];

export function isRevisionEditable(status: RevisionStatus): boolean {
  return (EDITABLE_REVISION_STATUSES as readonly RevisionStatus[]).includes(status);
}

// Supplier onboarding --------------------------------------------------------------------------

export const ONBOARDING_ACTORS = ['supplier', 'operations', 'system'] as const;
export type OnboardingActor = (typeof ONBOARDING_ACTORS)[number];

export const SUPPLIER_RULES: readonly TransitionRule<SupplierStatus, OnboardingActor, 'reason'>[] = [
  { from: 'documentation_pending', to: 'submitted', by: ['supplier'] },
  { from: 'submitted', to: 'in_review', by: ['operations'] },
  { from: 'in_review', to: 'approved', by: ['operations'] },
  { from: 'in_review', to: 'correction_required', by: ['operations'], requires: ['reason'] },
  { from: 'in_review', to: 'rejected', by: ['operations'], requires: ['reason'] },
  { from: 'correction_required', to: 'submitted', by: ['supplier'] },
  { from: 'approved', to: 'active', by: ['operations'] },
  { from: 'active', to: 'suspended', by: ['operations', 'system'], requires: ['reason'] },
  { from: 'suspended', to: 'active', by: ['operations'], requires: ['reason'] },
];
