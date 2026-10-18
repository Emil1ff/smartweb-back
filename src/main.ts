import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '@/app.module';
import { HttpExceptionFilter } from '@/common/filters/http-exception.filter';
import helmet from 'helmet';

type DocumentedOperation = {
  responses: unknown;
  security?: Array<Record<string, string[]>>;
  'x-auth-mode'?: unknown;
};

function isDocumentedOperation(value: unknown): value is DocumentedOperation {
  return typeof value === 'object' && value !== null && 'responses' in value;
}

async function bootstrap() {
  // Provider webhooks must be verified against the exact bytes received.
  // Nest keeps the parsed body while exposing the original Buffer on req.rawBody.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const configService = app.get(ConfigService);
  app.setGlobalPrefix(configService.get<string>('app.apiPrefix', 'api'));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // The demo deployment currently serves HTTP only. Helmet enables
          // this directive by default, which would make browsers request the
          // Swagger assets over unavailable HTTPS and leave a blank page.
          'upgrade-insecure-requests': null,
        },
      },
    }),
  );
  const configuredOrigins = configService
    .get<string>('CORS_ORIGINS', 'http://localhost:3001')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: configuredOrigins,
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'x-request-id',
      'x-qr-browser-secret',
    ],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  const port = configService.get<number>('app.port', 3000);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Smart Back IAM')
    .setDescription('Identity and Access Management API for Smart Web')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  document.security = [{ bearer: [] }];
  const methods = [
    'get',
    'post',
    'put',
    'patch',
    'delete',
    'options',
    'head',
  ] as const;
  for (const path of Object.values(document.paths)) {
    for (const method of methods) {
      const documentedOperation: unknown = path?.[method];
      if (!isDocumentedOperation(documentedOperation)) continue;
      if (documentedOperation['x-auth-mode'] === 'public')
        documentedOperation.security = [];
      if (documentedOperation['x-auth-mode'] === 'optional')
        documentedOperation.security = [{}, { bearer: [] }];
      delete documentedOperation['x-auth-mode'];
    }
  }
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  await app.listen(port);
}
void bootstrap();
