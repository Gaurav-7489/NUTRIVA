import { NUTRIENTS } from '@nutriva/domain';
import { describe, expect, it, vi } from 'vitest';
import { FeedError } from '../src/index.ts';
import { createSimulatedProviders, type SampleLabel, sampleLabelKey } from '../src/simulated/index.ts';
import { PRINTED_NUTRIENTS } from '../src/simulated/label-image.ts';

const label: SampleLabel = {
  id: 'test-bar',
  printed: {
    brandName: 'Test & <Brand>',
    productName: 'Test Bar',
    productNameAr: null,
    option: 'Cocoa',
    optionAr: '',
    categoryCode: 'snacks',
    gtin: null,
    pack: { quantity: 60, unit: 'g' },
    storage: 'ambient',
    summary: null,
    serving: { size: 60, unit: 'g' },
    servingsPerPack: 1,
    basis: 'per_serving',
    nutrition: { protein: 20, energy: 215 },
    ingredients: ['Milk protein', 'Cocoa'],
    allergens: [{ allergen: 'milk', declaration: 'contains' }],
    diets: [],
  },
  misread: { nutrition: { protein: 26, sugars: null } },
  confidence: { protein: 0.55 },
};
const providers = createSimulatedProviders({ labels: [label], failingSupplierIds: new Set(['down']) });
const key = sampleLabelKey('test-bar');

describe('simulated providers', () => {
  it('draws the label from the same facts a reviewer checks', async () => {
    const file = await providers.evidence.read(key);
    const svg = new TextDecoder().decode(file.bytes);
    expect(svg).toContain('20 g');
    expect(svg).toContain('215 kcal');
    expect(svg).toContain('FICTIONAL SAMPLE LABEL');
    expect(svg).not.toContain('of which sugars');
    expect(svg).toContain('TEST &#38; &#60;BRAND&#62;');
    expect(PRINTED_NUTRIENTS).toEqual(NUTRIENTS);
  });

  it('misreads on purpose, so a person has something to correct', async () => {
    const file = await providers.evidence.read(key);
    const reading = await providers.labelReader.read(file, key);
    expect(reading.content).toMatchObject({ nutrition: { protein: 26, energy: 215, sugars: null } });
  });

  it('confirms stock at the time of asking, or fails like a real system would', async () => {
    const now = new Date('2027-01-04T08:00:00Z');
    const offers = [{ offerId: 'o1', sku: 'A', onHand: 7 }];
    expect(await providers.supplierFeed.readStock('up', offers, now)).toMatchObject([
      { onHand: 7, sourceEventAt: now },
    ]);
    await expect(providers.supplierFeed.readStock('down', offers, now)).rejects.toThrow(FeedError);
  });

  it('never touches the network (MSG-01)', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    await providers.payments.pay({ orderId: 'o', amountMinor: 100, currency: 'AED', idempotencyKey: 'k' });
    await expect(
      providers.messages.send({ notificationId: 'n', channel: 'whatsapp', template: 't', locale: 'en' }),
    ).resolves.toBe('simulated');
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });
});
