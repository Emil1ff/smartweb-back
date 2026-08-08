import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import type { UpdatePlatformMarketingDto } from '@/modules/platform-marketing/dto/platform-marketing.dto';
import { defaultPlatformMarketingTranslations } from '@/modules/platform-marketing/platform-marketing.defaults';

const PAGE_ID = 'primary';

@Injectable()
export class PlatformMarketingService {
  constructor(private readonly prisma: PrismaService) {}

  async publicPage(lang: string) {
    const language = resolveLanguage(lang);
    const page = await this.page();
    const translations = this.object(page.content);
    const content =
      translations[language] ??
      translations.az ??
      defaultPlatformMarketingTranslations().az;
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'platform.marketing.retrieved',
      data: {
        content,
        revision: page.revision,
        isPublished: page.isPublished,
        updatedAt: page.updatedAt,
      },
    });
  }

  async adminPage(lang: string) {
    const page = await this.page();
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'platform.marketing.retrieved',
      data: {
        translations: page.content,
        revision: page.revision,
        isPublished: page.isPublished,
        updatedAt: page.updatedAt,
      },
    });
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    dto: UpdatePlatformMarketingDto,
  ) {
    const page = await this.page();
    if (page.revision !== dto.expectedRevision)
      throw new ConflictException({
        code: 'PLATFORM_MARKETING_REVISION_CONFLICT',
        message: 'Marketing page changed after the editor loaded it.',
        currentRevision: page.revision,
      });

    const normalized = this.validateContent(dto.content);
    const translations = {
      ...this.object(page.content),
      [dto.locale]: normalized,
    };
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.platformMarketingPage.updateMany({
        where: { id: PAGE_ID, revision: dto.expectedRevision },
        data: {
          content: translations as Prisma.InputJsonValue,
          ...(dto.isPublished === undefined
            ? {}
            : { isPublished: dto.isPublished }),
          updatedById: actor.id,
          revision: { increment: 1 },
        },
      });
      if (updated.count !== 1)
        throw new ConflictException({
          code: 'PLATFORM_MARKETING_REVISION_CONFLICT',
          message: 'Marketing page changed while it was being saved.',
        });
      const current = await tx.platformMarketingPage.findUniqueOrThrow({
        where: { id: PAGE_ID },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: 'PLATFORM_MARKETING_UPDATED',
          resource: 'PlatformMarketingPage',
          resourceId: PAGE_ID,
          status: 'SUCCESS',
          description: `Root updated SmartWeb marketing content for ${dto.locale}.`,
          oldValue: {
            locale: dto.locale,
            revision: page.revision,
            isPublished: page.isPublished,
          },
          newValue: {
            locale: dto.locale,
            revision: current.revision,
            isPublished: current.isPublished,
          },
        },
      });
      return current;
    });

    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'platform.marketing.updated',
      data: {
        translations: result.content,
        revision: result.revision,
        isPublished: result.isPublished,
        updatedAt: result.updatedAt,
      },
    });
  }

  private async page() {
    const page = await this.prisma.platformMarketingPage.upsert({
      where: { id: PAGE_ID },
      update: {},
      create: {
        id: PAGE_ID,
        content:
          defaultPlatformMarketingTranslations() as unknown as Prisma.InputJsonValue,
      },
    });

    // A previous Windows shell based seed could persist UTF-8 text as replacement
    // characters. Never serve irreversibly corrupted public copy; restore the
    // version-controlled multilingual baseline once and keep later valid edits.
    if (JSON.stringify(page.content).includes('\uFFFD')) {
      return this.prisma.platformMarketingPage.update({
        where: { id: PAGE_ID },
        data: {
          content:
            defaultPlatformMarketingTranslations() as unknown as Prisma.InputJsonValue,
          revision: { increment: 1 },
          updatedById: null,
        },
      });
    }

    return page;
  }

  private validateContent(content: Record<string, unknown>) {
    const serialized = JSON.stringify(content);
    if (serialized.length > 120_000)
      throw new BadRequestException({
        code: 'PLATFORM_MARKETING_CONTENT_TOO_LARGE',
        message: 'Marketing content exceeds the 120 KB limit.',
      });
    const required = [
      'meta',
      'brand',
      'navigation',
      'hero',
      'features',
      'pricing',
      'faq',
      'cta',
      'footer',
    ];
    const missing = required.filter((key) => !content[key]);
    if (missing.length)
      throw new BadRequestException({
        code: 'PLATFORM_MARKETING_CONTENT_INVALID',
        message: `Missing marketing sections: ${missing.join(', ')}.`,
      });
    return JSON.parse(serialized) as Prisma.InputJsonObject;
  }

  private object(value: Prisma.JsonValue): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
  }
}
