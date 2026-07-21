import { Test } from '@nestjs/testing';
import { AppModule } from '@/app.module';

describe('AppModule dependency graph', () => {
  it('resolves all providers without missing dependencies', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    expect(moduleRef).toBeDefined();
    await moduleRef.close();
  });
});
