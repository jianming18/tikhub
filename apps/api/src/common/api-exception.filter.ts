import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { recordWebError } from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  type ErrorCode,
  responseStatuses,
} from "@tikhub/shared";
import type { Response } from "express";
import { ZodError } from "zod";
import { LoggerService } from "./logger.service.js";

function isPayloadTooLarge(exception: unknown) {
  const error = exception as { type?: string; status?: number };
  return error.type === "entity.too.large" || error.status === 413;
}

@Catch()
@Injectable()
export class ApiExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: LoggerService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof ApiFailure) {
      this.send(
        response,
        exception.code,
        exception.message,
        responseStatuses[exception.code],
        exception.details,
        exception.headers,
      );
      return;
    }
    if (exception instanceof ZodError) {
      const { fieldErrors, formErrors } = exception.flatten();
      this.send(
        response,
        ERROR_CODES.VALIDATION_ERROR,
        "Invalid form submission",
        400,
        { fieldErrors, formErrors },
      );
      return;
    }
    if (isPayloadTooLarge(exception)) {
      this.send(
        response,
        ERROR_CODES.VALIDATION_ERROR,
        "Invalid form submission",
        400,
      );
      return;
    }
    if (exception instanceof NotFoundException) {
      this.send(
        response,
        ERROR_CODES.NOT_FOUND,
        "Resource not found",
        404,
        undefined,
        undefined,
        false,
      );
      return;
    }
    if (exception instanceof HttpException) {
      this.logger.error({}, "Unhandled API request failure");
      this.send(
        response,
        ERROR_CODES.INTERNAL_ERROR,
        "An internal error occurred",
        500,
      );
      return;
    }
    this.logger.error({}, "Unhandled API request failure");
    this.send(
      response,
      ERROR_CODES.INTERNAL_ERROR,
      "An internal error occurred",
      500,
    );
  }

  private send(
    response: Response,
    code: ErrorCode,
    message: string,
    status: number,
    details?: Record<string, unknown>,
    headers?: Record<string, string>,
    log = true,
  ) {
    if (log) {
      void recordWebError({ page: "api", code, status }).catch(() =>
        this.logger.error({}, "Web log unavailable"),
      );
    }
    if (response.headersSent) {
      response.end();
      return;
    }
    response.status(status);
    response.setHeader("Cache-Control", "private, no-store");
    if (headers) {
      for (const [key, value] of Object.entries(headers)) {
        response.setHeader(key, value);
      }
    }
    response.json({
      ok: false,
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
      },
    });
  }
}
