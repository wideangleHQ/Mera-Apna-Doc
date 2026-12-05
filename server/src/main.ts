import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, setupSwagger } from './app.setup';
import { createAppLogger, installProcessHandlers } from './common/app-logger';
import type { Env } from './config/env';

async function bootstrap() {
  installProcessHandlers('Bootstrap');
  // rawBody: payment webhooks are authenticated by an HMAC over the exact bytes received.
  const app = await NestFactory.create(AppModule, { rawBody: true, logger: createAppLogger() });
  configureApp(app);

  const config = app.get(ConfigService<Env, true>);
  if (config.get('NODE_ENV', { infer: true }) !== 'production') setupSwagger(app);

  const port = config.get('PORT', { infer: true });
  await app.listen(port);
  Logger.log(`API listening on port ${port} (/api/v1; health: /api/v1/health/live, /api/v1/health/ready)`, 'Bootstrap');
}

void bootstrap();
