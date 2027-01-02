import type { DeliveryWindow } from './delivery.ts';
import type { CalendarDate } from './market-time.ts';
import { lineTotalMinor, sumMinor } from './money.ts';
import { compareText } from './ranking.ts';
import type { BasketStrategy, StorageClass } from './vocabulary.ts';

/** An eligible offer that could supply a line. It always sells the same variant as the line. */
export interface BasketOption {
  readonly offerId: string;
  readonly supplierId: string;
  readonly lane: StorageClass;
  readonly unitPriceMinor: number;
  readonly availableQuantity: number;
}

export interface BasketLine {
  readonly lineId: string;
  readonly quantity: number;
  readonly selectedOfferId: string;
  readonly options: readonly BasketOption[];
}

/** Terms for one delivery: one supplier, one temperature lane, one zone. */
export interface ShipmentTerms {
  readonly feeMinor: number;
  readonly freeOverMinor: number | null;
  readonly minimumOrderMinor: number;
  readonly window: DeliveryWindow;
}

export interface PlannedLine {
  readonly lineId: string;
  readonly offerId: string;
  readonly quantity: number;
  readonly unitPriceMinor: number;
  readonly lineTotalMinor: number;
}

export interface PlannedShipment {
  readonly key: string;
  readonly supplierId: string;
  readonly lane: StorageClass;
  readonly lines: readonly PlannedLine[];
  readonly itemsMinor: number;
  readonly deliveryMinor: number;
  readonly totalMinor: number;
  readonly window: DeliveryWindow;
}

export interface BasketPlan {
  readonly strategy: BasketStrategy;
  readonly shipments: readonly PlannedShipment[];
  readonly itemsMinor: number;
  readonly deliveryMinor: number;
  readonly totalMinor: number;
  /** When the whole basket has arrived: the latest date across its deliveries. */
  readonly completeBy: CalendarDate;
  readonly changedLineIds: readonly string[];
  /** False when the basket was too large to try every combination. */
  readonly optimal: boolean;
}

export type BasketProblem =
  | { readonly code: 'LINE_UNAVAILABLE'; readonly lineId: string }
  | { readonly code: 'INSUFFICIENT_STOCK'; readonly offerId: string; readonly available: number }
  | {
      readonly code: 'BELOW_MINIMUM_ORDER';
      readonly supplierId: string;
      readonly lane: StorageClass;
      readonly minimumMinor: number;
      readonly shortfallMinor: number;
    };

export type BasketOutcome =
  | { readonly plan: BasketPlan; readonly problems: readonly [] }
  | { readonly plan: null; readonly problems: readonly BasketProblem[] };

/** Different temperature lanes travel separately even when one supplier sells both. */
export function shipmentKey(supplierId: string, lane: StorageClass): string {
  return `${supplierId}:${lane}`;
}

const MAX_COMBINATIONS = 50_000;

type Draft = Omit<BasketPlan, 'strategy' | 'optimal'>;
type Evaluation = { draft: Draft; problems: null } | { draft: null; problems: BasketProblem[] };
type Terms = ReadonlyMap<string, ShipmentTerms>;

