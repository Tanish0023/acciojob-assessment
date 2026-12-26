import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import type { ApiErrorResponse } from '@krikbuzz/shared';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';
import { metrics } from '../lib/metrics';

export function notFoundHandler(req: Request, res: Response): void {
  const body: ApiErrorResponse = {
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
    },
  };
  res.status(404).json(body);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    const body: ApiErrorResponse = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    };
    res.status(err.statusCode).json(body);
    return;
  }

  if (err instanceof ZodError || (err instanceof Error && err.name === 'ZodError' && 'issues' in err)) {
    const zodErr = err as ZodError;
    const body: ApiErrorResponse = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: zodErr.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    };
    res.status(400).json(body);
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const body: ApiErrorResponse = {
        error: {
          code: 'CONFLICT',
          message: 'A record with the provided unique value already exists',
        },
      };
      res.status(409).json(body);
      return;
    }
  }

  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    const body: ApiErrorResponse = {
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
      },
    };
    res.status(400).json(body);
    return;
  }

  metrics.incApiError();
  logger.error(
    {
      err: err instanceof Error ? { message: err.message, stack: err.stack } : err,
      method: req.method,
      path: req.originalUrl,
    },
    'unhandled_error',
  );

  const body: ApiErrorResponse = {
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
    },
  };
  res.status(500).json(body);
}
