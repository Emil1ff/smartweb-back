import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { PagesController } from '@/modules/builder/controllers/pages.controller';
import { PagesService } from '@/modules/builder/services/pages.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [PagesController],
  providers: [PagesService],
})
export class BuilderModule {}
