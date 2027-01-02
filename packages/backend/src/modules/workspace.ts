import { type Actor, requireActor, type StaffPermission, staffPermissions } from '@nutriva/auth';
import type {
  AdminOverview,
  coreEndpoints,
  Identity,
  Notification,
  SupplierOverview,
} from '@nutriva/contracts';
import { analytics, identity, offers, operations, submissions, suppliers } from '@nutriva/db';
import {
  isChannelOnByDefault,
  money,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  type OrderStatus,
  type RevisionStatus,
  type SupplierOrderStatus,
  stockFreshness,
} from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { found, notFound } from '../problem.ts';
import { audit } from '../record.ts';
import { presentConnection, presentDocuments } from './suppliers.ts';

// Identity ---------------------------------------------------------------------------------------

export async function presentIdentity(context: Context, actor: Actor): Promise<Identity> {
  const { db } = context;
  if (actor.kind === 'guest' || actor.kind === 'system') return { kind: 'guest' };
  const { userId } = actor;
  const { displayName: name } = found(await identity.findUser(db, userId), 'User');
  if (actor.kind === 'customer') return { kind: 'customer', userId, name };
  if (actor.kind === 'staff') {
    return {
      kind: 'staff',
      userId,
      name,
      roles: [...actor.roles],
      permissions: staffPermissions(actor.roles),
    };
  }
  const { id, tradingName, status } = found(await suppliers.findSupplier(db, actor.supplierId), 'Supplier');
  return { kind: 'supplier', userId, name, role: actor.role, supplier: { id, name: tradingName, status } };
}

// Overviews --------------------------------------------------------------------------------------

async function supplierOverview(context: Context): Promise<SupplierOverview> {
  const { db, now, policies } = context;
  const { supplierId } = requireActor(context.actor, 'supplier');
  const supplier = found(await suppliers.findSupplier(db, supplierId), 'Supplier');
  const work = await analytics.countSupplierWork(db, supplierId);
  const unconfirmed = (await offers.loadOffers(db, { supplierId }, null)).filter(
    (offer) =>
      offer.offerStatus === 'active' &&
      stockFreshness(offer.sourceEventAt, now, policies.freshness[offer.stockSource]) !== 'fresh',
  );
  const documents = presentDocuments(context, supplier, await suppliers.loadDocuments(db, [supplierId]));
  const unhealthy = documents.filter((document) => document.isRequired && document.health !== 'approved');
  return {
    supplier: {
      id: supplier.id,
      name: supplier.tradingName,
      status: supplier.status,
      statusReason: supplier.statusReason,
    },
    tasks: [
      { kind: 'accept_orders', count: work.acceptOrders },
      { kind: 'dispatch_orders', count: work.dispatchOrders },
      { kind: 'correct_submissions', count: work.correctSubmissions },
      { kind: 'confirm_stock', count: unconfirmed.length },
      { kind: 'renew_documents', count: unhealthy.length },
    ],
    documents,
    connection: presentConnection(supplier),
  };
}

async function adminOverview(context: Context): Promise<AdminOverview> {
  const granted = staffPermissions(requireActor(context.actor, 'staff').roles);
  const work = await analytics.countAdminWork(context.db, context.now);
  const tasks: [StaffPermission, AdminOverview['tasks'][number]][] = [
    ['review.decide', { kind: 'review_products', count: work.reviewProducts }],
    ['product.publish', { kind: 'publish_products', count: work.publishProducts }],
    ['supplier.decide', { kind: 'review_suppliers', count: work.reviewSuppliers }],
    ['order.intervene', { kind: 'resolve_exceptions', count: work.resolveExceptions }],
    ['order.intervene', { kind: 'late_acceptance', count: work.lateAcceptance }],
    ['supplier.decide', { kind: 'failing_connections', count: work.failingConnections }],
    ['demand.triage', { kind: 'product_requests', count: work.productRequests }],
    ['demand.triage', { kind: 'business_enquiries', count: work.businessEnquiries }],
  ];
  return { tasks: tasks.flatMap(([permission, task]) => (granted.includes(permission) ? [task] : [])) };
}

const startOf = (context: Context, days: number): Date =>
  new Date(context.now.getTime() - days * 24 * 60 * 60 * 1000);

// Notifications ----------------------------------------------------------------------------------

function inboxOf(actor: Actor): operations.Inbox {
  if (actor.kind === 'customer') return { userId: actor.userId };
  if (actor.kind === 'supplier') return { organisationId: actor.organisationId };
  if (actor.kind === 'staff') return { staffPermissions: staffPermissions(actor.roles) };
  return {};
}

