import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import redisClient from '../config/redis.js';

// Bound a stalled counter without resetting in-flight feed reservations or
// replaying an INCR whose response was lost. Fail closed during reconnects.
const admission = redisClient.duplicate({
  enableOfflineQueue: false,
  autoResendUnfulfilledCommands: false,
  maxRetriesPerRequest: 0,
  commandTimeout: 1_500,
  socketTimeout: 2_000,
});
admission.on('error', () => console.error('[RateLimit] Redis connection unavailable.'));
redisClient.once('end', () => admission.disconnect());

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}

export async function authRateLimit(req: Request, res: Response, next: NextFunction): Promise<void> {
  const windowSeconds = 60;
  const maximum = 20;
  const identity = crypto.createHash('sha256').update(`${req.ip}:${req.path}`).digest('hex');
  const key = `rate:auth:${identity}`;
  try {
    const count = Number(await admission.eval(
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
      1, key, windowSeconds,
    ));
    if (!Number.isSafeInteger(count) || count < 1) throw new Error('Invalid auth rate-limit counter');
    res.setHeader('RateLimit-Limit', maximum);
    res.setHeader('RateLimit-Remaining', Math.max(0, maximum - count));
    if (count > maximum) {
      res.setHeader('Retry-After', windowSeconds);
      res.status(429).json({ success: false, error: 'Too many authentication requests. Try again shortly.' });
      return;
    }
  } catch (error) {
    console.error('[RateLimit] Authentication admission unavailable:', error);
    res.setHeader('Retry-After', 5);
    res.status(503).json({success:false,code:'AUTH_RATE_LIMIT_UNAVAILABLE',retryable:true,
      error:'Authentication is temporarily unavailable. Please try again shortly.'});
    return;
  }
  next();
}
