import { Router } from 'express';
import { sqlClient } from '../db/index.js';
import { sendError } from '../utils/response.js';
import { requireAuth, type AuthRequest } from './authMiddleware.js';

// A valid JWT may outlive the account. Do not cache positive admissions.
export const requireActiveAccount = Router().use(requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const [account] = await sqlClient`SELECT status FROM app.users WHERE user_id=${req.user!.userId}::uuid`;
    if (account?.status !== 'active') return sendError(res, 401, 'Your session changed. Please sign in again.');
  } catch {
    res.setHeader('Retry-After', '5');
    return sendError(res, 503, 'Account verification is temporarily unavailable.');
  }
  next();
});
