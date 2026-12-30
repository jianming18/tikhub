import { Injectable } from "@nestjs/common";
import { cached, invalidate } from "@tikhub/redis";
import { RedisService } from "../../common/redis.service.js";

@Injectable()
export class CacheService {
  constructor(private readonly redis: RedisService) {}

  cached<T>(
    scope: string,
    query: unknown,
    ttl: number,
    schema: { parse: (value: unknown) => T },
    load: () => Promise<T>,
  ) {
    return cached(this.redis.getAppRedis(), scope, query, ttl, schema, load);
  }

  invalidate(scope: string) {
    const client = this.redis.getAppRedis();
    return invalidate(client.cache, client.prefix, scope);
  }
}
