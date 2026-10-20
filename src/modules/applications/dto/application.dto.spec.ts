import { ValidationPipe } from '@nestjs/common';
import { ApplicationStatus } from '@prisma/client';
import { UpdateApplicationDto } from '@/modules/applications/dto/application.dto';

describe('UpdateApplicationDto lifecycle boundary', () => {
  it('rejects tenant attempts to patch status as a non-whitelisted field', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    await expect(
      pipe.transform(
        { version: 1, status: ApplicationStatus.SUSPENDED },
        { type: 'body', metatype: UpdateApplicationDto },
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});
