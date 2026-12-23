import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TRUSTED_PROXIES } from './trusted-proxies';

@Controller()
class PingController {
  @Get()
  ping() {
    return 'ok';
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 2 }])],
  controllers: [PingController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
class PingModule {}

describe('rate limits behind the proxies', () => {
  let app: NestExpressApplication;
  let url: string;

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(PingModule, { logger: false });
    app.set('trust proxy', TRUSTED_PROXIES);
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });

  afterAll(() => app.close());

  // The chain nginx builds: what the TLS proxy sent, then that proxy's address.
  async function statusFor(forwardedFor: string): Promise<number> {
    const response = await fetch(url, { headers: { 'x-forwarded-for': forwardedFor } });
    return response.status;
  }

  it('counts each client separately', async () => {
    expect(await statusFor('203.0.113.1, 10.89.0.1')).toBe(200);
    expect(await statusFor('203.0.113.1, 10.89.0.1')).toBe(200);
    expect(await statusFor('203.0.113.1, 10.89.0.1')).toBe(429);
    expect(await statusFor('203.0.113.2, 10.89.0.1')).toBe(200);
  });

  it('does not let a client dodge the limit with a made-up address', async () => {
    expect(await statusFor('198.51.100.7, 203.0.113.1, 10.89.0.1')).toBe(429);
  });
});
