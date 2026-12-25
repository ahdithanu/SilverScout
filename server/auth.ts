import { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { UserRole } from '../src/types';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  role: UserRole;
  fundId: string;
  exp?: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

const DEV_FALLBACK_JWT_SECRET = 'silver-scout-production-zero-trust-secret-key-32ch';

export function getJwtSecret(): string {
  const configured = process.env.CISO_JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    if (!configured || configured.length < 32 || configured === DEV_FALLBACK_JWT_SECRET) {
      throw new Error(
        'FATAL_SECURITY_CONFIG: CISO_JWT_SECRET environment variable must be set to a strong >=32-char secret in production.'
      );
    }
    return configured;
  }
  return configured || DEV_FALLBACK_JWT_SECRET;
}

export function assertProductionSecurityConfig(): void {
  // Validates CISO_JWT_SECRET immediately on boot in production
  getJwtSecret();
}

const CISO_JWT_SECRET = DEV_FALLBACK_JWT_SECRET;

/**
 * Enterprise CISO Security Headers Middleware
 */
export function applySecurityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https:;"
  );
  next();
}

/**
 * Base64URL encoding / decoding helpers for RFC 7519 compliant JWTs
 */
function base64urlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf-8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64urlDecode(input: string): string {
  let str = input.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4 !== 0) {
    str += '=';
  }
  return Buffer.from(str, 'base64').toString('utf-8');
}

/**
 * Cryptographically generates an HMAC-SHA256 signed JWT
 */
export function generateSignedJWT(
  user: Omit<AuthenticatedUser, 'email'> & { email?: string; exp?: number },
  secret: string = getJwtSecret()
): string {
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: AuthenticatedUser = {
    uid: user.uid,
    role: user.role,
    fundId: user.fundId,
    email: user.email || `${user.uid}@${user.fundId}.com`,
    exp: user.exp || Math.floor(Date.now() / 1000) + 86400 // default 24h
  };

  const encodedHeader = base64urlEncode(JSON.stringify(header));
  const encodedPayload = base64urlEncode(JSON.stringify(payload));
  const signatureInput = `${encodedHeader}.${encodedPayload}`;

  const signature = crypto
    .createHmac('sha256', secret)
    .update(signatureInput)
    .digest();
  const encodedSignature = base64urlEncode(signature);

  return `${signatureInput}.${encodedSignature}`;
}

/**
 * Cryptographically verifies an HMAC-SHA256 signed JWT
 * Rejects unsigned, forged, tampered, or expired tokens
 */
export function verifySignedJWT(token: string, secret: string = getJwtSecret()): AuthenticatedUser {
  if (!token || typeof token !== 'string') {
    throw new Error('Token must be a non-empty string');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT structure: Expected header.payload.signature');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const signatureInput = `${encodedHeader}.${encodedPayload}`;

  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(signatureInput)
    .digest();
  const expectedEncodedSig = base64urlEncode(expectedSignature);

  // Constant-time comparison to prevent timing attacks
  const providedBuffer = Buffer.from(encodedSignature);
  const expectedBuffer = Buffer.from(expectedEncodedSig);

  if (
    providedBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    throw new Error('Invalid cryptographic signature: Token has been forged or tampered with');
  }

  const decodedJson = base64urlDecode(encodedPayload);
  const payload: AuthenticatedUser = JSON.parse(decodedJson);

  // Validate standard claims
  if (!payload.uid || !payload.role || !payload.fundId) {
    throw new Error('Token payload missing mandatory claims (uid, role, fundId)');
  }

  // Enforce expiration
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('Token has expired');
  }

  return payload;
}

/**
 * Zero-Trust Multi-Tenant Authentication Middleware
 * Enforces cryptographic signature verification and tenant boundary isolation.
 */
export function authenticateTenant(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const requestedFundId = req.params.fundId;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Missing or malformed Authorization Bearer header'
    });
    return;
  }

  const token = authHeader.substring(7).trim();
  if (!token) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Empty authorization token'
    });
    return;
  }

  try {
    const decoded = verifySignedJWT(token);

    // Zero-Trust Tenant Boundary Check: Users cannot cross fund boundaries unless global admin
    if (requestedFundId && decoded.fundId !== requestedFundId && decoded.role !== 'admin') {
      res.status(403).json({
        error: 'TENANT_ACCESS_DENIED',
        message: `Caller from fund '${decoded.fundId}' cannot access resources in fund '${requestedFundId}'`
      });
      return;
    }

    req.user = decoded;
    next();
  } catch (err: any) {
    res.status(401).json({
      error: 'INVALID_TOKEN',
      message: 'Failed to authenticate caller token',
      details: err.message
    });
  }
}

/**
 * Role-Based Access Control (RBAC) Guard Middleware
 */
export function requireRole(allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: 'INSUFFICIENT_PERMISSIONS',
        message: `Role '${req.user.role}' is not authorized. Required one of: ${allowedRoles.join(', ')}`
      });
      return;
    }

    next();
  };
}

/**
 * Constant-time string comparison for pilot access keys / shared secrets
 */
export function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a || '', 'utf-8');
  const bufB = Buffer.from(b || '', 'utf-8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies a Firebase ID Token via Google Identity Toolkit when FIREBASE_WEB_API_KEY is set.
 * Returns verified { uid, email } or null if invalid/unverifiable.
 */
export async function verifyFirebaseIdToken(
  idToken: string
): Promise<{ uid: string; email: string } | null> {
  if (!idToken || typeof idToken !== 'string') return null;
  const webApiKey = process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY;
  if (!webApiKey) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(webApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      }
    );
    if (!res.ok) return null;
    const data: any = await res.json();
    const fbUser = data?.users?.[0];
    if (!fbUser?.localId || !fbUser?.email) return null;
    return { uid: fbUser.localId, email: fbUser.email };
  } catch {
    return null;
  }
}

/**
 * Per-Tenant / Per-IP Sliding-Window Rate Limiter Middleware
 * Protects high-cost AI inference, paid enrichment (Shovels/Apollo), and Lob USPS fulfillment routes.
 */
interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const rateLimitStores = new Map<string, Map<string, RateLimitBucket>>();

export function resetRateLimiters(): void {
  for (const store of rateLimitStores.values()) {
    store.clear();
  }
}

export function createRateLimiter(options: {
  keyPrefix: string;
  windowMs: number;
  maxRequests: number;
}) {
  const store = new Map<string, RateLimitBucket>();
  rateLimitStores.set(options.keyPrefix, store);

  return (req: Request, res: Response, next: NextFunction): void => {
    const tenantKey = req.user?.fundId || req.params?.fundId || req.ip || 'anonymous';
    const bucketKey = `${options.keyPrefix}:${tenantKey}`;
    const now = Date.now();

    let bucket = store.get(bucketKey);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      store.set(bucketKey, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    const resetSeconds = Math.ceil((bucket.resetAt - now) / 1000);

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetSeconds));

    if (bucket.count > options.maxRequests) {
      res.setHeader('Retry-After', String(resetSeconds));
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Rate limit exceeded for '${options.keyPrefix}'. Try again in ${resetSeconds}s.`,
        retryAfterSeconds: resetSeconds
      });
      return;
    }

    next();
  };
}
