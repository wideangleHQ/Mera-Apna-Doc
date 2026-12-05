import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { LifecycleService } from './lifecycle.service';

/** How long readiness waits for the database before answering 503 (a hung DB must not hang the probe). */
const DB_PROBE_TIMEOUT_MS = 2000;

/**
 * Health endpoints (public, never rate-limited, never touch personal data).
 *  - GET /health/live  — liveness: the process and event loop respond. No database, so a database outage does not
 *                        make the platform restart healthy containers.
 *  - GET /health/ready — readiness: not shutting down AND the database answers within 2 s. Use for load-balancer
 *                        target health and deploy gates.
 *  - GET /health       — kept for compatibility (Phases 0–15): database connectivity.
 */
@ApiTags('Health')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: LifecycleService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Database connectivity (compatibility; prefer /health/ready)' })
  @ApiOkResponse({ schema: { example: { status: 'ok', database: 'up' } } })
  @ApiServiceUnavailableResponse({ description: 'Database unavailable' })
  async check(): Promise<{ status: 'ok'; database: 'up' }> {
    if (!(await this.databaseUp())) throw new ServiceUnavailableException('Database unavailable');
    return { status: 'ok', database: 'up' };
  }

  @Get('live')
  @ApiOperation({ summary: 'Liveness: the process is running (no dependencies checked)' })
  @ApiOkResponse({ schema: { example: { status: 'ok', uptimeSeconds: 42 } } })
  live(): { status: 'ok'; uptimeSeconds: number } {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness: accepting traffic (not draining, database reachable)' })
  @ApiOkResponse({ schema: { example: { status: 'ready', database: 'up' } } })
  @ApiServiceUnavailableResponse({ description: 'DRAINING or DATABASE_UNAVAILABLE' })
  async ready(): Promise<{ status: 'ready'; database: 'up' }> {
    if (this.lifecycle.draining) throw new ServiceUnavailableException({ code: 'DRAINING', message: 'This instance is shutting down.' });
    if (!(await this.databaseUp())) throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE', message: 'Database unavailable' });
    return { status: 'ready', database: 'up' };
  }

  private async databaseUp(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), DB_PROBE_TIMEOUT_MS);
      });
      await Promise.race([this.prisma.$queryRaw`SELECT 1`, timeout]);
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
