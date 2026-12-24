import { Body, Controller, HttpCode, Module, Post } from '@nestjs/common';
import { clientErrorSchema, type ClientError } from '@campaign/shared';
import { ZodBody } from '../../core/http';
import { describeError, errorReporter } from '../../integrations/error-reporter';
import { Public } from '../auth/access.guard';

const PER_MINUTE = 60;

/**
 * The browser's errors come through here, so the page holds no DSN and the same cleaning applies. Anyone can post
 * (the page may break before login), so what is kept is only shaped text, and only so many a minute.
 */
@Controller('client-errors')
class ClientErrorsController {
  private window = { start: 0, count: 0 };

  @Public()
  @Post()
  @HttpCode(204)
  report(@Body(new ZodBody(clientErrorSchema)) input: ClientError) {
    const now = Date.now();
    if (now - this.window.start >= 60_000) this.window = { start: now, count: 0 };
    if ((this.window.count += 1) > PER_MINUTE) return;
    const thrown = new Error('');
    thrown.name = input.name;
    thrown.stack = input.stack;
    const { frames } = describeError(thrown);
    // Ids and tokens in an address are replaced; the page's kind is what helps.
    const route = input.path.split(/[?#]/)[0]!.split('/').map((part) => /^[a-z-]{0,30}$/.test(part) ? part : ':id').join('/');
    errorReporter().report({ type: /^[A-Za-z]{1,40}$/.test(input.name) ? input.name : 'Error', frames }, { source: 'web', route });
  }
}

@Module({ controllers: [ClientErrorsController] })
export class ClientErrorsModule {}
