import { requireActor, staffPermissions } from '@nutriva/auth';
import { capabilitiesFor, isFictionalEmail } from '@nutriva/config';
import type { coreEndpoints, SupplierDetail, SupplierOverview } from '@nutriva/contracts';
import { suppliers } from '@nutriva/db';
import {
  availableTransitions,
  checkTransition,
  type DocumentKind,
  documentHealth,
  marketDate,
  outstandingDocuments,
  requiredDocuments,
  type StorageClass,
  SUPPLIER_RULES,
  type SupplierOrigin,
  type SupplierStatus,
  slugify,
} from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { found, invalidField, Problem, staleVersion } from '../problem.ts';
import { audit, emit } from '../record.ts';

type Documents = Awaited<ReturnType<typeof suppliers.loadDocuments>>;

// Presenting -------------------------------------------------------------------------------------

/** Every document this supplier needs or has sent, including the ones that are still missing. */
export function presentDocuments(
  context: Context,
  supplier: { id: string; lanes: readonly StorageClass[] },
  documents: Documents,
): SupplierDetail['documents'] {
  const today = marketDate(context.now);
  const held = documents.get(supplier.id) ?? [];
  const required = requiredDocuments(supplier.lanes);
  const kinds = [...new Set<DocumentKind>([...required, ...held.map((document) => document.kind)])];
  return kinds.map((kind) => {
    const document = held.find((entry) => entry.kind === kind);
    return {
      kind,
      health: document ? documentHealth(document, today, context.policies.documentWarningDays) : 'missing',
      isRequired: required.includes(kind),
      expiresOn: document?.expiresOn ?? null,
      reason: document?.reason ?? null,
    };
  });
}

export const presentConnection = (
  supplier: Pick<
    suppliers.SupplierRecord,
    'connectionKind' | 'connectionStatus' | 'lastSuccessAt' | 'lastError'
  >,
): SupplierOverview['connection'] =>
  supplier.connectionKind && supplier.connectionStatus
    ? {
        kind: supplier.connectionKind,
        status: supplier.connectionStatus,
        lastSuccessAt: supplier.lastSuccessAt?.toISOString() ?? null,
        lastError: supplier.lastError,
      }
    : null;

function presentSupplier(
  context: Context,
  supplier: suppliers.SupplierRecord,
  documents: Documents,
): SupplierDetail {
  const held = documents.get(supplier.id) ?? [];
  const mayDecide = staffPermissions(requireActor(context.actor, 'staff').roles).includes('supplier.decide');
  return {
    id: supplier.id,
    version: supplier.version,
    name: supplier.tradingName,
    legalName: supplier.legalName,
    contactEmail: supplier.contactEmail,
    summary: supplier.summary,
    status: supplier.status,
    statusReason: supplier.statusReason,
    origin: supplier.origin,
    lanes: supplier.lanes,
    requestedCategories: supplier.requestedCategories as SupplierDetail['requestedCategories'],
    documentsOutstanding: outstandingDocuments(held, supplier.lanes, marketDate(context.now)).length,
    documents: presentDocuments(context, supplier, documents),
    connection: presentConnection(supplier),
    activeOffers: supplier.activeOffers,
    updatedAt: supplier.updatedAt.toISOString(),
    actions: mayDecide
      ? availableTransitions(SUPPLIER_RULES, supplier.status, 'operations').map(({ to, requires }) => ({
          to,
          requiresReason: requires.includes('reason'),
        }))
      : [],
    isSimulated: supplier.isSimulated,
  };
}

async function loadSupplier(context: Context, supplierId: string): Promise<SupplierDetail> {
  const supplier = found(await suppliers.findSupplier(context.db, supplierId), 'Supplier');
  return presentSupplier(context, supplier, await suppliers.loadDocuments(context.db, [supplierId]));
}

// Joining ----------------------------------------------------------------------------------------

/** The demo holds no personal data, so it accepts only addresses that cannot belong to anyone. */
export function requireFictionalEmail({ mode }: Context, email: string): void {
  if (capabilitiesFor(mode).demoIdentity && !isFictionalEmail(email)) {
    throw new Problem('DEMO_CONTACT_REQUIRED', 'In the demo, use an address that ends in @example.com', {
      fieldErrors: { contactEmail: ['Use an address that ends in @example.com'] },
    });
  }
}

interface Application {
  readonly legalName: string;
  readonly tradingName: string;
  readonly contactEmail: string;
  readonly categories: string[];
  readonly lanes: StorageClass[];
  readonly summary?: string | undefined;
}

