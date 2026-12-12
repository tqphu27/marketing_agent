import { ApiError } from './http';

export function notFound(message = 'Không tìm thấy nội dung này.') {
  return new ApiError(404, 'NOT_FOUND', message);
}

export function conflict(message = 'Dữ liệu vừa thay đổi. Hãy tải lại và thử lại.') {
  return new ApiError(409, 'STATE_CONFLICT', message);
}

export function ruleViolation(code: string, message: string) {
  return new ApiError(422, code, message);
}
