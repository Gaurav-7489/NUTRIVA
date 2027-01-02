import type { ApiClient, ReviewDetail, SubmissionContent, SubmissionDetail } from '@nutriva/contracts';
import type { Nutrient } from '@nutriva/domain';
import { idOf } from '@nutriva/test-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aed, buy, confirm, fillCart, quoteFor, refused, World } from './support/world.ts';

let world: World;
let guest: ApiClient;
let noor: ApiClient;
let rowan: ApiClient;
let avery: ApiClient;
beforeAll(async () => {
  world = await World.open();
  guest = world.guest();
  [noor, rowan, avery] = await Promise.all([world.as('noor'), world.as('rowan'), world.as('avery')]);
});
afterAll(() => world.close());

/** A photo becomes a draft, the way the supplier portal does it. */
async function readLabel(supplier: ApiClient, sampleLabelId: string): Promise<SubmissionDetail> {
  const { evidenceId } = (await supplier('useSampleLabel', { body: { sampleLabelId } })).data;
  const { id: extractionJobId } = (await supplier('startExtraction', { body: { evidenceId } })).data;
  await world.settle();
  return (await supplier('createSubmission', { body: { extractionJobId } })).data;
}

const save = async (supplier: ApiClient, draft: SubmissionDetail, change: Partial<SubmissionContent>) =>
  (
    await supplier('updateSubmission', {
      params: { id: draft.id },
      body: { expectedVersion: draft.version, content: { ...draft.content, ...change } },
    })
  ).data;

const send = async (supplier: ApiClient, draft: SubmissionDetail) =>
  (
    await supplier('submitSubmission', {
      params: { id: draft.id },
      body: { expectedVersion: draft.version },
    })
  ).data;

const reviewOf = async (id: string) => (await avery('getReview', { params: { id } })).data;

/** What a reviewer ticks after comparing every fact with the label. */
const everything = ({ content, claims }: ReviewDetail) => ({
  nutrients: (Object.entries(content.nutrition) as [Nutrient, number | null][]).flatMap(
    ([nutrient, value]) => (value === null ? [] : [nutrient]),
  ),
  ingredients: true,
  allergens: true,
  claims: claims.map(({ kind, code }) => ({ kind, code, status: 'verified' as const })),
});

async function decide(
  id: string,
  outcome: 'in_review' | 'correction_required' | 'rejected' | 'approved',
  extra: { note?: string; verified?: ReturnType<typeof everything> } = {},
): Promise<ReviewDetail> {
  const { version: expectedVersion } = await reviewOf(id);
  return (await avery('decideReview', { params: { id }, body: { expectedVersion, outcome, ...extra } })).data;
}

async function approve(id: string): Promise<ReviewDetail> {
  await decide(id, 'in_review');
  return decide(id, 'approved', { verified: everything(await reviewOf(id)) });
}

const publish = async (review: ReviewDetail) =>
  (
    await avery('publishProduct', {
      params: { id: review.variantId },
      body: { revisionId: review.id, expectedVersion: review.version },
    })
  ).data;

const searchFor = async (query: string) => (await guest('search', { body: { query } })).data;