async function openRecord(context: Context, application: Application, origin: SupplierOrigin) {
  const { db, now, mode } = context;
  requireFictionalEmail(context, application.contactEmail);
  if (await suppliers.findOpenSupplierByEmail(db, application.contactEmail)) {
    throw new Problem('ALREADY_EXISTS', 'There is already an application with this address', {
      fieldErrors: { contactEmail: ['There is already an application with this address'] },
    });
  }
  const supplierId = context.newId();
  const organisationId = context.newId();
  const status: SupplierStatus = origin === 'application' ? 'submitted' : 'documentation_pending';
  const { legalName, tradingName, contactEmail, lanes, categories, summary } = application;
  await suppliers.createSupplier(db, {
    id: supplierId,
    organisationId,
    slug: `${slugify(tradingName) || 'supplier'}-${supplierId.slice(-6)}`,
    legalName,
    tradingName,
    contactEmail,
    summary: summary || null,
    origin,
    status,
    lanes: [...new Set(lanes)],
    requestedCategories: [...new Set(categories)],
    isSimulated: mode === 'demo',
    createdAt: now,
    updatedAt: now,
  });
  await audit(context, {
    action: `supplier.${origin}`,
    entityType: 'supplier',
    entityId: supplierId,
    after: { status },
  });
  if (origin === 'application') {
    const subject = { id: supplierId, version: 1, tenantId: organisationId };
    await emit(context, 'SupplierSubmitted', subject, { supplierId, name: tradingName });
  }
  return { supplierId, status };
}

// Deciding ---------------------------------------------------------------------------------------

/** Nobody trades before every document their temperature lanes need has been approved. */
const NEEDS_DOCUMENTS: readonly SupplierStatus[] = ['approved', 'active'];

type SupplierEndpoints = Pick<
  typeof coreEndpoints,
  'applyAsSupplier' | 'inviteSupplier' | 'listSuppliers' | 'getSupplier' | 'decideSupplier'
>;

export const supplierHandlers: HandlersOf<SupplierEndpoints> = {
  applyAsSupplier: (context, { body }) => openRecord(context, body, 'application'),
  inviteSupplier: (context, { body }) => openRecord(context, body, 'invitation'),

  listSuppliers: async (context, { query }) => {
    const records = await suppliers.listSuppliers(context.db, query.status);
    const documents = await suppliers.loadDocuments(
      context.db,
      records.map((record) => record.id),
    );
    return { items: records.map((record) => presentSupplier(context, record, documents)) };
  },
  getSupplier: (context, { params }) => loadSupplier(context, params.id),

  decideSupplier: async (context, { params, body }) => {
    const { db, now } = context;
    const { userId } = requireActor(context.actor, 'staff');
    const { nextStatus, reason, expectedVersion } = body;
    const supplier = found(await suppliers.findSupplier(db, params.id), 'Supplier');
    if (supplier.version !== expectedVersion) throw staleVersion('The supplier');

    for (const { kind, status, expiresOn = null, reason: why = null } of body.documents) {
      if (status === 'rejected' && !why) throw invalidField('documents', `Say why the ${kind} was rejected`);
      await suppliers.decideDocument(db, {
        id: context.newId(),
        supplierId: supplier.id,
        kind,
        status,
        expiresOn,
        reason: why,
        reviewedBy: userId,
        reviewedAt: now,
      });
      await audit(context, {
        action: `supplier_document.${status}`,
        entityType: 'supplier',
        entityId: supplier.id,
        reason: why,
        after: { kind, expiresOn },
      });
    }

    const isMoving = nextStatus !== supplier.status;
    if (!isMoving && body.documents.length === 0) throw invalidField('nextStatus', 'Nothing would change');
    if (isMoving) {
      const check = checkTransition(SUPPLIER_RULES, {
        from: supplier.status,
        to: nextStatus,
        actor: 'operations',
        evidence: reason ? ['reason'] : [],
      });
      if (!check.allowed && check.code === 'EVIDENCE_REQUIRED') {
        throw new Problem('EVIDENCE_REQUIRED', 'Give the supplier a reason', {
          details: { missing: ['reason'] },
        });
      }
      if (!check.allowed) {
        throw new Problem(
          'INVALID_TRANSITION',
          `A supplier cannot go from ${supplier.status} to ${nextStatus}`,
        );
      }
      if (NEEDS_DOCUMENTS.includes(nextStatus)) {
        const held = (await suppliers.loadDocuments(db, [supplier.id])).get(supplier.id) ?? [];
        const missing = outstandingDocuments(held, supplier.lanes, marketDate(now));
        if (missing.length > 0) {
          throw new Problem('EVIDENCE_REQUIRED', `Still outstanding: ${missing.join(', ')}`, {
            details: { missing },
          });
        }
      }
    }
    const statusReason = isMoving ? (reason ?? null) : supplier.statusReason;
    const change = { id: supplier.id, expectedVersion, status: nextStatus, reason: statusReason, now };
    if (!(await suppliers.setSupplierStatus(db, change))) throw staleVersion('The supplier');
    if (isMoving) {
      await audit(context, {
        action: 'supplier.moved',
        entityType: 'supplier',
        entityId: supplier.id,
        reason: reason ?? null,
        before: { status: supplier.status },
        after: { status: nextStatus },
      });
      const { organisationId, tradingName: name } = supplier;
      await emit(
        context,
        'SupplierStatusChanged',
        { id: supplier.id, version: expectedVersion + 1, tenantId: organisationId },
        { supplierId: supplier.id, organisationId, name, status: nextStatus },
      );
    }
    return loadSupplier(context, supplier.id);
  },
};
