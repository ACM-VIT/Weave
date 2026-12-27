import { SessionChangedError } from './session-lifecycle';

function decodeBase64Url(value: string): string | null {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  let bits = 0;
  let bitCount = 0;
  let decoded = '';

  for (const character of normalized.replace(/=+$/, '')) {
    const index = alphabet.indexOf(character);
    if (index < 0) return null;
    bits = (bits << 6) | index;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      decoded += String.fromCharCode((bits >> bitCount) & 0xff);
      bits &= (1 << bitCount) - 1;
    }
  }

  return decoded;
}

function tokenClaims(token: string): { userId?: unknown; sub?: unknown; auth_time?: unknown } | null {
  const payload = token.split('.')[1];
  if (!payload) return null;

  try {
    const decoded = decodeBase64Url(payload);
    if (!decoded) return null;
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

export function accessTokenOwner(token: string): string | null {
  const claims = tokenClaims(token);
  if (typeof claims?.userId === 'string' && claims.userId) return claims.userId;
  if (typeof claims?.sub === 'string' && claims.sub) return claims.sub;
  return null;
}

// Bind work to the viewer that opened the UI, even if storage has already switched.
export function assertTokenOwner(token: string | null, owner: string | undefined): asserts token is string {
  if (!owner || !token || accessTokenOwner(token) !== owner) throw new SessionChangedError();
}

// Presentation hint only. The API checks the signed claim against database time.
export function hasRecentSignIn(token: string, now = Date.now()): boolean {
  const time = tokenClaims(token)?.auth_time;
  if (typeof time !== 'string') return false;
  const age = now - Date.parse(time);
  return age >= 0 && age < 5 * 60_000;
}

export function tokensHaveSameOwner(first: string, second: string): boolean {
  const firstOwner = accessTokenOwner(first);
  return firstOwner !== null && firstOwner === accessTokenOwner(second);
}

export function selectCurrentSessionToken(
  requestedToken: string,
  currentToken: string | null,
): string | null {
  if (!currentToken) return null;
  if (requestedToken === currentToken) return currentToken;
  return tokensHaveSameOwner(requestedToken, currentToken) ? currentToken : null;
}