describe('from a label to the shelf', () => {
  it('takes a person at each end, and nothing is public before the last step', async () => {
    const draft = await readLabel(rowan, 'chilli-edamame');
    // The reader lost a digit. The arithmetic notices, and nobody has approved anything yet.
    expect(draft.content.nutrition.protein).toBe(4);
    expect(draft.flags.map((flag) => flag.code).sort()).toEqual([
      'ENERGY_DISAGREES_WITH_MACROS',
      'LOW_READING_CONFIDENCE',
    ]);
    expect(draft).toMatchObject({ status: 'draft', source: 'extraction', canSubmit: true });
    expect((await refused(avery('getReview', { params: { id: draft.id } }))).code).toBe('NOT_FOUND');

    const corrected = await save(rowan, draft, {
      nutrition: { ...draft.content.nutrition, protein: 40 },
    });
    expect(corrected.flags).toEqual([]);
    const sent = await send(rowan, corrected);
    expect(sent).toMatchObject({ status: 'submitted', canEdit: false });
    expect((await refused(save(rowan, sent, {}))).code).toBe('INVALID_TRANSITION');

    const hidden = async () => {
      expect((await refused(guest('getProduct', { params: { ref: draft.variantId } }))).code).toBe(
        'NOT_FOUND',
      );
      expect((await searchFor('edamame chilli')).total).toBe(0);
    };
    await hidden();
    const queue = (await avery('listReviews', {})).data.items.map((item) => item.id);
    expect(queue).toContain(draft.id);
    const started = await decide(draft.id, 'in_review');
    expect(started.blockers.map((blocker) => blocker.code)).toContain('REVISION_NOT_APPROVED');

    const careless = await refused(decide(draft.id, 'approved'));
    expect(careless).toMatchObject({ code: 'EVIDENCE_REQUIRED', details: { missing: ['verified'] } });
    const partial = { ...everything(started), nutrients: ['protein' as const], allergens: false };
    const incomplete = await refused(decide(draft.id, 'approved', { verified: partial }));
    expect(incomplete.code).toBe('PUBLICATION_BLOCKED');
    // A refused approval leaves no half-finished verification behind.
    expect((await reviewOf(draft.id)).factStatus.nutrition.protein).toBe('unverified');

    const approved = await decide(draft.id, 'approved', { verified: everything(started) });
    expect(approved.blockers).toEqual([]);
    await hidden();

    const published = await publish(approved);
    expect(published.status).toBe('published');
    const product = (await guest('getProduct', { params: { ref: published.slug } })).data;
    expect(product).toMatchObject({ availability: 'unavailable', offerCount: 0, recommended: null });
    const protein = product.facts.nutrition.find((row) => row.nutrient === 'protein');
    expect(protein?.perHundred).toEqual({ value: 40, reason: null });
    // The label names no serving, so there is no value per serving either.
    expect(product.proteinPerServing).toEqual({ value: null, reason: 'SERVING_UNKNOWN' });
    expect(product.evidence).toMatchObject({ revisionNo: 1, kinds: ['nutrition_label'] });
    expect((await searchFor('edamame chilli')).items[0]?.product.variantId).toBe(draft.variantId);

    const offer = {
      variantId: draft.variantId,
      sku: 'TID-CHILLI',
      price: aed(13),
      minQuantity: 1,
      onHand: 20,
    };
    const { id: offerId } = (await rowan('createOffer', { body: offer })).data;
    const onSale = (await guest('getProduct', { params: { ref: published.slug } })).data;
    expect(onSale).toMatchObject({ availability: 'available', offerCount: 1 });
    expect(onSale.recommended).toMatchObject({ offerId, supplier: 'Tidewell Provisions', price: aed(13) });

    const sami = await world.as('sami');
    const empty = (await sami('createCart', {})).data.cart;
    const body = { offerId, quantity: 2, expectedVersion: empty.version };
    const cart = (await sami('addCartItem', { params: { id: empty.id }, body })).data;
    const order = await confirm(sami, await quoteFor(sami, cart, 'marina'));
    expect(order.totals.items).toEqual(aed(26));
  });

  it('can be started by hand when the photo cannot be read', async () => {
    const { evidenceId } = (await rowan('useSampleLabel', { body: { sampleLabelId: 'coffee-shake' } })).data;
    const job = (await rowan('startExtraction', { body: { evidenceId } })).data;
    expect(job).toMatchObject({ status: 'queued', result: null });
    await world.settle();
    const read = (await rowan('getExtraction', { params: { id: job.id } })).data;
    expect(read).toMatchObject({ status: 'failed', errorCode: 'UNREADABLE_RESULT', result: null });
    const attempt = rowan('createSubmission', { body: { extractionJobId: job.id } });
    expect((await refused(attempt)).code).toBe('INVALID_TRANSITION');

    const template = await readLabel(rowan, 'pistachio-yoghurt');
    const content = { ...template.content, productName: 'Coffee shake typed by hand', gtin: null };
    const typed = (await rowan('createSubmission', { body: { content, evidenceId } })).data;
    expect(typed).toMatchObject({ source: 'manual', confidence: {}, canSubmit: true });
  });

  it('keeps an unreadable value empty, all the way to the reviewer', async () => {
    const draft = await readLabel(rowan, 'garlic-cottage-cheese');
    expect(draft.content.nutrition.protein).toBeNull();
    expect(draft.flags).toContainEqual({
      code: 'VALUE_MISSING',
      field: 'protein',
      expected: null,
      found: null,
    });
    await send(rowan, draft);
    await decide(draft.id, 'in_review');
    const review = await reviewOf(draft.id);
    expect(review.content.nutrition.protein).toBeNull();
    // A reviewer cannot wave it through: protein is what this shop is about.
    const refusal = await refused(decide(draft.id, 'approved', { verified: everything(review) }));
    expect(refusal.details).toMatchObject({
      blockers: [{ code: 'NUTRIENT_NOT_VERIFIED', subject: 'protein' }],
    });
  });
});

