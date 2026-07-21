import {
  Controller,
  Get,
  HttpCode,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { SystemHealthService } from '@/modules/system/system-health.service';

@ApiTags('System health')
@Controller('health')
export class SystemController {
  constructor(private readonly health: SystemHealthService) {}

  @Get('live')
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'Process liveness probe' })
  liveness() {
    return {
      success: true,
      status: 'alive',
      service: 'smart-back',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @Public()
  @ApiOperation({ summary: 'Database and Redis readiness probe' })
  @ApiResponse({
    status: 200,
    description: 'All required dependencies are ready.',
  })
  @ApiResponse({
    status: 503,
    description: 'At least one required dependency is unavailable.',
  })
  async readiness() {
    const result = await this.health.readiness();
    const body = {
      success: result.ready,
      status: result.ready ? 'ready' : 'not_ready',
      service: 'smart-back',
      checks: result.checks,
      timestamp: new Date().toISOString(),
    };
    if (!result.ready)
      throw new ServiceUnavailableException({
        code: 'SYSTEM_NOT_READY',
        message: 'One or more required dependencies are unavailable.',
        checks: result.checks,
      });
    return body;
  }
}
