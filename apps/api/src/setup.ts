import { RequestMethod, type INestApplication } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { CONFIG, type Config } from './core/config';
import { ApiExceptionFilter, type ApiRequest } from './core/http';
import { selectedBrandMiddleware } from './modules/brands/selected-brand';

export function setup(app: INestApplication) {
  const config = app.get<Config>(CONFIG);
  app.setGlobalPrefix('api/v1', { exclude: [{ path: 'health', method: RequestMethod.GET }] });
  const http = app.getHttpAdapter().getInstance();
  http.disable('x-powered-by');

  app.use((request: ApiRequest, response: Response, next: NextFunction) => {
    request.requestId = randomUUID();
    response.setHeader('X-Request-Id', request.requestId);
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(selectedBrandMiddleware);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableCors({ origin: config.WEB_ORIGIN, credentials: true });
  return config;
}
