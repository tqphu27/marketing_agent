import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { errorReporter } from './integrations/error-reporter';
import { setup } from './setup';

async function main() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const config = setup(app);
  app.enableShutdownHooks();
  await app.listen(config.API_PORT);
}

// Node would print the error and exit; do the same, after telling the error service.
process.on('uncaughtException', (error) => {
  errorReporter().capture(error, { source: 'process' });
  void errorReporter().flush().finally(() => process.exit(1));
});

void main();
