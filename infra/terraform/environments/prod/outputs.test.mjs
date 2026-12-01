import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const prodMain = read('./main.tf');
const storageOutputs = read('../../modules/storage/outputs.tf');

// Returns the body of `output "<name>" { ... }`, matching nested braces.
function outputBlock(tf, name) {
  const start = tf.search(new RegExp(`output\\s+"${name}"\\s*\\{`));
  if (start === -1) return undefined;
  let depth = 0;
  for (let i = tf.indexOf('{', start); i < tf.length; i++) {
    if (tf[i] === '{') depth++;
    else if (tf[i] === '}' && --depth === 0) return tf.slice(start, i + 1);
  }
  return undefined;
}

test('storage module exposes the frontend bucket name, not its domain', () => {
  const block = outputBlock(storageOutputs, 'frontend_bucket_name');
  assert.ok(block, 'output "frontend_bucket_name" exists in the storage module');
  assert.match(block, /value\s*=\s*aws_s3_bucket\.frontend\.(bucket|id)\s*$/m);
});

test('prod frontend_deployment_details.frontend_bucket_name is the bucket name (#3)', () => {
  const block = outputBlock(prodMain, 'frontend_deployment_details');
  assert.ok(block, 'output "frontend_deployment_details" exists in prod main.tf');
  assert.match(block, /frontend_bucket_name\s*=\s*module\.storage\.frontend_bucket_name\s*$/m);
});
