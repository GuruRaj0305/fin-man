import type { User } from '@folio/shared';

export type Env = {
  DB: D1Database;
  SESSION_SECRET: string;
  APP_ORIGIN: string;
  ADDITIONAL_APP_ORIGIN?: string;
  ENVIRONMENT: string;
};

declare module 'express-serve-static-core' {
  interface Locals {
    today: string;
    session: string;
    user: User;
  }
}
