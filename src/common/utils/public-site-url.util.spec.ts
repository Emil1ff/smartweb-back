import {
  buildApplicationSiteUrl,
  buildPublicSiteUrl,
  isLocalHostname,
} from './public-site-url.util';

describe('public site URL utilities', () => {
  it.each(['localhost', 'app.localhost', 'APP.LOCALHOST.', '127.0.0.1', '::1'])(
    'recognizes %s as a local hostname',
    (hostname) => expect(isLocalHostname(hostname)).toBe(true),
  );

  it('keeps the frontend development port for localhost subdomains', () => {
    expect(
      buildPublicSiteUrl(
        'http://localhost:3001',
        'smartcare-hospital-system-843462789.localhost',
      ),
    ).toBe('http://smartcare-hospital-system-843462789.localhost:3001');
  });

  it('removes the development port for public domains', () => {
    expect(buildPublicSiteUrl('http://localhost:3001', 'hospital.az')).toBe(
      'http://hospital.az',
    );
  });

  it('uses the path runtime for a localhost mapping on a public frontend', () => {
    expect(
      buildApplicationSiteUrl(
        'https://smartwebaz.netlify.app',
        'smartcare-hospital',
        'hospital.localhost',
      ),
    ).toBe('https://smartwebaz.netlify.app/sites/smartcare-hospital');
  });

  it('keeps a real custom domain as the public site origin', () => {
    expect(
      buildApplicationSiteUrl(
        'https://smartwebaz.netlify.app',
        'smartcare-hospital',
        'hospital.az',
      ),
    ).toBe('https://hospital.az');
  });
});
