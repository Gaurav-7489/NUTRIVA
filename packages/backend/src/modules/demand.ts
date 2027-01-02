import type { coreEndpoints } from '@nutriva/contracts';
import { operations } from '@nutriva/db';
import type { CategoryCode } from '@nutriva/domain';
import type { Context, HandlersOf } from '../context.ts';
import { findOptionalZone } from '../present.ts';
import { found, notFound } from '../problem.ts';
import { audit, emit } from '../record.ts';
import { requireFictionalEmail } from './suppliers.ts';

type RequestRow = Awaited<ReturnType<typeof operations.listProductRequests>>['items'][number];
type EnquiryRow = Awaited<ReturnType<typeof operations.listBusinessEnquiries>>['items'][number];

const presentRequest = ({ zoneName, zoneId: _, categoryCode, createdAt, ...request }: RequestRow) => ({
  ...request,
  categoryCode: categoryCode as CategoryCode | null,
  zone: zoneName,
  createdAt: createdAt.toISOString(),
});
const presentEnquiry = ({ zoneName, zoneId: _, consentedAt: __, createdAt, ...enquiry }: EnquiryRow) => ({
  ...enquiry,
  zone: zoneName,
  createdAt: createdAt.toISOString(),
});

type Triage = { readonly id: string; readonly status: 'reviewed' | 'resolved' };

async function triage(
  context: Context,
  table: 'operations.productRequests' | 'operations.businessEnquiries',
  { id, status }: Triage,
): Promise<void> {
  if (!(await operations.triageDemand(context.db, table, id, status))) throw notFound('Request');
  const entityType = table === 'operations.productRequests' ? 'product_request' : 'business_enquiry';
  await audit(context, { action: `demand.${status}`, entityType, entityId: id });
}

type DemandEndpoints = Pick<
  typeof coreEndpoints,
  | 'requestProduct'
  | 'sendBusinessEnquiry'
  | 'listProductRequests'
  | 'triageProductRequest'
  | 'listBusinessEnquiries'
  | 'triageBusinessEnquiry'
>;

export const demandHandlers: HandlersOf<DemandEndpoints> = {
  requestProduct: async (context, { body }) => {
    const { db, now: createdAt, locale } = context;
    const zone = await findOptionalZone(context, body.zoneId);
    const id = context.newId();
    const reference = context.newReference('PR');
    await operations.createProductRequest(db, {
      id,
      reference,
      wanted: body.wanted,
      categoryCode: body.categoryCode ?? null,
      zoneId: zone?.id ?? null,
      locale,
      createdAt,
    });
    await audit(context, { action: 'demand.product_requested', entityType: 'product_request', entityId: id });
    await emit(context, 'ProductRequested', { id, version: 1 }, { requestId: id, reference });
    return { reference };
  },

  sendBusinessEnquiry: async (context, { body }) => {
    const { db, now: createdAt } = context;
    requireFictionalEmail(context, body.contactEmail);
    const zone = await findOptionalZone(context, body.zoneId);
    const id = context.newId();
    const reference = context.newReference('BE');
    await operations.createBusinessEnquiry(db, {
      id,
      reference,
      organisationName: body.organisationName,
      contactEmail: body.contactEmail,
      interest: body.interest,
      monthlyQuantity: body.monthlyQuantity ?? null,
      zoneId: zone?.id ?? null,
      consentedAt: createdAt,
      createdAt,
    });
    await audit(context, { action: 'demand.enquiry_sent', entityType: 'business_enquiry', entityId: id });
    await emit(context, 'BusinessEnquiryReceived', { id, version: 1 }, { enquiryId: id, reference });
    return { reference };
  },

  listProductRequests: async (context, { query }) => {
    const page = await operations.listProductRequests(context.db, query);
    return { ...page, items: page.items.map(presentRequest) };
  },
  triageProductRequest: async (context, { params: { id }, body: { status } }) => {
    await triage(context, 'operations.productRequests', { id, status });
    return presentRequest(found(await operations.findProductRequest(context.db, id), 'Request'));
  },
  listBusinessEnquiries: async (context, { query }) => {
    const page = await operations.listBusinessEnquiries(context.db, query);
    return { ...page, items: page.items.map(presentEnquiry) };
  },
  triageBusinessEnquiry: async (context, { params: { id }, body: { status } }) => {
    await triage(context, 'operations.businessEnquiries', { id, status });
    return presentEnquiry(found(await operations.findBusinessEnquiry(context.db, id), 'Request'));
  },
};
