// The link a tide gauge shows as a QR code: https://app.flowebb.com/#d=<secret>.
// The secret is after the # so that it is never sent to a server.

const SITE = 'https://app.flowebb.com/';
const PREFIX = '#d=';
// 128 random bits in unpadded base64url. The last character carries only 2 bits.
const SECRET = /^[A-Za-z0-9_-]{21}[AQgw]$/;

export type GaugeHash =
    | { kind: 'none' }
    | { kind: 'bad' }
    | { kind: 'link'; secret: string };

export function isGaugeSecret(value: unknown): value is string {
    return typeof value === 'string' && SECRET.test(value);
}

export function parseGaugeHash(hash: string): GaugeHash {
    if (!hash.startsWith(PREFIX)) return { kind: 'none' };
    const secret = hash.slice(PREFIX.length);
    return isGaugeSecret(secret) ? { kind: 'link', secret } : { kind: 'bad' };
}

export function gaugeLink(secret: string): string {
    return `${SITE}${PREFIX}${secret}`;
}

/** What the API knows a gauge by. It can read the settings but not change them. */
export async function deviceKey(secret: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
    return Array.from(new Uint8Array(digest).slice(0, 16))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
}
