import { BadRequestException } from '@nestjs/common';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';

describe('SupportedLanguagePipe', () => {
  const pipe = new SupportedLanguagePipe();

  it('normalizes a supported language', () => {
    expect(pipe.transform('EN')).toBe('en');
  });

  it('rejects unsupported languages', () => {
    expect(() => pipe.transform('de')).toThrow(BadRequestException);
  });
});
