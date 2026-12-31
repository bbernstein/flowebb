import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
// Commented-out lines are dropped, so a disabled entry cannot satisfy a test.
const uncomment = (tf) => tf.replace(/^[ \t]*(#|\/\/).*$/gm, '');
const ciRole = uncomment(read('../../modules/github_actions/main.tf'));

// Returns the policy statement (`{ ... }`) that grants the DynamoDB actions,
// so a match elsewhere in the policy cannot satisfy a test.
function dynamodbStatement(tf) {
  const open = [];
  const action = tf.indexOf('"dynamodb:CreateTable"');
  if (action === -1) return undefined;
  for (let i = 0; i < tf.length; i++) {
    if (tf[i] === '{') open.push(i);
    else if (tf[i] === '}') {
      const start = open.pop();
      if (start < action && i > action) return tf.slice(start, i + 1);
    }
  }
  return undefined;
}

// Returns the body of a `Action`/`Resource` list within a statement.
function list(statement, key) {
  return statement?.match(new RegExp(`"?${key}"?\\s*[=:]\\s*\\[([^\\]]*)\\]`))?.[1];
}

test('CI role can manage the device-settings table', () => {
  const resources = list(dynamodbStatement(ciRole), 'Resource');
  assert.ok(resources, 'the DynamoDB statement has a Resource list');
  assert.match(resources, /:table\/device-settings"/);
});

test('CI role can turn on expiry', () => {
  const actions = list(dynamodbStatement(ciRole), 'Action');
  assert.ok(actions, 'the DynamoDB statement has an Action list');
  assert.match(actions, /"dynamodb:UpdateTimeToLive"/);
});
