import crypto from 'crypto';

import { cookies } from 'next/headers';

const SESSION_SECRET = process.env.SESSION_SECRET || 'dev_session_secret_default_32_chars_long';

export function signSession(userId: string): string {
  if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be set in production');
  }
  const hmac = crypto.createHmac('sha256', SESSION_SECRET);
  hmac.update(userId);
  const signature = hmac.digest('base64url');
  return `${userId}|${signature}`;
}

export function verifySession(cookieValue: string): string | null {
  if (!cookieValue) return null;
  if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be set in production');
  }
  const parts = cookieValue.split('|');
  if (parts.length !== 2) return null;
  const [userId, signature] = parts;
  
  const hmac = crypto.createHmac('sha256', SESSION_SECRET);
  hmac.update(userId);
  const expectedSignature = hmac.digest('base64url');
  
  try {
    const signatureBuffer = Buffer.from(signature, 'utf8');
    const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
    
    if (signatureBuffer.length === expectedBuffer.length && 
        crypto.timingSafeEqual(signatureBuffer, expectedBuffer)) {
      return userId;
    }
  } catch (e) {
    return null;
  }
  return null;
}

export async function getUserId(): Promise<string | null> {
  const cookieStore = await cookies();
  const __session = cookieStore.get('__session')?.value;
  if (!__session) return null;
  
  const verifiedId = verifySession(__session);
  if (verifiedId) return verifiedId;
  
  return null;
}