describe('a submission', () => {
  it('goes back with a note, is corrected and comes again', async () => {
    const draft = await send(rowan, await readLabel(rowan, 'sesame-chickpeas'));
    await decide(draft.id, 'in_review');
    expect((await refused(decide(draft.id, 'correction_required'))).code).toBe('EVIDENCE_REQUIRED');
    const fieldNotes = { allergens: 'The label names sesame.' };
    const { version: expectedVersion } = await reviewOf(draft.id);
    const body = {
      expectedVersion,
      outcome: 'correction_required',
      note: 'One line is missing.',
      fieldNotes,
    } as const;
    await avery('decideReview', { params: { id: draft.id }, body });
    await world.settle();

    const returned = (await rowan('getSubmission', { params: { id: draft.id } })).data;
    expect(returned).toMatchObject({ status: 'correction_required', canEdit: true });
    expect(returned.decisions[0]).toMatchObject({
      outcome: 'correction_required',
      note: 'One line is missing.',
      fieldNotes,
    });
    const inbox = (await rowan('listNotifications', {})).data.items;
    expect(inbox).toContainEqual(
      expect.objectContaining({
        template: 'product_reviewed',
        parameters: { name: returned.content.productName, outcome: 'correction_required' },
      }),
    );

    const allergens = [{ allergen: 'sesame', declaration: 'contains' }] as const;
    const again = await send(rowan, await save(rowan, returned, { allergens: [...allergens] }));
    expect(again.status).toBe('resubmitted');
    expect(again.flags.map((flag) => flag.code)).not.toContain('ALLERGEN_WORD_NOT_DECLARED');
  });

  it('cannot be sent without a label', async () => {
    const template = await readLabel(rowan, 'vanilla-whey');
    const content = {
      ...template.content,
      productName: 'Porridge without proof',
      gtin: null,
      categoryCode: 'breakfast',
    } as const;
    const draft = (await rowan('createSubmission', { body: { content } })).data;
    expect(draft.canSubmit).toBe(false);
    expect((await refused(send(rowan, draft))).code).toBe('EVIDENCE_REQUIRED');
  });

  it('for a supplement needs proof of registration, which a demo does not have', async () => {
    const whey = (await rowan('listSubmissions', {})).data.items.find(
      (item) => item.categoryCode === 'supplements',
    );
    const draft = (await rowan('getSubmission', { params: { id: whey?.id ?? '' } })).data;
    await send(rowan, draft);
    await decide(draft.id, 'in_review');
    const verified = everything(await reviewOf(draft.id));
    const { details } = await refused(decide(draft.id, 'approved', { verified }));
    expect(details).toMatchObject({
      blockers: [{ code: 'REGISTRATION_EVIDENCE_MISSING', subject: 'registration' }],
    });
  });

  it('for a product that is already on sale points to the live one', async () => {
    const template = await readLabel(rowan, 'pistachio-yoghurt').catch(async () => {
      const own = (await rowan('listSubmissions', {})).data.items.find((item) => item.option === 'Pistachio');
      return (await rowan('getSubmission', { params: { id: own?.id ?? '' } })).data;
    });
    const live = (await guest('getProduct', { params: { ref: idOf.variant('halloumi:225') } })).data;
    const content = {
      ...template.content,
      brandName: live.brand.name,
      productName: live.name,
      option: live.option,
      pack: live.pack,
      gtin: null,
    };
    const { code, details } = await refused(rowan('createSubmission', { body: { content } }));
    expect(code).toBe('ALREADY_EXISTS');
    expect(details).toEqual({ variantId: live.variantId, slug: live.slug });
  });

  it('stays private when another supplier proposes the same product', async () => {
    const june = await world.as('june');
    const mine = (await rowan('listSubmissions', {})).data.items.find((item) =>
      item.name.startsWith('Labneh'),
    );
    const theirs = (await june('listSubmissions', {})).data.items.find((item) =>
      item.name.startsWith('Labneh'),
    );
    expect(mine?.variantId).not.toBe(theirs?.variantId);
    // Only a reviewer learns that there are two.
    const review = await reviewOf(theirs?.id ?? '');
    expect(review.possibleDuplicates).toEqual([
      expect.objectContaining({ variantId: mine?.variantId, supplier: 'Tidewell Provisions' }),
    ]);

    await publish(await reviewOf(mine?.id ?? ''));
    await decide(theirs?.id ?? '', 'in_review');
    const approved = await decide(theirs?.id ?? '', 'approved', { verified: everything(review) });
    expect((await refused(publish(approved))).details).toMatchObject({
      blockers: [{ code: 'ALREADY_PUBLISHED', subject: mine?.variantId }, expect.anything()],
    });
  });
});

