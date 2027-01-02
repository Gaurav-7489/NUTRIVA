import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId, operations } from '@nutriva/db';
import {
  createMemoryDatabase,
  DatabaseInUseError,
  MigrationError,
  migrate,
  openEmbeddedDatabase,
  readMigrations,
} from '@nutriva/db/embedded';
import { clearDemoData, NotADemoDatabaseError } from '@nutriva/db/seeding';
import * as domain from '@nutriva/domain';
import { idOf } from '@nutriva/test-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderDatabaseTypes } from '../../scripts/generate-db-types.ts';
import { aed, World } from './support/world.ts';

let world: World;
beforeAll(async () => {
  world = await World.open();
});
afterAll(() => world.close());

const run = (sql: string) => world.database.raw.exec(sql);

describe('the schema', () => {
  it('matches the generated types', async () => {
    const generated = new URL('../../packages/db/src/generated/database.ts', import.meta.url);
    const actual = await renderDatabaseTypes(world.database);
    expect(actual, 'Run "pnpm generate:db"').toBe(readFileSync(generated, 'utf8'));
  });

  it('allows exactly the values that the domain knows', async () => {
    const { rows } = await world.database.raw.query<{ name: string; definition: string }>(
      `select c.conrelid::regclass || '.' || a.attname as name, pg_get_constraintdef(c.oid) as definition
       from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       where c.contype = 'c' and cardinality(c.conkey) = 1`,
    );
    const allowed = (column: string) => {
      const definition = rows.find((row) => row.name === column && row.definition.includes('::text'));
      return [...(definition?.definition.matchAll(/'([^']+)'::text/g) ?? [])].map((match) => match[1]).sort();
    };
    const pairs: [string, readonly string[]][] = [
      ['catalogue.product_revisions.status', domain.REVISION_STATUSES],
      ['catalogue.product_revisions.storage_class', domain.STORAGE_CLASSES],
      ['catalogue.nutrition_facts.nutrient', domain.NUTRIENTS],
      ['catalogue.nutrition_facts.basis', domain.NUTRITION_BASES],
      ['catalogue.nutrition_facts.status', domain.FACT_STATUSES],
      ['catalogue.revision_allergens.allergen', domain.ALLERGEN_CODES],
      ['catalogue.revision_allergens.declaration', domain.ALLERGEN_DECLARATIONS],
      ['catalogue.product_variants.status', domain.VARIANT_STATUSES],
      ['supply.suppliers.status', domain.SUPPLIER_STATUSES],
      ['supply.supplier_documents.kind', domain.DOCUMENT_KINDS],
      ['supply.supplier_documents.status', domain.DOCUMENT_STATUSES],
      ['commerce.supplier_orders.status', domain.SUPPLIER_ORDER_STATUSES],
      ['commerce.orders.status', domain.ORDER_STATUSES],
      ['commerce.orders.payment_status', domain.PAYMENT_STATUSES],
      ['commerce.order_exceptions.kind', domain.ORDER_EXCEPTION_KINDS],
      ['identity.staff_roles.role', domain.STAFF_ROLES],
      ['operations.notification_preferences.channel', domain.NOTIFICATION_CHANNELS],
    ];
    for (const [column, vocabulary] of pairs) expect(allowed(column), column).toEqual([...vocabulary].sort());
  });
});

describe('the database itself', () => {
  it('never changes or removes history', async () => {
    const rowan = await world.as('rowan');
    const params = { id: idOf.offer('tidewell', 'tahini:600') };
    await rowan('updateOffer', { params, body: { expectedVersion: 1, price: aed(30) } });
    await rowan('updateStock', { params, body: { onHand: 12 } });
    for (const table of [
      'operations.audit_logs',
      'commerce.order_events',
      'commerce.payment_events',
      'catalogue.review_decisions',
      'supply.stock_events',
      'supply.price_history',
    ]) {
      await expect(run(`delete from ${table}`), table).rejects.toThrow(/append-only/i);
    }
    await expect(run(`update commerce.order_events set reason = 'rewritten'`)).rejects.toThrow(
      /append-only/i,
    );
  });

  it('keeps an approved label as it was approved', async () => {
    const revision = idOf.revision('halloumi:225', 1);
    await expect(
      run(`update catalogue.nutrition_facts set value = 99 where revision_id = '${revision}'`),
    ).rejects.toThrow(/locked/i);
    await expect(
      run(`delete from catalogue.revision_allergens where revision_id = '${revision}'`),
    ).rejects.toThrow(/locked/i);
  });

  it('does not let a product go live without its own published label', async () => {
    const { rows } = await world.database.raw.query<{ id: string; variant_id: string }>(
      `select id, variant_id from catalogue.product_revisions where status = 'draft' limit 1`,
    );
    const [draft] = rows;
    const goLive = (revisionId: string | undefined) =>
      run(`update catalogue.product_variants set status = 'published', published_revision_id = '${revisionId}'
           where id = '${draft?.variant_id}'`);
    await expect(goLive(draft?.id)).rejects.toThrow(/without a published label/);
    await expect(goLive(idOf.revision('halloumi:225', 1))).rejects.toThrow(/foreign key/);
    await expect(
      run(`update catalogue.product_revisions set status = 'published' where id = '${draft?.id}'`),
    ).rejects.toThrow(/was not approved/);
    await expect(
      run(`update catalogue.product_revisions set status = 'archived'
           where id = '${idOf.revision('halloumi:225', 1)}'`),
    ).rejects.toThrow(/without a published label/);
  });

  it('refuses an order whose parts do not add up', async () => {
    await expect(
      run(`update commerce.orders set items_minor = items_minor + 1, total_minor = total_minor + 1
           where id = (select id from commerce.orders limit 1)`),
    ).rejects.toThrow(/does not equal the sum/);
  });

  it('refuses impossible amounts', async () => {
    const offer = idOf.offer('tidewell', 'tahini:600');
    for (const change of ['on_hand = -1', 'reserved = -1']) {
      await expect(
        run(`update supply.stock_records set ${change} where offer_id = '${offer}'`),
        change,
      ).rejects.toThrow(/check/i);
    }
  });
});

describe('transactions', () => {
  it('do not see each other’s unfinished work', async () => {
    const { store } = world.database;
    const name = 'Written but never committed';
    const wanted = { reference: 'PR-TEST', wanted: name, locale: 'en', createdAt: world.now } as const;
    let isWritten = () => {};
    const written = new Promise<void>((resolve) => {
      isWritten = resolve;
    });
    const failing = store.transaction(async (tx) => {
      await operations.createProductRequest(tx, { id: newId(), categoryCode: null, zoneId: null, ...wanted });
      isWritten();
      await new Promise((resolve) => setTimeout(resolve, 50));
      throw new Error('undone');
    });
    await written;
    const read = operations.listProductRequests(world.db, { limit: 48 });
    await expect(failing).rejects.toThrow('undone');
    expect((await read).items.map((item) => item.wanted)).not.toContain(name);
  });
});

describe('migrations', () => {
  it('apply once, and refuse a file that changed afterwards', async () => {
    const database = await createMemoryDatabase();
    const migrations = readMigrations();
    expect(migrations.map((migration) => migration.version)).toEqual(
      migrations.map((_, index) => String(index + 1).padStart(4, '0')),
    );
    expect(await migrate(database.raw)).toBe(0);
    const [first, ...rest] = migrations;
    const edited = [{ ...(first as (typeof migrations)[number]), checksum: 'edited' }, ...rest];
    await expect(migrate(database.raw, edited)).rejects.toThrow(MigrationError);
    await database.close();
  });
});

describe('a reset', () => {
  it('is refused by any database that is not marked as a demo', async () => {
    const own = await World.open();
    const reset = () => own.database.store.transaction((tx) => clearDemoData(tx));
    await own.db.updateTable('operations.environment').set({ mode: 'production' }).execute();
    await expect(reset()).rejects.toThrow(NotADemoDatabaseError);
    // Even somebody with direct access is stopped by the history tables.
    await expect(own.database.raw.exec('truncate operations.audit_logs')).rejects.toThrow();
    await own.db.deleteFrom('operations.environment').execute();
    await expect(reset()).rejects.toThrow(/not marked as a demo/);
    const users = await own.db.selectFrom('identity.users').select('id').execute();
    expect(users.length).toBeGreaterThan(0);
    await own.close();
  });
});

describe('the data directory', () => {
  it('has one owner at a time, and recovers when the last one was killed', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'nutriva-lock-'));
    const directory = join(parent, 'demo');
    const first = await openEmbeddedDatabase(directory);
    await expect(openEmbeddedDatabase(directory)).rejects.toThrow(DatabaseInUseError);
    await first.close();
    // No process has this number, as after a crash.
    writeFileSync(`${directory}.lock`, '999999999');
    const second = await openEmbeddedDatabase(directory);
    await second.close();
    rmSync(parent, { recursive: true });
  });
});
