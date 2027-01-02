import { requireActor, type SupplierActor } from '@nutriva/auth';
import {
  type coreEndpoints,
  type ExtractionJob,
  type SubmissionContent,
  type SubmissionDetail,
  submissionContentSchema,
} from '@nutriva/contracts';
import { catalogue, operations, submissions, suppliers } from '@nutriva/db';
import { checkTransition, isRevisionEditable, REVISION_RULES, slugify } from '@nutriva/domain';
import { z } from 'zod';
import type { Context, HandlersOf } from '../context.ts';
import { found, invalidField, notFound, Problem, staleVersion } from '../problem.ts';
import { audit, emit } from '../record.ts';
import { confidenceOf, flagsFor, keptConfidence, toContent, toFacts } from './content.ts';

type Record = submissions.SubmissionRecord;

// Presenting -------------------------------------------------------------------------------------

export const presentSubmissionSummary = (record: Record) => ({
  id: record.id,
  variantId: record.variantId,
  name: record.nameEn,
  option: record.optionEn,
  brand: record.brandName,
  categoryCode: record.categoryCode,
  pack: { quantity: record.packQuantity, unit: record.packUnit },
  revisionNo: record.revisionNo,
  status: record.status,
  source: record.source,
  supplier: { id: record.supplierId, name: record.supplierName },
  submittedAt: record.submittedAt?.toISOString() ?? null,
  updatedAt: record.updatedAt.toISOString(),
  isSimulated: record.isSimulated,
});

export async function loadRevision(context: Context, revisionId: string): Promise<catalogue.RevisionRecord> {
  return found((await catalogue.loadRevisions(context.db, [revisionId]))[0], 'Submission');
}

export async function presentSubmission(context: Context, record: Record): Promise<SubmissionDetail> {
  const revision = await loadRevision(context, record.id);
  const content = toContent(record, revision);
  const confidence = confidenceOf(revision);
  const decisions = await submissions.listDecisions(context.db, record.id);
  const canEdit = isRevisionEditable(record.status);
  return {
    ...presentSubmissionSummary(record),
    version: record.version,
    content,
    confidence,
    evidence: revision.evidence.map(({ revisionId: _, ...evidence }) => evidence),
    flags: flagsFor(content, confidence),
    decisions: decisions.map((decision) => ({
      outcome: decision.outcome,
      note: decision.note,
      fieldNotes: decision.fieldNotes as { [field: string]: string },
      decidedAt: decision.decidedAt.toISOString(),
    })),
    canEdit,
    canSubmit: canEdit && revision.evidence.some((entry) => entry.kind === 'nutrition_label'),
  };
}

// Identity: which product is this? ---------------------------------------------------------------

/** Somebody already sells this. The supplier should add an offer instead of a second product. */
async function refuseKnownProduct(context: Context, content: SubmissionContent, ownVariantId: string | null) {
  const twin = await submissions.findPublishedTwin(
    context.db,
    {
      brandName: content.brandName,
      nameEn: content.productName,
      optionEn: content.option,
      packQuantity: content.pack.quantity,
      packUnit: content.pack.unit,
      gtin: content.gtin,
    },
    ownVariantId,
  );
  if (!twin) return;
  throw new Problem('ALREADY_EXISTS', 'This product is already listed. Add an offer for it instead.', {
    details: { variantId: twin.id, slug: twin.slug },
  });
}

async function resolveFamily(
  context: Context,
  actor: SupplierActor,
  content: SubmissionContent,
): Promise<string> {
  const { db, now, mode } = context;
  const category = found(await submissions.findCategoryByCode(db, content.categoryCode), 'Category');
  const brandId = await submissions.findOrCreateBrand(db, {
    id: context.newId(),
    slug: `${slugify(content.brandName) || 'brand'}-${context.newId().slice(-4)}`,
    nameEn: content.brandName,
    isSimulated: mode === 'demo',
  });
  return submissions.findOrCreateProduct(db, {
    id: context.newId(),
    brandId,
    categoryId: category.id,
    nameEn: content.productName,
    createdBySupplierId: actor.supplierId,
    createdAt: now,
  });
}

const identityOf = (content: SubmissionContent) => ({
  gtin: content.gtin,
  optionEn: content.option,
  optionAr: content.optionAr,
  packQuantity: content.pack.quantity,
  packUnit: content.pack.unit,
});

async function chooseSlug(context: Context, content: SubmissionContent): Promise<string> {
  const { brandName, productName, option, pack } = content;
  const base =
    slugify([brandName, productName, option, `${pack.quantity}${pack.unit}`].join(' ')) || 'product';
  // A taken slug may belong to another supplier's proposal, so the suffix says nothing about why.
  return (await submissions.isSlugTaken(context.db, base)) ? `${base}-${context.newId().slice(-6)}` : base;
}

// Drafts -----------------------------------------------------------------------------------------

/** Suspended or rejected companies can still look, but they cannot put anything forward. */
async function requireWelcomeSupplier(context: Context, actor: SupplierActor): Promise<void> {
  const supplier = found(await suppliers.findSupplier(context.db, actor.supplierId), 'Supplier');
  if (supplier.status === 'suspended' || supplier.status === 'rejected') {
    throw new Problem('FORBIDDEN', `This supplier account is ${supplier.status}`);
  }
}

