import { requireActor, staffPermissions } from '@nutriva/auth';
import type { coreEndpoints, ReviewDetail } from '@nutriva/contracts';
import { catalogue, submissions, suppliers } from '@nutriva/db';
import {
  approvalBlockers,
  availableTransitions,
  checkTransition,
  marketDate,
  outstandingDocuments,
  type PublicationBlocker,
  type PublicationFacts,
  publicationBlockers,
  REVISION_RULES,
  type RevisionStatus,
  searchDocument,
} from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { found, Problem, staleVersion } from '../problem.ts';
import { audit, emit } from '../record.ts';
import { nutritionOf, packFacts } from './catalogue.ts';
import { toContent } from './content.ts';
import { loadRevision, presentSubmission, presentSubmissionSummary } from './submissions.ts';

type Record = submissions.SubmissionRecord;

const OPEN: readonly RevisionStatus[] = ['submitted', 'resubmitted', 'in_review', 'approved'];
const CLOSED: readonly RevisionStatus[] = [
  'published',
  'correction_required',
  'rejected',
  'suspended',
  'archived',
];

async function publicationFacts(context: Context, record: Record): Promise<PublicationFacts> {
  const { db, now } = context;
  const revision = await loadRevision(context, record.id);
  const held = (await suppliers.loadDocuments(db, [record.supplierId])).get(record.supplierId) ?? [];
  const twin = await submissions.findPublishedTwin(
    db,
    {
      brandName: record.brandName,
      nameEn: record.nameEn,
      optionEn: record.optionEn,
      packQuantity: record.packQuantity,
      packUnit: record.packUnit,
      gtin: record.gtin,
    },
    record.variantId,
  );
  return {
    revisionStatus: record.status,
    supplierStatus: record.supplierStatus,
    supplierDocumentsCurrent:
      outstandingDocuments(held, [revision.storageClass], marketDate(now)).length === 0,
    storageClass: revision.storageClass,
    categoryRule: await catalogue.findCategoryRule(db, record.categoryId),
    evidence: revision.evidence.map((entry) => entry.kind),
    nutrition: nutritionOf(revision),
    pack: packFacts(record, revision),
    ingredientStatus: revision.ingredientStatus,
    allergenStatus: revision.allergenStatus,
    claims: revision.claims,
    publishedTwinId: twin?.id ?? null,
  };
}

function refuseBlocked(blockers: readonly PublicationBlocker[]): void {
  if (blockers.length === 0) return;
  const codes = [...new Set(blockers.map((blocker) => blocker.code))].join(', ');
  throw new Problem('PUBLICATION_BLOCKED', `Not yet: ${codes}`, { details: { blockers } });
}

/** What this member of staff may do next. Publishing is a separate permission from reviewing. */
function actionsFor(context: Context, status: RevisionStatus): RevisionStatus[] {
  const permissions = staffPermissions(requireActor(context.actor, 'staff').roles);
  return availableTransitions(REVISION_RULES, status, 'reviewer')
    .map(({ to }) => to)
    .filter((to) => {
      if (to === 'published') return permissions.includes('product.publish');
      if (to === 'suspended') return permissions.includes('product.suspend');
      return to !== 'archived' && permissions.includes('review.decide');
    });
}

async function loadSubmission(context: Context, id: string): Promise<Record> {
  const record = found(await submissions.findSubmission(context.db, id), 'Submission');
  // A draft is the supplier's private workspace until they send it.
  if (record.status === 'draft') throw new Problem('NOT_FOUND', 'Submission was not found');
  return record;
}

async function presentReview(context: Context, id: string): Promise<ReviewDetail> {
  const { db } = context;
  const record = await loadSubmission(context, id);
  const revision = await loadRevision(context, id);
  const live =
    record.publishedRevisionId && record.publishedRevisionId !== id
      ? await submissions.findSubmission(db, record.publishedRevisionId)
      : undefined;
  const duplicates = await submissions.findPossibleDuplicates(db, record);
  return {
    ...(await presentSubmission(context, record)),
    factStatus: {
      nutrition: Object.fromEntries(revision.nutrition.map((fact) => [fact.nutrient, fact.status])),
      ingredients: revision.ingredientStatus,
      allergens: revision.allergenStatus,
    },
    claims: revision.claims.map(({ kind, code, status }) => ({ kind, code, status })),
    supplierStatus: record.supplierStatus,
    published: live ? toContent(live, await loadRevision(context, live.id)) : null,
    blockers: publicationBlockers(await publicationFacts(context, record)),
    possibleDuplicates: duplicates.map((duplicate) => ({
      variantId: duplicate.id,
      name: [duplicate.nameEn, duplicate.optionEn].filter(Boolean).join(', '),
      supplier: duplicate.tradingName,
      isPublished: duplicate.status === 'published',
    })),
    actions: actionsFor(context, record.status),
  };
}

const subjectOf = (record: Record) => ({
  id: record.id,
  version: record.version + 1,
  tenantId: record.organisationId,
});
const productOf = (record: Record) => ({
  revisionId: record.id,
  variantId: record.variantId,
  name: record.nameEn,
  organisationId: record.organisationId,
});

type Decision = Omit<submissions.NewDecision, 'id' | 'decidedBy' | 'decidedAt' | 'fieldNotes' | 'note'> & {
  readonly note?: string | undefined;
  readonly fieldNotes?: { [field: string]: string } | undefined;
};

