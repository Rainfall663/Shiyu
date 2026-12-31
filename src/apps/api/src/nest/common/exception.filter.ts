import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthError } from '@shiyu/auth';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse();
    const request = host.switchToHttp().getRequest();
    const requestId = request.headers['x-request-id'] || `req_${randomUUID()}`;
    const authError = error instanceof AuthError ? error : new AuthError('INTERNAL_ERROR', '服务暂时不可用');
    const status = authError.code === 'RATE_LIMITED' ? 429 : authError.code === 'UNAUTHORIZED' ? 401 : authError.code === 'FORBIDDEN' || authError.code === 'MFA_REQUIRED' || authError.code === 'TEACHER_NOT_LISTED' || authError.code === 'ACCOUNT_BANNED' ? 403 : authError.code === 'NOT_FOUND' ? 404 : authError.code === 'CONFLICT' || authError.code === 'APPLICATION_STATE_CONFLICT' || authError.code === 'QUOTA_EXCEEDED' || authError.code === 'IDEMPOTENCY_HIT' ? 409 : authError.code === 'INTERNAL_ERROR' ? 500 : 400;
    response.status(status).json({ code: authError.code, message: authError.message, details: [], requestId });
  }
}
