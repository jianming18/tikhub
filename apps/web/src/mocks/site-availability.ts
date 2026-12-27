import {
  defaultSiteAvailability,
  type SiteAvailability,
  type SiteAvailabilityInput,
  siteAvailabilitySchema,
  updateSiteAvailability,
} from "@tikhub/shared";

const state = globalThis as typeof globalThis & {
  tikhubSiteAvailability?: SiteAvailability;
};

export function mockSiteAvailability() {
  return siteAvailabilitySchema.parse(
    state.tikhubSiteAvailability ?? defaultSiteAvailability,
  );
}

export function updateMockSiteAvailability(input: SiteAvailabilityInput) {
  const { value } = updateSiteAvailability(mockSiteAvailability(), input);
  state.tikhubSiteAvailability = value;
}