async function recordDecision(context: Context, decision: Decision): Promise<void> {
  const { db, now, actor } = context;
  const { revisionId, outcome, note = null, fieldNotes = {} } = decision;
  const decidedBy = actor.kind === 'staff' ? actor.userId : null;
  await submissions.recordDecision(db, {
    id: context.newId(),
    revisionId,
    outcome,
    note,
    fieldNotes,
    decidedBy,
    decidedAt: now,
  });
  await audit(context, {
    action: `product_revision.${outcome}`,
    entityType: 'product_revision',
    entityId: revisionId,
    reason: note,
  });
}

type ReviewEndpoints = Pick<
  typeof coreEndpoints,
  'listReviews' | 'getReview' | 'decideReview' | 'publishProduct' | 'suspendProduct'
>;

export const reviewHandlers: HandlersOf<ReviewEndpoints> = {
  listReviews: async (context, { query }) => {
    const records = await submissions.listSubmissionsByStatus(context.db, query.open ? OPEN : CLOSED);
    return { items: records.map(presentSubmissionSummary) };
  },
  getReview: (context, { params }) => presentReview(context, params.id),

  decideReview: async (context, { params, body }) => {
    const { db, now } = context;
    const { userId } = requireActor(context.actor, 'staff');
    const { outcome, note, fieldNotes, verified } = body;
    const record = await loadSubmission(context, params.id);
    if (record.version !== body.expectedVersion) throw staleVersion('The submission');
    const check = checkTransition(REVISION_RULES, {
      from: record.status,
      to: outcome,
      actor: 'reviewer',
      evidence: note ? ['reason'] : [],
    });
    if (!check.allowed) {
      if (check.code !== 'EVIDENCE_REQUIRED') {
        throw new Problem('INVALID_TRANSITION', `A submission cannot go from ${record.status} to ${outcome}`);
      }
      throw new Problem('EVIDENCE_REQUIRED', 'Tell the supplier why', { details: { missing: ['reason'] } });
    }

    if (outcome === 'approved') {
      const { evidence } = await loadRevision(context, record.id);
      const label = evidence.find((entry) => entry.kind === 'nutrition_label');
      if (!verified || !label) {
        const missing = [...(verified ? [] : ['verified']), ...(label ? [] : ['nutrition_label'])];
        throw new Problem('EVIDENCE_REQUIRED', 'Check every fact against the label first', {
          details: { missing },
        });
      }
      await submissions.recordVerification(db, {
        revisionId: record.id,
        evidenceId: label.id,
        reviewerId: userId,
        now,
        ...verified,
      });
      refuseBlocked(approvalBlockers(await publicationFacts(context, record)));
    }
    await submissions.setRevisionStatus(db, {
      revisionId: record.id,
      status: outcome,
      reviewerId: userId,
      now,
    });
    await recordDecision(context, { revisionId: record.id, outcome, note, fieldNotes });
    await emit(context, 'ProductReviewed', subjectOf(record), { ...productOf(record), outcome });
    return presentReview(context, record.id);
  },

  publishProduct: async (context, { params, body }) => {
    const { db, now } = context;
    const record = await loadSubmission(context, body.revisionId);
    if (record.variantId !== params.id) throw new Problem('NOT_FOUND', 'Submission was not found');
    if (record.version !== body.expectedVersion) throw staleVersion('The submission');
    if (record.status !== 'approved') {
      throw new Problem('INVALID_TRANSITION', `A submission that is ${record.status} cannot be published`);
    }
    refuseBlocked(publicationBlockers(await publicationFacts(context, record)));

    const { variantId, publishedRevisionId } = record;
    if (publishedRevisionId) {
      await submissions.setRevisionStatus(db, { revisionId: publishedRevisionId, status: 'archived', now });
      await recordDecision(context, { revisionId: publishedRevisionId, outcome: 'archived' });
    }
    await submissions.setRevisionStatus(db, {
      revisionId: record.id,
      status: 'published',
      publishedAt: now,
      now,
    });
    await submissions.setVariantStatus(db, {
      variantId,
      status: 'published',
      publishedRevisionId: record.id,
      now,
    });
    const product = found(
      (await catalogue.findPublishedProducts(db, { variantIds: [variantId] }))[0],
      'Product',
    );
    await catalogue.saveSearchDocument(
      db,
      variantId,
      searchDocument([
        product.revision.nameEn,
        product.revision.nameAr,
        product.optionEn,
        product.optionAr,
        product.brandNameEn,
        product.brandNameAr,
        product.categoryNameEn,
        product.categoryNameAr,
      ]),
    );
    await recordDecision(context, { revisionId: record.id, outcome: 'published' });
    await emit(context, 'ProductPublished', subjectOf(record), productOf(record));
    return {
      variantId,
      slug: record.slug,
      status: 'published',
      revisionId: record.id,
      affectedSupplierOrders: 0,
    };
  },

  suspendProduct: async (context, { params, body: { reason } }) => {
    const { db, now } = context;
    const live = (await catalogue.findPublishedProducts(db, { variantIds: [params.id] }))[0];
    if (!live) throw new Problem('INVALID_TRANSITION', 'Only a live product can be suspended');
    const record = found(await submissions.findSubmission(db, live.revision.id), 'Submission');
    await submissions.setRevisionStatus(db, { revisionId: record.id, status: 'suspended', now });
    await submissions.setVariantStatus(db, {
      variantId: live.id,
      status: 'suspended',
      publishedRevisionId: record.id,
      now,
    });
    await recordDecision(context, { revisionId: record.id, outcome: 'suspended', note: reason });
    await emit(context, 'ProductSuspended', subjectOf(record), productOf(record));
    return {
      variantId: live.id,
      slug: live.slug,
      status: 'suspended',
      revisionId: record.id,
      affectedSupplierOrders: await submissions.countOpenOrdersWith(db, live.id),
    };
  },
};
