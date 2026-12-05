import { BadRequestException, INestApplication, ValidationError, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { requestContextMiddleware } from './common/request-context';
import type { Env } from './config/env';

export const API_PREFIX = 'api/v1';

/** Flattens nested class-validator errors to [{ field: 'bankDetails.ifsc', errors: [...] }]. */
function flattenValidationErrors(errors: ValidationError[], parent = ''): { field: string; errors: string[] }[] {
  return errors.flatMap((e) => {
    const field = parent ? `${parent}.${e.property}` : e.property;
    const own = e.constraints ? [{ field, errors: Object.values(e.constraints) }] : [];
    return [...own, ...flattenValidationErrors(e.children ?? [], field)];
  });
}

/** Shared by main.ts and the e2e tests so both run the exact same app configuration. */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService<Env, true>);

  (app as NestExpressApplication).set('trust proxy', 1); // correct client IPs behind one load balancer
  // Correlation id + async request scope first, so every later log line and audit entry can carry it.
  app.use(requestContextMiddleware({ logRequests: config.get('REQUEST_LOGGING', { infer: true }) }));
  app.use(helmet());
  app.enableCors({ origin: config.get('CORS_ORIGINS', { infer: true }), credentials: true, exposedHeaders: ['X-Request-Id', 'Content-Disposition'] });
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) =>
        new BadRequestException({ message: 'Validation failed', details: flattenValidationErrors(errors) }),
    }),
  );
  app.enableShutdownHooks();
}

export function setupSwagger(app: INestApplication): void {
  const doc = new DocumentBuilder()
    .setTitle('MeraApnaDoc API')
    .setDescription('Backend API for the MeraApnaDoc doctor consultation platform.')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc), {
    jsonDocumentUrl: 'api/docs/openapi.json',
  });
}