function evaluate(lines: readonly BasketLine[], choice: readonly BasketOption[], terms: Terms): Evaluation {
  const problems: BasketProblem[] = [];
  const demand = new Map<string, { quantity: number; available: number }>();
  const groups = new Map<string, { option: BasketOption; lines: PlannedLine[] }>();

  for (const [index, line] of lines.entries()) {
    const option = choice[index] as BasketOption;
    const wanted = (demand.get(option.offerId)?.quantity ?? 0) + line.quantity;
    demand.set(option.offerId, { quantity: wanted, available: option.availableQuantity });
    const key = shipmentKey(option.supplierId, option.lane);
    const group = groups.get(key) ?? { option, lines: [] };
    group.lines.push({
      lineId: line.lineId,
      offerId: option.offerId,
      quantity: line.quantity,
      unitPriceMinor: option.unitPriceMinor,
      lineTotalMinor: lineTotalMinor(option.unitPriceMinor, line.quantity),
    });
    groups.set(key, group);
  }

  for (const [offerId, { quantity, available }] of demand) {
    if (quantity > available) problems.push({ code: 'INSUFFICIENT_STOCK', offerId, available });
  }

  const shipments: PlannedShipment[] = [];
  for (const [key, { option, lines: groupLines }] of groups) {
    const { supplierId, lane } = option;
    const delivery = terms.get(key);
    if (!delivery) {
      problems.push(...groupLines.map(({ lineId }) => ({ code: 'LINE_UNAVAILABLE' as const, lineId })));
      continue;
    }
    const itemsMinor = sumMinor(groupLines.map((line) => line.lineTotalMinor));
    if (itemsMinor < delivery.minimumOrderMinor) {
      const minimumMinor = delivery.minimumOrderMinor;
      const shortfallMinor = minimumMinor - itemsMinor;
      problems.push({ code: 'BELOW_MINIMUM_ORDER', supplierId, lane, minimumMinor, shortfallMinor });
    }
    const isFree = delivery.freeOverMinor !== null && itemsMinor >= delivery.freeOverMinor;
    const deliveryMinor = isFree ? 0 : delivery.feeMinor;
    shipments.push({
      key,
      supplierId,
      lane,
      lines: groupLines,
      itemsMinor,
      deliveryMinor,
      totalMinor: itemsMinor + deliveryMinor,
      window: delivery.window,
    });
  }
  if (problems.length > 0) return { draft: null, problems };

  shipments.sort((a, b) => compareText(a.window.latest, b.window.latest) || compareText(a.key, b.key));
  const itemsMinor = sumMinor(shipments.map((shipment) => shipment.itemsMinor));
  const deliveryMinor = sumMinor(shipments.map((shipment) => shipment.deliveryMinor));
  return {
    problems: null,
    draft: {
      shipments,
      itemsMinor,
      deliveryMinor,
      totalMinor: itemsMinor + deliveryMinor,
      // Sorted by latest date just above, so the last delivery completes the basket.
      completeBy: shipments.at(-1)?.window.latest ?? '',
      changedLineIds: lines
        .filter((line, index) => choice[index]?.offerId !== line.selectedOfferId)
        .map((line) => line.lineId),
    },
  };
}

const byCost = (a: Draft, b: Draft) => a.totalMinor - b.totalMinor;
const byDate = (a: Draft, b: Draft) => compareText(a.completeBy, b.completeBy);
const byCount = (a: Draft, b: Draft) => a.shipments.length - b.shipments.length;

/** Objective first, then the documented tie-breaks. */
const OBJECTIVES = {
  cheapest: [byCost, byDate, byCount],
  fastest: [byDate, byCost, byCount],
  fewest_deliveries: [byCount, byCost, byDate],
} as const;

function signature(draft: Draft): string {
  return draft.shipments
    .flatMap((shipment) => shipment.lines.map((line) => `${line.lineId}=${line.offerId}`))
    .sort(compareText)
    .join('|');
}

/** Negative when `a` is better. Equal plans prefer fewer changes, then a stable order. */
function compareDrafts(strategy: keyof typeof OBJECTIVES, a: Draft, b: Draft): number {
  for (const compare of OBJECTIVES[strategy]) {
    const difference = compare(a, b);
    if (difference !== 0) return difference;
  }
  return a.changedLineIds.length - b.changedLineIds.length || compareText(signature(a), signature(b));
}

/**
 * Chooses which offer supplies each line. Small baskets are solved exactly by trying every valid
 * combination. Larger ones use a deterministic local search and say so through `optimal: false`.
 * The result is a proposal: nothing changes until the customer confirms it.
 */