async function loadOwn(context: Context, actor: SupplierActor, id: string): Promise<Record> {
  const record = found(await submissions.findSubmission(context.db, id), 'Submission');
  if (record.supplierId !== actor.supplierId) throw notFound('Submission');
  return record;
}

interface DraftSource {
  readonly content: SubmissionContent;
  readonly confidence: ReturnType<typeof confidenceOf>;
  readonly evidenceIds: readonly string[];
  readonly extractionJobId: string | null;
  /** Set when the draft corrects a product this supplier already submitted. */
  readonly variantId: string | null;
}

async function createDraft(
  context: Context,
  actor: SupplierActor,
  source: DraftSource,
): Promise<SubmissionDetail> {
  const { db, now } = context;
  const { content, confidence } = source;
  let { variantId } = source;
  if (!variantId) {
    await refuseKnownProduct(context, content, null);
    const identity = { ...identityOf(content), productId: await resolveFamily(context, actor, content) };
    const same = await submissions.findSameVariant(db, identity, actor.supplierId);
    variantId = same?.id ?? context.newId();
    if (!same) {
      const slug = await chooseSlug(context, content);
      await submissions.createVariant(db, { id: variantId, slug, ...identity }, now);
    }
  }
  const open = await submissions.findOpenRevision(db, variantId, actor.supplierId);
  if (open) {
    throw new Problem('ALREADY_EXISTS', 'You already have an open submission for this product', {
      details: { submissionId: open.id },
    });
  }
  const id = context.newId();
  await submissions.createRevision(db, {
    id,
    variantId,
    revisionNo: await submissions.nextRevisionNo(db, variantId),
    supplierId: actor.supplierId,
    source: source.extractionJobId ? 'extraction' : 'manual',
    extractionJobId: source.extractionJobId,
    evidenceIds: source.evidenceIds,
    facts: await toFacts(context, content, confidence),
    now,
  });
  await audit(context, { action: 'submission.created', entityType: 'product_revision', entityId: id });
  return presentSubmission(context, await loadOwn(context, actor, id));
}

async function requireOwnEvidence(context: Context, actor: SupplierActor, evidenceId: string) {
  const evidence = found(await submissions.findEvidence(context.db, evidenceId), 'Evidence');
  if (evidence.supplierId !== actor.supplierId) throw notFound('Evidence');
  return evidence;
}

/** The shape a label reader must deliver. Anything else counts as a failed reading. */
export const readingSchema = z.object({
  content: submissionContentSchema,
  confidence: z.record(z.string(), z.number().min(0).max(1)),
  isSimulated: z.boolean(),
});

async function presentJob(context: Context, jobId: string): Promise<ExtractionJob> {
  const { organisationId } = requireActor(context.actor, 'supplier');
  const job = found(await submissions.findExtractionJob(context.db, jobId), 'Label reading');
  if (job.organisationId !== organisationId) throw notFound('Label reading');
  const reading = job.status === 'succeeded' ? readingSchema.parse(job.result) : null;
  return {
    id: job.id,
    evidenceId: job.evidenceId,
    status: job.status,
    errorCode: job.errorCode,
    result: reading && {
      reader: job.reader ?? '',
      isSimulated: reading.isSimulated,
      content: reading.content,
      confidence: reading.confidence,
      flags: flagsFor(reading.content, reading.confidence),
    },
  };
}

type SubmissionEndpoints = Pick<
  typeof coreEndpoints,
  | 'listSubmissions'
  | 'getSubmission'
  | 'createSubmission'
  | 'updateSubmission'
  | 'submitSubmission'
  | 'startExtraction'
  | 'getExtraction'
>;

