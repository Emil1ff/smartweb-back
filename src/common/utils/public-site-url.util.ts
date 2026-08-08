export function buildPublicSiteUrl(frontendUrl: string, hostname?: string) {
  const url = new URL(frontendUrl);

  if (hostname) {
    const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
    url.hostname = normalized;

    // *.localhost is a loopback origin too. During development it must keep
    // the Vite port; public/custom domains must use the default HTTP(S) port.
    if (!isLocalHostname(normalized)) url.port = '';
  }

  url.pathname = '/';
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

/**
 * Local platform mappings such as app.localhost are reachable only during
 * development. From a public frontend they use the path-based application
 * runtime, while real custom domains keep their own origin.
 */
export function buildApplicationSiteUrl(
  frontendUrl: string,
  applicationId: string,
  hostname?: string,
) {
  const frontend = new URL(frontendUrl);
  const normalized = hostname?.trim().toLowerCase().replace(/\.$/, '');
  const localMappingOnPublicFrontend = normalized
    ? isLocalHostname(normalized) && !isLocalHostname(frontend.hostname)
    : false;

  if (normalized && !localMappingOnPublicFrontend) {
    return buildPublicSiteUrl(frontendUrl, normalized);
  }

  frontend.pathname = `/app/${encodeURIComponent(applicationId)}/site`;
  frontend.search = '';
  frontend.hash = '';
  return frontend.toString().replace(/\/$/, '');
}

export function isLocalHostname(hostname: string) {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '127.0.0.1' ||
    normalized === '::1'
  );
}
