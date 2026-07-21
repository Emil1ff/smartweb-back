import { Module } from '@nestjs/common';
import { AuthModule } from '@/modules/auth/auth.module';
import { LiveGateway } from '@/modules/live/live.gateway';
import { OutboxLivePublisherService } from '@/modules/live/outbox-live-publisher.service';

@Module({
  imports: [AuthModule],
  providers: [LiveGateway, OutboxLivePublisherService],
  exports: [LiveGateway],
})
export class LiveModule {}
