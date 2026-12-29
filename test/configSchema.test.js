'use strict';

const configSchema = require('../config.schema.json');

function collectSubschemas(node, path = 'schema') {
  if (Array.isArray(node)) return node.flatMap((child, i) => collectSubschemas(child, `${path}[${i}]`));
  if (!node || typeof node !== 'object') return [];
  return [
    { path, node },
    ...Object.entries(node).flatMap(([key, child]) => collectSubschemas(child, `${path}.${key}`)),
  ];
}

describe('config.schema.json', () => {
  // `"required": true` on a field is draft-03 syntax: the Homebridge UI still
  // accepts it, but it isn't valid JSON Schema and fails Homebridge's plugin checks.
  test('lists required fields on the parent object, never as a flag on a field', () => {
    const flagged = collectSubschemas(configSchema.schema)
      .filter(({ node }) => typeof node.required === 'boolean')
      .map(({ path }) => path);

    expect(flagged).toEqual([]);
  });

  test('only requires fields that exist', () => {
    const unknown = collectSubschemas(configSchema.schema)
      .filter(({ node }) => Array.isArray(node.required))
      .flatMap(({ path, node }) => node.required
        .filter((name) => !(name in (node.properties || {})))
        .map((name) => `${path}: ${name}`));

    expect(unknown).toEqual([]);
  });
});
