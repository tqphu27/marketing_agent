import { Global, Module } from '@nestjs/common';
import { CONFIG, loadConfig } from './config';
import { Database } from './database';

@Global()
@Module({
  providers: [{ provide: CONFIG, useFactory: loadConfig }, Database],
  exports: [CONFIG, Database],
})
export class CoreModule {}
