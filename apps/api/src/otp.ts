import { randomInt } from 'node:crypto';
import type { Request, Response } from 'express';
import type { OtpChallenge, OtpChannel } from '@folio/shared';
import { sign } from './auth';
import type { Env } from './types';

const lifetime = 300;
const cooldown = 60;
const windowSeconds = 900;
const maxFailures = 5;

export function localDevelopment(env: Env) {
  return env.ENVIRONMENT === 'development' && /^http:\/\/localhost(:\d+)?$/.test(env.APP_ORIGIN);
}

// Only an unconfigured localhost server can use the development delivery path.
// An empty list means sign-in is unavailable. The first channel is the default.
export function otpChannels(env: Env): OtpChannel[] | undefined {
  if (
    localDevelopment(env) &&
    !env.FAST2SMS_API_KEY &&
    !env.FAST2SMS_OTP_ID &&
    !env.FAST2SMS_WHATSAPP_OTP_ID
  )
    return undefined;
  const channels: OtpChannel[] = [];
  if (env.FAST2SMS_API_KEY?.trim()) {
    if (env.FAST2SMS_WHATSAPP_OTP_ID?.trim()) channels.push('whatsapp');
    if (env.FAST2SMS_OTP_ID?.trim()) channels.push('sms');
  }
  return channels;
}

async function deliver(
  env: Env,
  mobile: string,
  code: string,
  channel?: OtpChannel,
): Promise<OtpChallenge['delivery']> {
  if (localDevelopment(env) && !channel) {
    if (env.OTP_MODE === 'test') return 'test';
    // Development only. Do not send codes to the browser or log phone numbers.
    console.info('Local Folio OTP (5 minutes)', code);
    return 'console';
  }
  const template = channel === 'whatsapp' ? env.FAST2SMS_WHATSAPP_OTP_ID : env.FAST2SMS_OTP_ID;
  if (!channel || !env.FAST2SMS_API_KEY || !template) throw new Error('Missing OTP configuration');
  const response = await fetch('https://www.fast2sms.com/dev/otp/send', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { Authorization: env.FAST2SMS_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mobile,
      otp_id: template,
      otp: code,
      otp_length: 6,
      otp_expiry: lifetime / 60,
    }),
  });
  if (!response.ok) throw new Error('OTP unavailable');
  const result = (await response.json()) as { return?: boolean };
  if (result.return !== true) throw new Error('OTP declined');
  return channel;
}

// One conditional write reserves a place in each rolling-start 15-minute budget.
async function take(env: Env, scope: string, limit: number, now: number) {
  const key = await sign('otp-limit:' + scope, env.SESSION_SECRET);
  const result = await env.DB.prepare(
    `INSERT INTO login_attempts(key,failures,window_start) VALUES(?,1,?)
     ON CONFLICT(key) DO UPDATE SET
       failures=CASE WHEN window_start<=? THEN 1 ELSE failures+1 END,
       window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END
     WHERE failures<? OR window_start<=?`,
  )
    .bind(key, now, now - windowSeconds, now - windowSeconds, limit, now - windowSeconds)
    .run();
  return !!result.meta.changes;
}

function limited(res: Response, seconds = windowSeconds) {
  res.set('Retry-After', String(seconds));
  return res.status(429).json({
    error: {
      code: 'RATE_LIMIT',
      message:
        seconds === cooldown
          ? 'Wait a minute before requesting another code.'
          : 'Too many attempts. Try again in 15 minutes.',
    },
  });
}

function mac(env: Env, mobile: string, challenge: string, binding: string, code: string) {
  return sign(`otp:${mobile}:${challenge}:${binding}:${code}`, env.SESSION_SECRET);
}

