export const LANDING_INTERNAL_IDENTIFIERS = {
  panelKey: 'surface_landing',
  panelSlug: 'surface-landing',
  homePageKey: 'landing_home',
  pageKeyPrefix: 'landing_',
} as const;

export function isReservedLandingPanelIdentifier(key: string, slug: string) {
  return (
    key === LANDING_INTERNAL_IDENTIFIERS.panelKey ||
    slug === LANDING_INTERNAL_IDENTIFIERS.panelSlug
  );
}

export function isReservedLandingPageKey(key: string) {
  return key.startsWith(LANDING_INTERNAL_IDENTIFIERS.pageKeyPrefix);
}