export function planBasket(
  lines: readonly BasketLine[],
  terms: Terms,
  strategy: BasketStrategy,
  maxCombinations: number = MAX_COMBINATIONS,
): BasketOutcome {
  const usable = lines.map((line) => ({
    ...line,
    options: line.options.filter((option) => terms.has(shipmentKey(option.supplierId, option.lane))),
  }));
  const selected = usable.map((line) =>
    line.options.find((option) => option.offerId === line.selectedOfferId),
  );

  const missing = usable.filter((line, index) =>
    strategy === 'as_selected' ? !selected[index] : line.options.length === 0,
  );
  if (missing.length > 0) {
    return { plan: null, problems: missing.map(({ lineId }) => ({ code: 'LINE_UNAVAILABLE', lineId })) };
  }

  if (strategy === 'as_selected') {
    const result = evaluate(usable, selected as BasketOption[], terms);
    return result.draft
      ? { plan: { ...result.draft, strategy, optimal: true }, problems: [] }
      : { plan: null, problems: result.problems };
  }

  const combinations = usable.reduce((total, line) => total * line.options.length, 1);
  const exact = combinations <= maxCombinations;
  const best = exact ? searchAll(usable, terms, strategy) : searchLocally(usable, terms, strategy);
  if (best) return { plan: { ...best, strategy, optimal: exact }, problems: [] };

  // No combination works. Explain it using the customer's own choice where that is possible.
  const fallback = usable.map((line, index) => selected[index] ?? (line.options[0] as BasketOption));
  const { problems } = evaluate(usable, fallback, terms);
  return { plan: null, problems: problems ?? [] };
}

function searchAll(
  lines: readonly BasketLine[],
  terms: Terms,
  strategy: keyof typeof OBJECTIVES,
): Draft | null {
  const choice: BasketOption[] = [];
  let best: Draft | null = null;
  const visit = (index: number) => {
    const line = lines[index];
    if (!line) {
      const { draft } = evaluate(lines, choice, terms);
      if (draft && (!best || compareDrafts(strategy, draft, best) < 0)) best = draft;
      return;
    }
    for (const option of line.options) {
      choice[index] = option;
      visit(index + 1);
    }
  };
  visit(0);
  return best;
}

/** Hill climbing from several starting points, including "everything from one supplier". */
function searchLocally(
  lines: readonly BasketLine[],
  terms: Terms,
  strategy: keyof typeof OBJECTIVES,
): Draft | null {
  const byPrice = (line: BasketLine) =>
    [...line.options].sort(
      (a, b) => a.unitPriceMinor - b.unitPriceMinor || compareText(a.offerId, b.offerId),
    );
  const cheapestEach = lines.map((line) => byPrice(line)[0] as BasketOption);
  const keys = [
    ...new Set(lines.flatMap((line) => line.options.map((o) => shipmentKey(o.supplierId, o.lane)))),
  ];
  const starts = [
    cheapestEach,
    lines.map(
      (line, index) =>
        line.options.find((option) => option.offerId === line.selectedOfferId) ??
        (cheapestEach[index] as BasketOption),
    ),
    ...keys
      .sort(compareText)
      .map((key) =>
        lines.map(
          (line, index) =>
            byPrice(line).find((option) => shipmentKey(option.supplierId, option.lane) === key) ??
            (cheapestEach[index] as BasketOption),
        ),
      ),
  ];

  let best: Draft | null = null;
  for (const start of starts) {
    const choice = [...start];
    let current = evaluate(lines, choice, terms).draft;
    let improved = true;
    while (improved) {
      improved = false;
      for (const [index, line] of lines.entries()) {
        for (const option of line.options) {
          const previous = choice[index] as BasketOption;
          if (option.offerId === previous.offerId) continue;
          choice[index] = option;
          const { draft } = evaluate(lines, choice, terms);
          if (draft && (!current || compareDrafts(strategy, draft, current) < 0)) {
            current = draft;
            improved = true;
          } else {
            choice[index] = previous;
          }
        }
      }
    }
    if (current && (!best || compareDrafts(strategy, current, best) < 0)) best = current;
  }
  return best;
}
