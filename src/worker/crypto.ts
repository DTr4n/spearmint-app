const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const text = (b: Uint8Array) => btoa(String.fromCharCode(...b));

async function key(secret: string | undefined) {
  const raw = secret ? bytes(secret) : new Uint8Array();
  if (raw.length !== 32) throw new Error('TOKEN_KEY must be 32 bytes in base64. Make one with: openssl rand -base64 32');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** `owner` is tied into the result, so a token can't be moved to another row and still decrypt. */
export async function seal(secret: string | undefined, owner: string, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(owner) },
    await key(secret),
    new TextEncoder().encode(value),
  );
  return text(iv) + '.' + text(new Uint8Array(data));
}

export async function open(secret: string | undefined, owner: string, sealed: string) {
  const [iv, data] = sealed.split('.').map(bytes);
  const out = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(owner) },
    await key(secret),
    data,
  );
  return new TextDecoder().decode(out);
}
