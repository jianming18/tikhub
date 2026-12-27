import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Response } from "express";
import { map, type Observable } from "rxjs";
import { CACHE_CONTROL_KEY, RAW_RESPONSE_KEY } from "./decorators.js";

@Injectable()
export class ApiResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const targets = [context.getHandler(), context.getClass()];
    const raw = this.reflector.getAllAndOverride<boolean>(
      RAW_RESPONSE_KEY,
      targets,
    );
    if (raw) return next.handle();
    const cacheControl =
      this.reflector.getAllAndOverride<string>(CACHE_CONTROL_KEY, targets) ??
      "private, no-store";
    const response = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      map((data) => {
        if (!response.headersSent && !response.getHeader("Cache-Control")) {
          response.setHeader("Cache-Control", cacheControl);
        }
        return { ok: true, data };
      }),
    );
  }
}