export const submissionHandlers: HandlersOf<SubmissionEndpoints> = {
  listSubmissions: async (context) => {
    const { supplierId } = requireActor(context.actor, 'supplier');
    const records = await submissions.listSupplierSubmissions(context.db, supplierId);
    return { items: records.map(presentSubmissionSummary) };
  },
  getSubmission: async (context, { params }) =>
    presentSubmission(context, await loadOwn(context, requireActor(context.actor, 'supplier'), params.id)),

  createSubmission: async (context, { body }) => {
    const { db } = context;
    const actor = requireActor(context.actor, 'supplier');
    await requireWelcomeSupplier(context, actor);
    if ('extractionJobId' in body) {
      const job = await presentJob(context, body.extractionJobId);
      if (!job.result) throw new Problem('INVALID_TRANSITION', 'The label has not been read yet');
      const { content, confidence } = job.result;
      const { id: extractionJobId, evidenceId } = job;
      return createDraft(context, actor, {
        content,
        confidence,
        evidenceIds: [evidenceId],
        extractionJobId,
        variantId: null,
      });
    }
    if ('variantId' in body) {
      const { variantId } = body;
      const latest = found(
        await submissions.findLatestRevision(db, variantId, actor.supplierId),
        'A product you submitted',
      );
      const record = await loadOwn(context, actor, latest.id);
      const revision = await loadRevision(context, latest.id);
      const newer = body.evidenceId ? await requireOwnEvidence(context, actor, body.evidenceId) : null;
      return createDraft(context, actor, {
        content: toContent(record, revision),
        confidence: {},
        evidenceIds: newer ? [newer.id] : revision.evidence.map((evidence) => evidence.id),
        extractionJobId: null,
        variantId,
      });
    }
    const evidence = body.evidenceId ? [await requireOwnEvidence(context, actor, body.evidenceId)] : [];
    return createDraft(context, actor, {
      content: body.content,
      confidence: {},
      evidenceIds: evidence.map((entry) => entry.id),
      extractionJobId: null,
      variantId: null,
    });
  },

  updateSubmission: async (context, { params, body }) => {
    const { db, now } = context;
    const { content, expectedVersion, evidenceId } = body;
    const actor = requireActor(context.actor, 'supplier');
    const record = await loadOwn(context, actor, params.id);
    if (!isRevisionEditable(record.status)) {
      throw new Problem('INVALID_TRANSITION', `A submission that is ${record.status} cannot be edited`);
    }
    if (record.version !== expectedVersion) throw staleVersion('The submission');
    const revision = await loadRevision(context, record.id);
    const before = toContent(record, revision);

    if (record.variantStatus === 'unpublished') {
      await refuseKnownProduct(context, content, record.variantId);
      const productId = await resolveFamily(context, actor, content);
      await submissions.updateUnpublishedVariant(
        db,
        { id: record.variantId, productId, ...identityOf(content) },
        now,
      );
    } else {
      // Shoppers and past orders already refer to this product. A different one is a new submission.
      for (const field of ['brandName', 'categoryCode', 'option', 'gtin'] as const) {
        if (before[field] !== content[field])
          throw invalidField(field, 'This is fixed once a product is live');
      }
      if (before.pack.quantity !== content.pack.quantity || before.pack.unit !== content.pack.unit) {
        throw invalidField('pack', 'This is fixed once a product is live');
      }
    }
    const confidence = keptConfidence(before, content, confidenceOf(revision));
    const facts = await toFacts(context, content, confidence);
    if (
      !(await submissions.replaceRevisionFacts(db, { revisionId: record.id, expectedVersion, facts, now }))
    ) {
      throw staleVersion('The submission');
    }
    if (evidenceId) {
      await requireOwnEvidence(context, actor, evidenceId);
      await submissions.replaceEvidence(db, record.id, evidenceId);
    }
    await audit(context, {
      action: 'submission.edited',
      entityType: 'product_revision',
      entityId: record.id,
    });
    return presentSubmission(context, await loadOwn(context, actor, record.id));
  },

  submitSubmission: async (context, { params, body: { expectedVersion } }) => {
    const { db, now } = context;
    const actor = requireActor(context.actor, 'supplier');
    await requireWelcomeSupplier(context, actor);
    const record = await loadOwn(context, actor, params.id);
    const isResubmission = record.status === 'correction_required';
    const status = isResubmission ? 'resubmitted' : 'submitted';
    if (!checkTransition(REVISION_RULES, { from: record.status, to: status, actor: 'supplier' }).allowed) {
      throw new Problem('INVALID_TRANSITION', `A submission that is ${record.status} cannot be sent`);
    }
    const { evidence } = await loadRevision(context, record.id);
    if (!evidence.some((entry) => entry.kind === 'nutrition_label')) {
      throw new Problem('EVIDENCE_REQUIRED', 'Attach the nutrition label first', {
        details: { missing: ['nutrition_label'] },
      });
    }
    const change = { revisionId: record.id, expectedVersion, status, submittedAt: now, now } as const;
    if (!(await submissions.setRevisionStatus(db, change))) throw staleVersion('The submission');
    await audit(context, {
      action: 'submission.sent',
      entityType: 'product_revision',
      entityId: record.id,
      before: { status: record.status },
      after: { status },
    });
    const { organisationId, variantId, nameEn: name } = record;
    await emit(
      context,
      'ProductSubmitted',
      { id: record.id, version: record.version + 1, tenantId: organisationId },
      { revisionId: record.id, variantId, name, organisationId, isResubmission },
    );
    return presentSubmission(context, await loadOwn(context, actor, record.id));
  },

  startExtraction: async (context, { body }) => {
    const { db, now } = context;
    const actor = requireActor(context.actor, 'supplier');
    await requireWelcomeSupplier(context, actor);
    const evidence = await requireOwnEvidence(context, actor, body.evidenceId);
    const id = context.newId();
    const { supplierId } = actor;
    await submissions.createExtractionJob(db, { id, supplierId, evidenceId: evidence.id, createdAt: now });
    await operations.enqueueJob(db, {
      kind: 'extract_label',
      dedupeKey: `extract_label:${id}`,
      payload: { extractionJobId: id },
      runAt: now,
    });
    return presentJob(context, id);
  },
  getExtraction: (context, { params }) => presentJob(context, params.id),
};
