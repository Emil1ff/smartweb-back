import {
  buildGoogleUsernameBase,
  isLegacyGoogleUsername,
} from '@/modules/auth/utils/google-username.util';

describe('Google username utilities', () => {
  it('builds a readable username from the Google profile name', () => {
    expect(
      buildGoogleUsernameBase({
        email: 'fallback398@gmail.com',
        firstName: 'Emil',
        lastName: 'Həsənov',
      }),
    ).toBe('emilhesenov');
  });

  it('uses the email local part when profile names are unavailable', () => {
    expect(
      buildGoogleUsernameBase({ email: 'emil.hesenov398@gmail.com' }),
    ).toBe('emilhesenov398');
  });

  it('only identifies generated legacy Google usernames', () => {
    expect(isLegacyGoogleUsername('google_aac13519bcd852b78cbe')).toBe(true);
    expect(isLegacyGoogleUsername('emilhasenov')).toBe(false);
  });
});
