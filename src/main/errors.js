'use strict';

/**
 * A deliberately small, user-facing error type. Anything that crosses the
 * IPC bridge goes through publicError(), so raw server bodies never reach the
 * renderer by accident.
 */
class ProviderError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'ProviderError';
    this.code = options.code || 'provider_error';
    this.hint = options.hint || null;
    this.httpStatus = options.httpStatus ?? null;
    this.retryable = options.retryable ?? false;
  }
}

function redact(text) {
  return String(text ?? '').replace(/\b(?:sk|tk)-[A-Za-z0-9._-]{4,}/g, '[redacted]');
}

function publicError(error) {
  if (error instanceof ProviderError) {
    return {
      message: redact(error.message).slice(0, 200),
      hint: error.hint ? redact(error.hint).slice(0, 260) : null,
      code: error.code || 'provider_error',
    };
  }
  return { message: '查询失败，请稍后重试', hint: null, code: 'unexpected' };
}

module.exports = { ProviderError, publicError, redact };
