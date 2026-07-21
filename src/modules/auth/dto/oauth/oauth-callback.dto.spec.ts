import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OAuthCallbackDto } from '@/modules/auth/dto/oauth/oauth-callback.dto';

describe('OAuthCallbackDto', () => {
  it('accepts the standard parameters returned by Google', async () => {
    const dto = plainToInstance(OAuthCallbackDto, {
      state: 'state-value',
      code: 'authorization-code',
      iss: 'https://accounts.google.com',
      scope: 'openid email profile',
      authuser: '0',
      prompt: 'consent',
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('accepts Google cancellation details', async () => {
    const dto = plainToInstance(OAuthCallbackDto, {
      state: 'state-value',
      error: 'access_denied',
      error_description: 'The user denied access',
      error_uri: 'https://developers.google.com/identity/protocols/oauth2',
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });
});