async function listPreferences(context: Context, userId: string) {
  const saved = await operations.listPreferences(context.db, userId);
  const items = NOTIFICATION_CHANNELS.flatMap((channel) =>
    NOTIFICATION_CATEGORIES.map((category) => {
      const choice = saved.find((entry) => entry.channel === channel && entry.category === category);
      return { channel, category, isEnabled: choice?.isEnabled ?? isChannelOnByDefault(channel, category) };
    }),
  );
  return { items };
}

const signedInUser = (actor: Actor): string => {
  if (!('userId' in actor)) throw new TypeError('This endpoint is for signed-in people');
  return actor.userId;
};

type WorkspaceEndpoints = Pick<
  typeof coreEndpoints,
  | 'getIdentity'
  | 'signOut'
  | 'getSupplierOverview'
  | 'getSupplierAnalytics'
  | 'getAdminOverview'
  | 'getAdminAnalytics'
  | 'listAuditEntries'
  | 'listNotifications'
  | 'listNotificationPreferences'
  | 'updateNotificationPreference'
  | 'getEvidenceFile'
  | 'getSystemStatus'
>;

export const workspaceHandlers: HandlersOf<WorkspaceEndpoints> = {
  getIdentity: (context) => presentIdentity(context, context.actor),
  signOut: async (context) => {
    if ('sessionId' in context.actor) {
      await identity.revokeSession(context.db, context.actor.sessionId, context.now);
    }
    return { signedOut: true };
  },

  getSupplierOverview: supplierOverview,
  getAdminOverview: adminOverview,

  getSupplierAnalytics: async (context, { query: { days } }) => {
    const { supplierId } = requireActor(context.actor, 'supplier');
    const figures = await analytics.supplierFigures(context.db, supplierId, startOf(context, days));
    return {
      days,
      ordersByStatus: figures.ordersByStatus as { key: SupplierOrderStatus; count: number }[],
      orderValue: money(figures.orderValueMinor),
      topProducts: figures.topProducts,
    };
  },
  getAdminAnalytics: async (context, { query: { days } }) => {
    const figures = await analytics.adminFigures(context.db, startOf(context, days));
    return {
      days,
      ordersByStatus: figures.ordersByStatus as { key: OrderStatus; count: number }[],
      revisionsByStatus: figures.revisionsByStatus as { key: RevisionStatus; count: number }[],
      searches: figures.searches.total,
      searchesWithoutResults: figures.searches.withoutResults,
      unmetTerms: figures.unmetTerms,
    };
  },
  listAuditEntries: async (context, { query }) => {
    const page = await operations.listAudit(context.db, query);
    return {
      ...page,
      items: page.items.map(({ displayName, actorKind, occurredAt, ...entry }) => ({
        ...entry,
        actor: displayName ?? actorKind,
        occurredAt: occurredAt.toISOString(),
      })),
    };
  },

  listNotifications: async (context, { query }) => {
    const page = await operations.listInbox(context.db, inboxOf(context.actor), query);
    return {
      ...page,
      items: page.items.map((entry) => ({
        id: entry.id,
        template: entry.template as Notification['template'],
        parameters: entry.parameters as Notification['parameters'],
        category: entry.category,
        createdAt: entry.createdAt.toISOString(),
        channels: entry.channels.map(({ channel, outcome }) => ({ channel, outcome })),
      })),
    };
  },
  listNotificationPreferences: (context) => listPreferences(context, signedInUser(context.actor)),
  updateNotificationPreference: async (context, { body }) => {
    const userId = signedInUser(context.actor);
    await operations.savePreference(context.db, { userId, ...body, changedAt: context.now });
    // Consent needs a trace of who changed it and when.
    await audit(context, {
      action: 'notification_preference.changed',
      entityType: 'user',
      entityId: userId,
      after: body,
    });
    return listPreferences(context, userId);
  },

  getEvidenceFile: async (context, { params }) => {
    const { actor, db, providers } = context;
    const evidence = found(await submissions.findEvidence(db, params.id), 'Evidence');
    const mayRead =
      (actor.kind === 'supplier' && actor.supplierId === evidence.supplierId) ||
      (actor.kind === 'staff' && staffPermissions(actor.roles).includes('review.read'));
    if (!mayRead) throw notFound('Evidence');
    return providers.evidence.read(evidence.storageKey);
  },

  getSystemStatus: async (context) => ({
    mode: context.mode,
    revision: await operations.readRevision(context.db),
    now: context.now.toISOString(),
  }),
};
