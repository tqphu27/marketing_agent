import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setup } from './setup';

async function main() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const config = setup(app);
  app.enableShutdownHooks();
  await app.listen(config.API_PORT);
}

void main();
