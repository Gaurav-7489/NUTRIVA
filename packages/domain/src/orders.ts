import { sumMinor } from './money.ts';
import type { OrderStatus, SupplierOrderStatus } from './vocabulary.ts';

const CLOSED_WITHOUT_DELIVERY: readonly SupplierOrderStatus[] = ['rejected', 'cancelled'];
const ARRIVED: readonly SupplierOrderStatus[] = ['delivered', 'completed'];

export function isClosedWithoutDelivery(status: SupplierOrderStatus): boolean {
  return CLOSED_WITHOUT_DELIVERY.includes(status);
}

/** The customer's order status is always derived from its supplier orders, never set directly. */
export function projectOrderStatus(children: readonly SupplierOrderStatus[]): OrderStatus {
  const live = children.filter((status) => !isClosedWithoutDelivery(status));
  if (children.length > 0 && live.length === 0) return 'cancelled';
  if (live.every((status) => status === 'awaiting_acceptance')) return 'placed';
  if (live.every((status) => status === 'completed')) return 'completed';
  if (live.every((status) => ARRIVED.includes(status))) return 'delivered';
  if (live.some((status) => ARRIVED.includes(status))) return 'partially_delivered';
  return 'in_progress';
}

/** Items and delivery for every part of the order the customer paid for but will not receive. */
export function refundDueMinor(
  children: ReadonlyArray<{ readonly status: SupplierOrderStatus; readonly totalMinor: number }>,
): number {
  return sumMinor(
    children.filter((child) => isClosedWithoutDelivery(child.status)).map((child) => child.totalMinor),
  );
}
