import {
  CATEGORY_CODES,
  CURRENCY,
  DIET_CODES,
  LOCALES,
  MEASURE_UNITS,
  STORAGE_CLASSES,
} from '@nutriva/domain';
import { z } from 'zod';

export const idSchema = z.uuid();
export const timestampSchema = z.iso.datetime();
export const calendarDateSchema = z.iso.date();
export const localeSchema = z.enum(LOCALES);
export const categoryCodeSchema = z.enum(CATEGORY_CODES);
export const storageClassSchema = z.enum(STORAGE_CLASSES);
export const dietCodeSchema = z.enum(DIET_CODES);
export const measureUnitSchema = z.enum(MEASURE_UNITS);
export const versionSchema = z.int().min(1);

export const moneySchema = z.object({
  /** Whole fils. AED 12.50 is 1250. */
  amountMinor: z.int(),
  currency: z.literal(CURRENCY),
});
export const priceSchema = moneySchema.extend({ amountMinor: z.int().min(1).max(10_000_000) });

export const packSchema = z.object({ quantity: z.number().positive(), unit: measureUnitSchema });
export const deliveryWindowSchema = z.object({ earliest: calendarDateSchema, latest: calendarDateSchema });
export const namedReferenceSchema = z.object({ id: idSchema, name: z.string() });
export const zoneSchema = z.object({ id: idSchema, code: z.string(), name: z.string() });
export type Zone = z.infer<typeof zoneSchema>;

/** Single-line text typed by a person. Control characters are refused, not silently removed. */
export const textSchema = (maximum: number, minimum = 1) =>
  z
    .string()
    .trim()
    .min(minimum)
    .max(maximum)
    .regex(/^[^\p{Cc}]*$/u, 'Must not contain control characters');
export const noteSchema = z.string().trim().min(3).max(1_000);

/** `?category=snacks,bakery` */
export const listQuery = <Item extends z.ZodType>(item: Item, maximum = 20) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value),
    z.array(item).max(maximum).default([]),
  );
export const flagQuery = z.stringbool().default(false);
export const cursorSchema = z.string().max(200);

export const pageQuery = {
  cursor: cursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(48).default(24),
};
export const pageOf = <Item extends z.ZodType>(item: Item) =>
  z.object({ items: z.array(item), total: z.int().min(0), nextCursor: cursorSchema.nullable() });
export const listOf = <Item extends z.ZodType>(item: Item) => z.object({ items: z.array(item) });
