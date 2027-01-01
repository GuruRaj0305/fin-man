import { expect } from 'vitest';
import type { OtpChallenge, OtpResult } from '@folio/shared';
import { request } from './http';

export const testSecret = 'multi-user-test-secret-at-least-thirty-two-characters';
export const ownerCredentials = {
  name: 'Original Owner',
  mobile: '9000000001',
};
export const memberCredentials = {
  name: 'New Member',
  mobile: '9000000002',
};

let nextNumber = 8100000000;
export function uniqueMobile() {
  return String(++nextNumber);
}
export function client(db: D1Database, initialCookie = '', timeZone = 'UTC') {
  let cookie = initialCookie;
  return {
    get cookie() {
      return cookie;
    },
    async challenge(mobile: string) {
      const issued = await this.data<OtpChallenge & { test_code: string }>(
        '/auth/otp/request',
        'POST',
        { mobile },
      );
      return { mobile, challenge_id: issued.challenge_id, code: issued.test_code };
    },
    async signIn({ mobile, name }: typeof ownerCredentials) {
      const result = await this.data<OtpResult>(
        '/auth/otp/verify',
        'POST',
        await this.challenge(mobile),
      );
      if ('ticket' in result)
        await this.data('/auth/register', 'POST', { mobile, name, ticket: result.ticket });
    },
    async request(path: string, method = 'GET', body?: unknown) {
      const response = await request(
        `http://localhost/api/v1${path}`,
        {
          method,
          headers: {
            Cookie: cookie,
            Origin: 'http://localhost:5173',
            'Content-Type': 'application/json',
            'X-Finance-Client': 'web',
            'X-Finance-Timezone': timeZone,
          },
          ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
        },
        {
          DB: db,
          SESSION_SECRET: testSecret,
          APP_ORIGIN: 'http://localhost:5173',
          ENVIRONMENT: 'development',
          OTP_MODE: 'test',
        },
      );
      const set = response.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return response;
    },
    async data<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
      const response = await this.request(path, method, body);
      expect(response.status, await response.clone().text()).toBeLessThan(300);
      return response.json() as Promise<T>;
    },
  };
}
