import type { User } from '@folio/shared';

export type Env = {
  DB: D1Database;
  SESSION_SECRET: string;
  APP_ORIGIN: string;
  ENVIRONMENT: string;
  FAST2SMS_API_KEY?: string;
  FAST2SMS_OTP_ID?: string;
  FAST2SMS_WHATSAPP_OTP_ID?: string;
  FOLIO_OWNER_MOBILE?: string;
  OTP_MODE?: string;
};

declare module 'express-serve-static-core' {
  interface Locals {
    today: string;
    session: string;
    user: User;
  }
}
