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
  // Decides `request.ip`: only the addresses added by our own proxies are believed, counted from the nearest one.
  http.set('trust proxy', config.TRUST_PROXY);
  const https = config.WEB_ORIGIN.startsWith('https://');

  app.use((request: ApiRequest, response: Response, next: NextFunction) => {
    request.requestId = randomUUID();
    response.setHeader('X-Request-Id', request.requestId);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    // Answers are data, never a page; an image or video opened by its own link still shows.
    response.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    if (https) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.use(selectedBrandMiddleware);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableCors({ origin: config.WEB_ORIGIN, credentials: true });
  return config;
}
