import type { ApiClient, SearchResponse } from '@nutriva/contracts';
import { idOf, LIVE_VARIANTS } from '@nutriva/test-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { World } from './support/world.ts';

let world: World;
let guest: ApiClient;
beforeAll(async () => {
  world = await World.open();
  guest = world.guest();
});
afterAll(() => world.close());

const search = async (query: string): Promise<SearchResponse> =>
  (await guest('search', { body: { query, limit: 48 } })).data;
const names = ({ items }: SearchResponse) => items.map(({ product }) => product.name);
const product = async (key: string) =>
  (await guest('getProduct', { params: { ref: idOf.variant(key) } })).data;

describe('a value that the label does not state', () => {
  it('is null with a reason, and never zero', async () => {
    const sardines = await product('sardines:tomato-125');
    const sugars = sardines.facts.nutrition.find((row) => row.nutrient === 'sugars');
    expect(sugars).toMatchObject({
      perServing: { value: null, reason: expect.any(String) },
      perHundred: { value: null, reason: expect.any(String) },
    });
  });

  it('stays null after its verification is withdrawn, and then matches no minimum', async () => {
    const own = await World.open();
    const visitor = own.guest();
    const variantId = idOf.variant('halloumi:225');
    const filter = { minProtein: 1, category: ['dairy' as const], limit: 48 };
    const has = async () =>
      (await visitor('listProducts', { query: filter })).data.items.some(
        (item) => item.variantId === variantId,
      );
    expect(await has()).toBe(true);
    // Approved labels are locked, so the test has to switch the lock off to create this case.
    await own.database.raw.exec(`
      set session_replication_role = replica;
      update catalogue.nutrition_facts set status = 'unverified'
        where nutrient = 'protein' and revision_id = '${idOf.revision('halloumi:225', 1)}';
      set session_replication_role = default;`);
    const halloumi = (await visitor('getProduct', { params: { ref: variantId } })).data;
    expect(halloumi.proteinPerServing).toEqual({ value: null, reason: 'NOT_VERIFIED' });
    expect(halloumi.pricePerTenGramsProtein.value).toBeNull();
    expect(await has()).toBe(false);
    const sorted = (
      await visitor('listProducts', { query: { category: ['dairy'], sort: 'protein_desc', limit: 48 } })
    ).data.items;
    expect(sorted.at(-1)?.variantId).toBe(variantId);
    await own.close();
  });
});

describe('something to avoid', () => {
  it('removes every product that contains it, may contain it or is unclear about it', async () => {
    const all = (await guest('listProducts', { query: { limit: 48 } })).data;
    for (const allergen of ['milk', 'sesame', 'tree_nut', 'gluten'] as const) {
      const left = (await guest('listProducts', { query: { excludeAllergen: [allergen], limit: 48 } })).data;
      const expected = LIVE_VARIANTS.filter(
        ({ key, label }) =>
          key !== 'beef-strips:harissa-50' && !label.allergens.some((entry) => entry.allergen === allergen),
      );
      expect(left.total, allergen).toBe(expected.length);
      expect(left.total).toBeLessThan(all.total);
      for (const { variantId } of left.items) {
        const { allergens } = (await guest('getProduct', { params: { ref: variantId } })).data.facts;
        expect(allergens.isVerified).toBe(true);
        expect([...allergens.contains, ...allergens.mayContain, ...allergens.unclear]).not.toContain(
          allergen,
        );
      }
    }
  });

  it('keeps products out whose allergen statement nobody has verified', async () => {
    const own = await World.open();
    const visitor = own.guest();
    const query = { excludeAllergen: ['peanut' as const], category: ['seafood' as const], limit: 48 };
    const before = (await visitor('listProducts', { query })).data.total;
    await own.database.raw.exec(`
      set session_replication_role = replica;
      update catalogue.product_revisions set allergen_status = 'unverified'
        where id = '${idOf.revision('salmon-fillets:250', 1)}';
      set session_replication_role = default;`);
    expect((await visitor('listProducts', { query })).data.total).toBe(before - 1);
    await own.close();
  });

  it('shows nothing when the word is unknown, because nothing can be promised', async () => {
    const result = await search('yoghurt without annatto');
    expect(result).toMatchObject({ total: 0, unknownExclusions: ['annatto'] });
  });

  it('works for an ingredient, and for a family of words', async () => {
    const plain = await search('granola');
    const without = await search('granola without honey');
    expect(without.total).toBeLessThan(plain.total);
    for (const { product: found } of without.items) {
      const detail = (await guest('getProduct', { params: { ref: found.variantId } })).data;
      expect(detail.facts.ingredients.items.join().toLowerCase()).not.toContain('honey');
    }
  });
});