describe('a live product', () => {
  it('is replaced by an approved correction, while old orders keep the old label', async () => {
    const order = await buy(noor, 'marina', [['marrow-mint', 'greek-yoghurt:plain-510', 1]]);
    const review = (await avery('listReviews', {})).data.items.find(
      (item) => item.variantId === idOf.variant('greek-yoghurt:plain-510'),
    );
    const detail = await reviewOf(review?.id ?? '');
    expect(detail.published?.nutrition.protein).not.toBe(detail.content.nutrition.protein);
    await publish(await approve(detail.id));

    const live = (await guest('getProduct', { params: { ref: detail.variantId } })).data;
    expect(live.evidence.revisionNo).toBe(2);
    const closed = (await avery('listReviews', { query: { open: false } })).data.items;
    const revisions = closed.filter((item) => item.variantId === detail.variantId);
    expect(revisions.map((item) => [item.revisionNo, item.status]).sort()).toEqual([
      [1, 'archived'],
      [2, 'published'],
    ]);
    const line = (await noor('getOrder', { params: { id: order.id } })).data.supplierOrders[0]?.lines[0];
    expect(line?.revisionId).toBe(idOf.revision('greek-yoghurt:plain-510', 1));
  });

  it('leaves the shop the moment it is suspended, and the open orders are counted', async () => {
    const variantId = idOf.variant('smoked-mackerel:210');
    const sami = await world.as('sami');
    await buy(noor, 'marina', [['marrow-mint', 'smoked-mackerel:210', 1]]);
    const cart = await fillCart(sami, [['marrow-mint', 'smoked-mackerel:210', 1]]);
    expect((await searchFor('smoked mackerel')).total).toBe(1);

    const body = { reason: 'The maker recalled one batch.' };
    const result = (await avery('suspendProduct', { params: { id: variantId }, body })).data;
    expect(result).toMatchObject({ status: 'suspended', affectedSupplierOrders: 1 });
    expect((await searchFor('smoked mackerel')).total).toBe(0);
    expect((await refused(guest('getProduct', { params: { ref: variantId } }))).code).toBe('NOT_FOUND');
    const later = (await sami('getCart', { params: { id: cart.id } })).data;
    expect(later.canCheckOut).toBe(false);
    expect((await refused(avery('suspendProduct', { params: { id: variantId }, body }))).code).toBe(
      'INVALID_TRANSITION',
    );
  });
});
