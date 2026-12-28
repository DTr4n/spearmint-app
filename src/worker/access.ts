import type { Env } from './env';

/**
 * Checks the signed note that Cloudflare Access adds to each request after someone signs in.
 * The app reads it itself because `ctx.access` is not passed to a Worker that also serves static files.
 */
type Key = JsonWebKey & { kid: string };
const KEEP_MS = 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;
let cache: { team: string; keys: Key[]; at: number } | undefined;

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const part = (s: string) => JSON.parse(new TextDecoder().decode(bytes(s))) as Record<string, unknown>;

async function findKey(team: string, kid: unknown) {
  const age = cache?.team === team ? Date.now() - cache.at : Infinity;
  const known = cache?.keys.find((k) => k.kid === kid);
  // Cloudflare changes its keys now and then, so look again for a new one, but not on every bad request.
  if (age > KEEP_MS || (!known && age > RETRY_MS)) {
    const r = await fetch(`${team}/cdn-cgi/access/certs`);
    if (!r.ok) throw new Error('Could not load the sign-in keys');
    cache = { team, keys: ((await r.json()) as { keys: Key[] }).keys, at: Date.now() };
    return cache.keys.find((k) => k.kid === kid);
  }
  return known;
}

/** The signed-in person, or null if the note is missing, forged, expired or meant for another app. */
export async function signedIn(req: Request, env: Env): Promise<{ email?: string } | null> {
  const token = req.headers.get('cf-access-jwt-assertion');
  if (!token || !env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  try {
    const [head, body, sig, extra] = token.split('.');
    if (!head || !body || !sig || extra !== undefined) return null;
    const { alg, kid } = part(head);
    if (alg !== 'RS256') return null;
    const jwk = await findKey(env.ACCESS_TEAM, kid);
    if (!jwk) return null;
    const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e }, rsa, false, ['verify']);
    if (!(await crypto.subtle.verify(rsa, key, bytes(sig), new TextEncoder().encode(`${head}.${body}`)))) return null;
    const c = part(body);
    const now = Date.now() / 1000;
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (c.iss !== env.ACCESS_TEAM || !aud.includes(env.ACCESS_AUD)) return null;
    if (typeof c.exp !== 'number' || c.exp <= now || (typeof c.nbf === 'number' && c.nbf > now + 60)) return null;
    return { email: typeof c.email === 'string' ? c.email : undefined };
  } catch (e) {
    console.error('Sign-in check failed', e instanceof Error ? e.message : '');
    return null;
  }
}
