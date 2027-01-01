import { webcrypto } from 'crypto';
import { TextEncoder } from 'util';
import { deviceKey, gaugeLink, parseGaugeHash } from '../gaugeLink';

// The example shared by the gauge, the backend and the website.
const SECRET = 'AAECAwQFBgcICQoLDA0ODw';
const KEY = '5d2611d5a4dd2b40b277dfdb5ecf5b49';

// jsdom has neither of these.
beforeAll(() => {
    Object.defineProperty(globalThis.crypto, 'subtle', { configurable: true, value: webcrypto.subtle });
    Object.defineProperty(globalThis, 'TextEncoder', { configurable: true, value: TextEncoder });
});

describe('parseGaugeHash', () => {
    it.each(['', '#', '#other', '#section=d', `#x=${SECRET}`])('ignores %p', (hash) => {
        expect(parseGaugeHash(hash)).toEqual({ kind: 'none' });
    });

    it.each([
        ['an empty secret', '#d='],
        ['21 characters', `#d=${SECRET.slice(0, 21)}`],
        ['23 characters', `#d=${SECRET}A`],
        ['a character outside base64url', `#d=+${SECRET.slice(1)}`],
        ['an impossible last character', `#d=${SECRET.slice(0, 21)}B`],
        ['something after the secret', `#d=${SECRET}&x=1`],
    ])('rejects %s', (_label, hash) => {
        expect(parseGaugeHash(hash)).toEqual({ kind: 'bad' });
    });

    it.each(['A', 'Q', 'g', 'w'])('accepts a secret ending in %s', (last) => {
        const secret = SECRET.slice(0, 21) + last;
        expect(parseGaugeHash(`#d=${secret}`)).toEqual({ kind: 'link', secret });
    });
});

describe('gaugeLink', () => {
    it('builds the link the gauge shows, with the secret after the #', () => {
        expect(gaugeLink(SECRET)).toBe(`https://app.flowebb.com/#d=${SECRET}`);
    });
});

describe('deviceKey', () => {
    it('gives the shared example', async () => {
        await expect(deviceKey(SECRET)).resolves.toBe(KEY);
    });
});
