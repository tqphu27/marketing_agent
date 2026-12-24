import {
  ArgumentsHost, Catch, ExceptionFilter, HttpException, PipeTransform,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { SessionUser } from '@campaign/shared';
import type { ZodType } from 'zod';
import { errorReporter } from '../integrations/error-reporter';

export interface ApiRequest extends Request {
  requestId: string;
  session?: { id: string; user: SessionUser; totpPassed: boolean };
}

export type AuthenticatedRequest = ApiRequest & { session: NonNullable<ApiRequest['session']> };

export class ApiError extends HttpException {
  constructor(status: number, readonly code: string, message: string, readonly details: unknown = null) {
    super(message, status);
  }
}

export class ZodBody<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const parsed = this.schema.safeParse(value);
    if (parsed.success) return parsed.data;

    throw new ApiError(400, 'INVALID_INPUT', 'Kiểm tra lại thông tin đã nhập.', parsed.error.issues.map(
      ({ path, message }) => ({ path: path.join('.'), message }),
    ));
  }
}

const fallbackErrors: Record<number, [string, string]> = {
  400: ['INVALID_INPUT', 'Dữ liệu gửi lên không hợp lệ.'],
  401: ['UNAUTHENTICATED', 'Bạn cần đăng nhập.'],
  403: ['FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.'],
  404: ['NOT_FOUND', 'Không tìm thấy nội dung này.'],
  413: ['PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên quá lớn.'],
  500: ['INTERNAL_ERROR', 'Có lỗi xảy ra. Vui lòng thử lại.'],
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const request = host.switchToHttp().getRequest<ApiRequest>();
    const response = host.switchToHttp().getResponse<Response>();
    const requestId = request.requestId ?? randomUUID();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;

    // The log and the error service get the type and the stack; the answer to the caller stays generic.
    if (status >= 500) {
      const route = (request.route as { path?: string } | undefined)?.path;
      errorReporter().capture(exception, { source: 'api', requestId, status, method: request.method, route });
    }

    const [defaultCode, defaultMessage] = fallbackErrors[status] ?? fallbackErrors[500];
    const error = exception instanceof ApiError ? exception : undefined;
    response.setHeader('X-Request-Id', requestId);
    response.status(status).json({
      error: { code: error?.code ?? defaultCode, message: error?.message ?? defaultMessage, details: error?.details ?? null, requestId },
    });
  }
}
