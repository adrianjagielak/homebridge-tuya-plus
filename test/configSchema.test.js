'use strict';

const fs = require('fs');
const { join } = require('path');

const ROOT = join(__dirname, '..');
const rawSchema = fs.readFileSync(join(ROOT, 'config.schema.json'), 'utf8');
const configSchema = JSON.parse(rawSchema);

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

const deviceOptions = configSchema.schema.properties.devices.items.properties;
const accessorySources = fs.readdirSync(join(ROOT, 'lib'))
  .map(file => fs.readFileSync(join(ROOT, 'lib', file), 'utf8'))
  .join('\n');
const classDef = fs.readFileSync(join(ROOT, 'index.js'), 'utf8').match(/const CLASS_DEF = \{([^}]*)\}/)[1];

const matches = (text, pattern) => [...new Set([...text.matchAll(pattern)].map(match => match[1]))];

// Read by the code but never documented, so not offered.
const UNDOCUMENTED_OPTIONS = ['cmdContinuous', 'cmdInterval', 'dp', 'dpOpenClose', 'syncBrightnessToWLED'];
const UNDOCUMENTED_TYPES = ['doorbell'];

// The Homebridge UI saves only what its form knows: an option missing from the
// schema is deleted from the user's config the next time they save the form.
describe('config.schema.json device options', () => {
  test('defines every key once', () => {
    // JSON.parse silently keeps the last of two equal keys, so the first one's field disappears.
    const minified = rawSchema.replace(/("(?:\\.|[^"\\])*")|\s+/g, '$1');
    expect(minified === JSON.stringify(configSchema)).toBe(true);
  });

  test('offers every device type, and only existing ones', () => {
    const offered = deviceOptions.type.oneOf.map(option => option.enum[0].toLowerCase()).filter(type => type !== 'null');
    const supported = matches(classDef, /(\w+):/g).filter(type => !UNDOCUMENTED_TYPES.includes(type));
    expect(offered.sort()).toEqual(supported.sort());
  });

  test('includes every option an accessory reads', () => {
    const missing = matches(accessorySources, /this\.device\.context\.(\w+)/g)
      .filter(option => option !== 'UUID' && !(option in deviceOptions) && !UNDOCUMENTED_OPTIONS.includes(option));
    expect(missing).toEqual([]);
  });

  // A checkbox can't show "not set": the form saves an untouched one as false,
  // which would switch off an option that is on by default.
  test('does not use a checkbox for an option that is on by default', () => {
    const onByDefault = matches(accessorySources, /_coerceBoolean\(this\.device\.context\.(\w+), (?!false)/g);
    expect(onByDefault).toContain('nativeCountdown');

    const checkboxes = onByDefault.filter(option => (deviceOptions[option]['x-schema-form'] || {}).type !== 'select');
    expect(checkboxes).toEqual([]);
  });
});
