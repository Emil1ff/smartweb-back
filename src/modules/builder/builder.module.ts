import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { PagesController } from '@/modules/builder/controllers/pages.controller';
import { ComponentsController } from '@/modules/builder/controllers/components.controller';
import { ComponentBindingService } from '@/modules/builder/services/component-binding.service';
import { ComponentGridService } from '@/modules/builder/services/component-grid.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import { ComponentsService } from '@/modules/builder/services/components.service';
import { PagesService } from '@/modules/builder/services/pages.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [PagesController, ComponentsController],
  providers: [
    PagesService,
    ComponentRegistryService,
    ComponentGridService,
    ComponentBindingService,
    ComponentsService,
  ],
  exports: [ComponentRegistryService, ComponentGridService],
})
export class BuilderModule {}
