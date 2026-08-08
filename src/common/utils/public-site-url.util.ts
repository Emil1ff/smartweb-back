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

export function isLocalHostname(hostname: string) {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '127.0.0.1' ||
    normalized === '::1'
  );
}
