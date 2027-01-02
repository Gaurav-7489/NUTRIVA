import type { LabelContent, SampleLabel } from '@nutriva/integrations/simulated';
import { relabel, UPLOADABLE_LABELS } from '../catalogue/labels.ts';
import { LIVE_VARIANTS, type VariantFixture } from '../catalogue/variants.ts';
import { EARLIER_RECIPES, PROPOSALS, type ProposalSeed } from '../stories/proposals.ts';

/** The label a product was first approved with. Some have been corrected since. */
export function originalLabel(variant: VariantFixture): LabelContent {
  const earlier = EARLIER_RECIPES[variant.key];
  return earlier ? relabel(variant.key, earlier) : variant.label;
}
export const originalLabelId = (variant: VariantFixture): string => variant.key.replace(':', '-');
export const proposalLabelId = (proposal: ProposalSeed): string => `proposal-${proposal.key}`;

const READ_CORRECTLY = { misread: {}, confidence: {} };

/** Every label that any seeded evidence, or any upload in the demo, can point to. */
export const ALL_LABELS: readonly SampleLabel[] = [
  ...UPLOADABLE_LABELS,
  ...LIVE_VARIANTS.map((variant) => ({
    id: originalLabelId(variant),
    printed: originalLabel(variant),
    ...READ_CORRECTLY,
  })),
  ...PROPOSALS.map((proposal) => ({
    id: proposalLabelId(proposal),
    printed: proposal.label,
    ...(proposal.reading ?? READ_CORRECTLY),
  })),
];
