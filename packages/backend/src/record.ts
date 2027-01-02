import type { Actor } from '@nutriva/auth';
import { type EventPayload, type EventType, eventPayloads } from '@nutriva/contracts';
import { operations } from '@nutriva/db';
import type { Context } from './context.ts';

function auditActor(actor: Actor) {
  return {
    actorKind: actor.kind,
    actorId: 'userId' in actor ? actor.userId : null,
    organisationId: actor.kind === 'supplier' ? actor.organisationId : null,
  };
}

interface AuditEntry {
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason?: string | null;
  /** Safe fields only. Contact details, tokens and evidence never belong here. */
  readonly before?: unknown;
  readonly after?: unknown;
}

/** Commits or rolls back together with the change it describes. */
export function audit(context: Context, entry: AuditEntry): Promise<void> {
  const { db, requestId, now: occurredAt, actor } = context;
  return operations.recordAudit(db, { requestId, occurredAt, ...auditActor(actor), ...entry });
}

interface Subject {
  readonly id: string;
  readonly version: number;
  /** The supplier organisation, when the event concerns exactly one. */
  readonly tenantId?: string;
}

/** Queues an event for the job runner. Nobody can see it before the change itself is committed. */
export function emit<Type extends EventType>(
  context: Context,
  eventType: Type,
  subject: Subject,
  payload: EventPayload<Type>,
): Promise<void> {
  return operations.appendEvent(context.db, {
    id: context.newId(),
    eventType,
    aggregateId: subject.id,
    aggregateVersion: subject.version,
    tenantId: subject.tenantId ?? null,
    requestId: context.requestId,
    payload: eventPayloads[eventType].parse(payload),
    occurredAt: context.now,
  });
}
