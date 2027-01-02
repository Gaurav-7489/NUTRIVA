import type { Providers } from '@nutriva/integrations';
import { createDemoProviders, idOf } from '@nutriva/test-fixtures';
import { describe, expect, it } from 'vitest';
import { buy, World } from './support/world.ts';

const withProviders = (changes: Partial<Providers>): Promise<World> =>
  World.open({ providers: { ...createDemoProviders(), ...changes } });

const jobsOf = (world: World, kind: string) =>
  world.db
    .selectFrom('operations.jobs')
    .select(['status', 'attempts', 'lastError'])
    .where('kind', '=', kind as 'extract_label')
    .orderBy('runAt')
    .execute();

describe('background work', () => {
  it('tries again later, and after five attempts tells the supplier to type the label in', async () => {
    const { labelReader } = createDemoProviders();
    let calls = 0;
    const world = await withProviders({
      labelReader: {
        ...labelReader,
        read: async () => {
          calls += 1;
          throw new Error('The reader is down');
        },
      },
    });
    await world.settle();
    const rowan = await world.as('rowan');
    const { evidenceId } = (await rowan('useSampleLabel', { body: { sampleLabelId: 'chilli-edamame' } }))
      .data;
    const { id } = (await rowan('startExtraction', { body: { evidenceId } })).data;
    for (const hours of [0, 0.001, 0.002, 0.005, 0.02]) {
      world.passHours(hours);
      await world.settle();
    }
    expect(calls).toBe(5);
    const reading = (await rowan('getExtraction', { params: { id } })).data;
    expect(reading).toMatchObject({ status: 'failed', errorCode: 'READER_UNAVAILABLE' });
    const inbox = (await rowan('listNotifications', {})).data.items.map((message) => message.template);
    expect(inbox).toContain('label_unreadable');
    expect(await jobsOf(world, 'extract_label')).toContainEqual(
      expect.objectContaining({ status: 'dead', attempts: 5 }),
    );
    expect(world.reported.splice(0)).toHaveLength(5);
    await world.close();
  });

  it('writes nothing when its lease ran out and another runner took over', async () => {
    const { labelReader } = createDemoProviders();
    let world: World | null = null;
    let calls = 0;
    world = await withProviders({
      labelReader: {
        ...labelReader,
        read: async (file, key) => {
          calls += 1;
          const result = await labelReader.read(file, key);
          if (calls === 1) {
            // Slower than its lease. Meanwhile a second runner does the same job.
            world?.passHours(0.05);
            await world?.settle();
          }
          return result;
        },
      },
    });
    const rowan = await world.as('rowan');
    const { evidenceId } = (await rowan('useSampleLabel', { body: { sampleLabelId: 'chilli-edamame' } }))
      .data;
    await rowan('startExtraction', { body: { evidenceId } });
    await world.settle();
    expect(calls).toBe(2);
    const inbox = (await rowan('listNotifications', {})).data.items.map((message) => message.template);
    expect(inbox.filter((template) => template === 'label_read')).toHaveLength(1);
    await world.close();
  });

  it('sends each message once, and only through channels the person allows', async () => {
    const { messages } = createDemoProviders();
    const sent: string[] = [];
    const world = await withProviders({
      messages: {
        ...messages,
        send: async (message) => {
          sent.push(`${message.channel}:${message.template}`);
          return messages.send(message);
        },
      },
    });
    await world.settle();
    sent.length = 0;
    const sami = await world.as('sami');
    const choose = (channel: 'email' | 'whatsapp', isEnabled: boolean) =>
      sami('updateNotificationPreference', { body: { channel, category: 'transactional', isEnabled } });
    await choose('email', false);
    await choose('whatsapp', true);
    await buy(sami, 'marina', [['tidewell', 'tahini:600', 1]]);
    await world.settle();
    await world.settle();

    expect(sent).toEqual(['whatsapp:order_placed']);
    const message = (await sami('listNotifications', {})).data.items.find(
      (entry) => entry.template === 'order_placed',
    );
    // "Simulated" and never "sent": nothing leaves a demo.
    expect(message?.channels).toEqual([
      { channel: 'email', outcome: 'no_permission' },
      { channel: 'web_push', outcome: 'no_permission' },
      { channel: 'whatsapp', outcome: 'simulated' },
    ]);
    await world.close();
  });

  it('confirms stock from a working feed, and reports a broken one only once', async () => {
    const world = await World.open();
    const [rowan, yusuf] = [await world.as('rowan'), await world.as('yusuf')];
    world.passHours(1);
    await world.settle();
    const offer = (await rowan('listSupplierOffers', {})).data.items[0];
    expect(offer?.stock).toMatchObject({ freshness: 'fresh', confirmedAt: world.now.toISOString() });

    world.passHours(1);
    await world.settle();
    const { connection } = (await yusuf('getSupplierOverview', {})).data;
    expect(connection).toMatchObject({ status: 'failing', lastError: 'SIMULATED_TIMEOUT' });
    const alerts = (await yusuf('listNotifications', {})).data.items.filter(
      (message) => message.template === 'supplier_feed_failed',
    );
    expect(alerts.length).toBeLessThanOrEqual(1);
    await world.close();
  });

  it('takes an offer off sale when nobody has counted it for three days', async () => {
    const world = await World.open();
    const [guest, elif] = [world.guest(), await world.as('elif')];
    const params = { ref: idOf.variant('roasted-edamame:120') };
    const query = { zoneId: idOf.zone('marina') };
    const own = async () =>
      (await guest('listProductOffers', { params, query })).data.offers.find(
        (offer) => offer.supplier.name === 'Lantern & Lentil Co.',
      );
    expect(await own()).toMatchObject({ isEligible: false, stock: 'not_confirmed' });
    const id = idOf.offer('lantern-lentil', 'roasted-edamame:120');
    const counted = (await elif('updateStock', { params: { id }, body: { onHand: 40 } })).data;
    expect(counted).toMatchObject({ outcome: 'applied', offer: { stock: { freshness: 'fresh' } } });
    expect(await own()).toMatchObject({ isEligible: true, stock: 'in_stock' });
    world.passHours(73);
    expect(await own()).toMatchObject({ isEligible: false, reasons: ['STOCK_NOT_CONFIRMED'] });

    // A report that was delayed on the way changes nothing.
    const sourceEventAt = new Date(world.now.getTime() - 200 * 60 * 60 * 1000).toISOString();
    const late = (await elif('updateStock', { params: { id }, body: { onHand: 1, sourceEventAt } })).data;
    expect(late).toMatchObject({ outcome: 'older_event', offer: { stock: { onHand: 40 } } });
    await world.close();
  });
});
