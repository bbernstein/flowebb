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

const storage = uncomment(read('../../modules/storage/main.tf'));
const storageOutputs = uncomment(read('../../modules/storage/outputs.tf'));
const compute = uncomment(read('../../modules/compute/main.tf'));
const prod = uncomment(read('main.tf'));

// Returns the body of the first block whose opening line starts with `header`,
// up to its matching brace, so a match in another block cannot satisfy a test.
function block(tf, header) {
  const start = tf?.search(new RegExp(`^[ \\t]*${header}[ \\t]*=?[ \\t]*\\{`, 'm')) ?? -1;
  if (start === -1) return undefined;
  const open = tf.indexOf('{', start);
  for (let i = open, depth = 0; i < tf.length; i++) {
    if (tf[i] === '{') depth++;
    else if (tf[i] === '}' && --depth === 0) return tf.slice(open + 1, i);
  }
  return undefined;
}

test('device-settings table', () => {
  const table = block(storage, 'resource "aws_dynamodb_table" "device_settings"');
  assert.ok(table, 'the table resource exists');
  assert.match(table, /^\s*name\s*=\s*"device-settings"\s*$/m);
  assert.match(table, /^\s*billing_mode\s*=\s*"PAY_PER_REQUEST"\s*$/m);
  assert.match(table, /^\s*hash_key\s*=\s*"deviceKey"\s*$/m);
  const attribute = block(table, 'attribute');
  assert.ok(attribute, 'the table has an attribute block');
  assert.match(attribute, /^\s*name\s*=\s*"deviceKey"\s*$/m);
  assert.match(attribute, /^\s*type\s*=\s*"S"\s*$/m);
  const ttl = block(table, 'ttl');
  assert.ok(ttl, 'the table has a ttl block');
  assert.match(ttl, /^\s*attribute_name\s*=\s*"ttl"\s*$/m);
  assert.match(ttl, /^\s*enabled\s*=\s*true\s*$/m);
});

test('Lambda can use it', () => {
  const arns = list(block(storageOutputs, 'output "dynamodb_table_arns"'), 'value');
  assert.ok(arns, 'the output has a value list');
  assert.match(arns, /\baws_dynamodb_table\.device_settings\.arn\b/);
});

test('Lambda knows its name', () => {
  const graphql = block(compute, 'resource "aws_lambda_function" "graphql"');
  const variables = block(block(graphql, 'environment'), 'variables');
  assert.ok(variables, 'the graphql function has environment variables');
  assert.match(variables, /^\s*DEVICE_SETTINGS_TABLE\s*=\s*var\.device_settings_table_name\s*$/m);
  const computeModule = block(prod, 'module "compute"');
  assert.ok(computeModule, 'prod has the compute module');
  assert.match(computeModule, /^\s*device_settings_table_name\s*=\s*module\.storage\.device_settings_table_name\s*$/m);
  const output = block(storageOutputs, 'output "device_settings_table_name"');
  assert.ok(output, 'storage outputs the table name');
  assert.match(output, /^\s*value\s*=\s*aws_dynamodb_table\.device_settings\.name\s*$/m);
});

test('API is throttled', () => {
  const stage = block(compute, 'resource "aws_apigatewayv2_stage" "main"');
  const settings = block(stage, 'default_route_settings');
  assert.ok(settings, 'the stage has default_route_settings');
  assert.match(settings, /^\s*throttling_rate_limit\s*=\s*100\s*$/m);
  assert.match(settings, /^\s*throttling_burst_limit\s*=\s*200\s*$/m);
  assert.doesNotMatch(stage, /\bignore_changes\b/, 'Terraform applies the limits');
});

test('CI role can update a stage that has access logging', () => {
  const statements = [...ciRole.matchAll(/\{[^{}]*"logs:CreateLogDelivery"[^{}]*\}/g)];
  assert.equal(statements.length, 1, 'one statement grants log delivery');
  const [statement] = statements[0];
  const actions = list(statement, 'Action');
  assert.ok(actions, 'the statement has an Action list');
  for (const action of [
    'CreateLogDelivery',
    'GetLogDelivery',
    'UpdateLogDelivery',
    'DeleteLogDelivery',
    'ListLogDeliveries',
    'PutResourcePolicy',
    'DescribeResourcePolicies',
  ]) {
    assert.match(actions, new RegExp(`"logs:${action}"`));
  }
  assert.match(statement, /^\s*Resource\s*=\s*"\*"\s*$/m);
});
