import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const tf = readFileSync(fileURLToPath(new URL('./main.tf', import.meta.url)), 'utf8');
const blocks = [...tf.matchAll(/custom_error_response\s*\{([^}]*)\}/g)].map((m) => m[1]);

for (const code of [403, 404]) {
  test(`missing pages (${code}) are served as 404.html with a 404 status`, () => {
    const block = blocks.find((b) => new RegExp(`error_code\\s*=\\s*${code}\\b`).test(b));
    assert.ok(block, `custom_error_response for ${code} exists`);
    assert.match(block, /response_page_path\s*=\s*"\/404\.html"/);
    assert.match(block, /response_code\s*=\s*404\b/);
  });
}

// Commented-out lines are dropped, so a disabled entry cannot satisfy a test.
const moduleTf = readdirSync(new URL('.', import.meta.url))
  .filter((name) => name.endsWith('.tf'))
  .map((name) => readFileSync(new URL(name, import.meta.url), 'utf8'))
  .join('\n')
  .replace(/^[ \t]*(#|\/\/).*$/gm, '');

test('the distribution names the managed CachingOptimized cache policy by ID', () => {
  assert.match(moduleTf, /^\s*cache_policy_id\s*=\s*"658327ea-f89d-4fab-a63d-7e88639e58f6"\s*$/m);
  assert.doesNotMatch(moduleTf, /data\s+"aws_cloudfront_cache_policy"/);
});
