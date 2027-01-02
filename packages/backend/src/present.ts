import type { Zone } from '@nutriva/contracts';
import { suppliers } from '@nutriva/db';
import { type Locale, type Money, money } from '@nutriva/domain';
import type { Context } from './context.ts';
import { invalidField } from './problem.ts';

/** Falls back to English, never to an empty label, when a translation is missing. */
export const localised = (locale: Locale, en: string, ar: string | null): string =>
  locale === 'ar' && ar ? ar : en;

export const moneyOrNull = (amountMinor: number | null): Money | null =>
  amountMinor === null ? null : money(amountMinor);

export async function requireZone(context: Context, zoneId: string) {
  const zone = await suppliers.findZone(context.db, zoneId);
  if (!zone) throw invalidField('zoneId', 'Unknown delivery area');
  return zone;
}
export type ZoneRecord = Awaited<ReturnType<typeof requireZone>>;

export const findOptionalZone = (context: Context, zoneId: string | undefined): Promise<ZoneRecord | null> =>
  zoneId ? requireZone(context, zoneId) : Promise.resolve(null);

export const presentZone = (context: Context, zone: ZoneRecord): Zone => ({
  id: zone.id,
  code: zone.code,
  name: localised(context.locale, zone.nameEn, zone.nameAr),
});