export async function requestOtp(
  env: Env,
  req: Request,
  res: Response,
  mobile: string,
  binding: string,
  requested?: OtpChannel,
) {
  const channels = otpChannels(env);
  if (channels?.length === 0 || (requested && !channels?.includes(requested))) {
    return res.status(503).json({
      error: {
        code: 'OTP_UNAVAILABLE',
        message: 'This delivery option is unavailable. Refresh and try again later.',
      },
    });
  }
  const now = Math.floor(Date.now() / 1000);
  if (!(await take(env, 'send:' + (req.get('CF-Connecting-IP') ?? 'local'), 20, now)))
    return limited(res);
  const id = crypto.randomUUID();
  const code = randomInt(1000000).toString().padStart(6, '0');
  const [, , result] = await env.DB.batch([
    env.DB.prepare('DELETE FROM otp_challenges WHERE expires_at<? AND last_failure<?').bind(
      now - windowSeconds,
      now - windowSeconds,
    ),
    env.DB.prepare('DELETE FROM login_attempts WHERE window_start<?').bind(now - windowSeconds),
    env.DB.prepare(
      `INSERT INTO otp_challenges(mobile,challenge_id,sent_at,expires_at) VALUES(?,?,?,?)
       ON CONFLICT(mobile) DO UPDATE SET challenge_id=excluded.challenge_id,code_mac=NULL,
         ticket_hash=NULL,sent_at=excluded.sent_at,expires_at=excluded.expires_at,
         failures=CASE WHEN last_failure<=? THEN 0 ELSE failures END
       WHERE sent_at<=? AND (failures<? OR last_failure<=?)
       RETURNING challenge_id`,
    ).bind(
      mobile,
      id,
      now,
      now + lifetime,
      now - windowSeconds,
      now - cooldown,
      maxFailures,
      now - windowSeconds,
    ),
  ]);
  if (!result.results.length) {
    const attempts = await env.DB.prepare('SELECT failures FROM otp_challenges WHERE mobile=?')
      .bind(mobile)
      .first<number>('failures');
    return limited(res, attempts && attempts >= maxFailures ? windowSeconds : cooldown);
  }
  if (!(await take(env, 'mobile:' + mobile, 5, now))) return limited(res);
  let delivery: OtpChallenge['delivery'];
  try {
    delivery = await deliver(env, mobile, code, requested ?? channels?.[0]);
  } catch {
    // Never copy vendor responses, OTPs, numbers or credentials into errors.
    return res.status(503).json({
      error: {
        code: 'OTP_UNAVAILABLE',
        message: 'Could not send the code. Try again in a minute.',
      },
    });
  }
  await env.DB.prepare('UPDATE otp_challenges SET code_mac=? WHERE mobile=? AND challenge_id=?')
    .bind(await mac(env, mobile, id, binding, code), mobile, id)
    .run();
  return res.json({
    challenge_id: id,
    delivery,
    expires_in: lifetime,
    resend_after: cooldown,
    ...(delivery === 'test' ? { test_code: code } : {}),
  } satisfies OtpChallenge);
}

export async function consumeOtp(
  env: Env,
  req: Request,
  res: Response,
  input: { mobile: string; challenge_id: string; code: string },
  binding: string,
) {
  const now = Math.floor(Date.now() / 1000);
  if (!(await take(env, 'verify:' + (req.get('CF-Connecting-IP') ?? 'local'), 60, now))) {
    limited(res);
    return false;
  }
  const { mobile, challenge_id, code } = input;
  const value = await mac(env, mobile, challenge_id, binding, code);
  // Check, charge an incorrect guess, or consume a correct code in a single D1 write.
  const row = await env.DB.prepare(
    `UPDATE otp_challenges SET
       failures=CASE WHEN code_mac=? THEN 0 ELSE failures+1 END,
       last_failure=CASE WHEN code_mac=? THEN 0 ELSE ? END,
       sent_at=CASE WHEN code_mac=? THEN 0 ELSE sent_at END,
       code_mac=CASE WHEN code_mac=? THEN NULL ELSE code_mac END
     WHERE mobile=? AND challenge_id=? AND expires_at>? AND code_mac IS NOT NULL AND failures<?
     RETURNING failures`,
  )
    .bind(value, value, now, value, value, mobile, challenge_id, now, maxFailures)
    .first<{ failures: number }>();
  if (row?.failures === 0) return true;
  if (row && row.failures >= maxFailures) limited(res);
  else
    res.status(401).json({
      error: {
        code: 'INVALID_OTP',
        message: 'Incorrect or expired code. Use the latest code or request another.',
      },
    });
  return false;
}
