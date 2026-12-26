import type { Request, Response, NextFunction } from 'express';
import { isValidUuid } from '../utils/validators.js';
import jwt from 'jsonwebtoken';
import { sendError } from '../utils/response.js';

const JWT_SECRET = process.env.JWT_SECRET as string;
if (!JWT_SECRET) {
  throw new Error('FATAL ERROR: JWT_SECRET is not defined in environment variables.');
}

// Extend the Express Request to include our custom decoded JWT payload
export interface AuthRequest extends Request {
  user?: {
    userId: string;
    email: string;
    auth_time?: string;
  };
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      sendError(res, 401, 'Authentication required. Missing Bearer token.');
      return;
    }

    const token = authHeader.split(' ')[1];

    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || typeof payload.userId !== 'string' || !isValidUuid(payload.userId)) {
      return sendError(res, 401, 'Invalid authentication token.');
    }
    req.user = { userId: payload.userId, email: payload.email, auth_time: payload.auth_time };
  } catch {
    return sendError(res, 401, 'Invalid or expired authentication token.');
  }
  next();
}
