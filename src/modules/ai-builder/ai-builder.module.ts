import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { IntegrationsModule } from '@/modules/integrations/integrations.module';
import { AiBuilderController } from '@/modules/ai-builder/controllers/ai-builder.controller';
import { AiBuilderOpenAiService } from '@/modules/ai-builder/services/ai-builder-openai.service';
import { AiBuilderService } from '@/modules/ai-builder/services/ai-builder.service';
import { RecordsModule } from '@/modules/records/records.module';

@Module({
  imports: [ApplicationsModule, IntegrationsModule, RecordsModule],
  controllers: [AiBuilderController],
  providers: [AiBuilderOpenAiService, AiBuilderService],
})
export class AiBuilderModule {}
