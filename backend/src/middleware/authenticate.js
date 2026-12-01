import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { sendError } from '../utils/apiResponse.js';

function verifiedUser(req) {
  const authHeader = req.headers.authorization;
  const cookieToken = req.headers.cookie
    ?.split(';')
    .map((value) => value.trim())
    .find((value) => value.startsWith('nstp_auth='))
    ?.slice('nstp_auth='.length);
  const token = cookieToken || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null);
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
    if (typeof decoded?.id !== 'string' || !decoded.id) return null;
    return { id: decoded.id, email: decoded.email, role: decoded.role };
  } catch (err) {
    return null;
  }
}

// Public routes remain public, but only verified credentials get a user quota.
export function identifyRateLimitUser(req, _res, next) {
  req.rateLimitUserId = verifiedUser(req)?.id;
  next();
}

export function authenticate(req, res, next) {
  const user = verifiedUser(req);
  if (!user) return sendError(res, 'Authentication required or token invalid.', 401);
  req.user = user;
  return next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return sendError(res, 'Insufficient permissions.', 403);
    }
    next();
  };
}