describe('a search', () => {
  it('turns a sentence into filters that the customer can see and change', async () => {
    const result = await search('vegetarian snacks over 5g protein under 15 aed without soy');
    expect(result.intent).toMatchObject({
      categories: ['snacks'],
      diets: ['vegetarian'],
      excludeAllergens: ['soy'],
      minProteinPerServing: 5,
      maxPriceMinor: 1500,
    });
    expect(result.total).toBeGreaterThan(0);
    for (const { product: found } of result.items) {
      expect(found.category.code).toBe('snacks');
      expect(found.diets).toContain('vegetarian');
      expect(found.proteinPerServing.value).toBeGreaterThanOrEqual(5);
      expect(found.recommended?.price.amountMinor).toBeLessThanOrEqual(1500);
    }
  });

  it('understands Arabic, and answers with Arabic names', async () => {
    const arabic = world.guest({ 'accept-language': 'ar' });
    const result = (await arabic('search', { body: { query: 'زبادي يوناني بدون سكر أقل من 20 درهم' } })).data;
    expect(result.intent).toMatchObject({ maxPriceMinor: 2000 });
    expect(result.total).toBeGreaterThan(0);
    expect(result.items[0]?.product.name).toBe('زبادي يوناني');
  });

  it('can be continued, and remembers what was said before', async () => {
    const first = await search('chicken');
    const next = (
      await guest('refineSearch', { body: { contextId: first.contextId, message: 'only frozen', limit: 48 } })
    ).data;
    expect(next.intent).toMatchObject({ terms: ['chicken'], storage: ['frozen'] });
    expect(next.items.every((item) => item.product.storage === 'frozen')).toBe(true);
    const filters = { ...first.intent, terms: [], categories: ['dairy' as const] };
    const edited = (await guest('refineSearch', { body: { contextId: first.contextId, filters } })).data;
    expect(edited.items.every((item) => item.product.category.code === 'dairy')).toBe(true);
  });

  it('ignores health words and says so, and gives no medical advice', async () => {
    expect((await search('healthy yoghurt')).notices).toContain('HEALTH_NOT_SCORED');
    expect((await search('food for diabetes')).notices).toContain('NO_MEDICAL_ADVICE');
  });

  it('finds the same things however they are spelled', async () => {
    const expected = names(await search('greek yoghurt'));
    expect(expected.length).toBeGreaterThan(0);
    for (const spelling of ['Greek yogurt', 'GREEK YOGHURTS', 'yoghourt greek']) {
      expect(names(await search(spelling)).sort(), spelling).toEqual([...expected].sort());
    }
  });
});

describe('a product page', () => {
  it('explains why an offer cannot be bought', async () => {
    const query = { zoneId: idOf.zone('marina') };
    const { offers, recommendedOfferId } = (
      await guest('listProductOffers', { params: { ref: idOf.variant('salmon-fillets:500') }, query })
    ).data;
    const unconfirmed = offers.find((offer) => offer.supplier.name === 'Cold Harbour Seafoods');
    expect(unconfirmed).toMatchObject({ isEligible: false, reasons: ['STOCK_NOT_CONFIRMED'] });
    const best = offers.find((offer) => offer.offerId === recommendedOfferId);
    expect(best).toMatchObject({ isEligible: true, ranking: { rank: 1 } });

    const yoghurt = (
      await guest('listProductOffers', { params: { ref: idOf.variant('greek-yoghurt:plain-170') }, query })
    ).data.offers;
    // Juniper's certificate has lapsed and Vesper is suspended. That is between them and NUTRIVA.
    expect(yoghurt.map((offer) => offer.supplier.name).sort()).toEqual([
      'Marrow & Mint Trading',
      'Tidewell Provisions',
    ]);
  });

  it('never shows an exact stock number', async () => {
    const response = await world.send(`/products/${idOf.variant('halloumi:225')}/offers`);
    const text = await response.text();
    expect(text).not.toMatch(/onHand|reserved|availableQuantity/);
    expect(text).toMatch(/"stock":"(in_stock|low_stock)"/);
  });

  it('opens by its address as well as by its ID', async () => {
    const byId = await product('laban:1000');
    const bySlug = (await guest('getProduct', { params: { ref: byId.slug } })).data;
    expect(bySlug).toEqual(byId);
  });
});

describe('a comparison', () => {
  const compare = async (...keys: string[]) =>
    (await guest('compareProducts', { body: { variantIds: keys.map(idOf.variant) } })).data;

  it('puts products on the same basis', async () => {
    const result = await compare('halloumi:225', 'firm-tofu:plain-400');
    expect(result.perHundredUnit).toBe('g');
    expect(result.items).toHaveLength(2);
  });

  it('refuses to mix grams with millilitres', async () => {
    expect((await compare('halloumi:225', 'laban:1000')).perHundredUnit).toBeNull();
  });

  it('names what has gone off sale instead of leaving a gap', async () => {
    const result = await compare('halloumi:225', 'beef-strips:harissa-50');
    expect(result.unavailableIds).toEqual([idOf.variant('beef-strips:harissa-50')]);
  });
});

describe('the catalogue', () => {
  it('lists eleven categories and sells from ten', async () => {
    const categories = (await guest('listCategories', {})).data.items;
    expect(categories).toHaveLength(11);
    expect(categories.filter((category) => !category.isPurchasable)).toMatchObject([
      { code: 'supplements', productCount: 0 },
    ]);
  });

  it('pages through every product exactly once', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = (await guest('listProducts', { query: { limit: 36, ...(cursor ? { cursor } : {}) } }))
        .data;
      seen.push(...page.items.map((item) => item.variantId));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(100);
    expect(new Set(seen).size).toBe(100);
  });
});
