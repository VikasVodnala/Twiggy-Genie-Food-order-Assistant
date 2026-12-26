import type { PolicyViolationCode } from '../types.js';

export class DomainError extends Error {
  public readonly statusCode: number;
  public readonly code: PolicyViolationCode | 'BAD_REQUEST' | 'UNAUTHORIZED' | 'EVAL_DISABLED' | 'CONFLICT';
  public readonly details?: unknown;

  constructor(
    statusCode: number,
    code: DomainError['code'],
    message: string,
    details?: unknown
  ) {
    super(message);
    this.name = 'DomainError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}
