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

// In the code but never documented, so not offered.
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
    const options = matches(accessorySources, /this\.device\.context\.(\w+)/g).filter(option => option !== 'UUID');
    // Dehumidifier builds these names, and accepts an older spelling of each.
    const dataPoints = matches(accessorySources, /getDp\('(\w+)'\)/g).flatMap(name => ['dp' + name, 'dps' + name]);
    expect(dataPoints).toContain('dpsHumidity');

    expect([...options, ...dataPoints].filter(option => !(option in deviceOptions))).toEqual([]);
  });

  // Read by the platform rather than an accessory, so the test above misses it.
  test('offers separateAccessories for every type with gangs, except MultiLight, which has no choice', () => {
    const { condition } = deviceOptions.separateAccessories;
    const isShown = type => !!new Function('model', 'arrayIndices', condition.functionBody)({ devices: [{ type }] }, [0]);
    const types = deviceOptions.type.oneOf.map(option => option.enum[0]);
    const withGangs = types.filter(type => fs.existsSync(join(ROOT, 'lib', `${type}Accessory.js`))
      && require(`../lib/${type}Accessory`).getGangs);
    expect(withGangs).toContain('MultiLight');
    expect(types.filter(isShown).sort()).toEqual(withGangs.filter(type => type !== 'MultiLight').sort());
  });

  // Switches for developing and testing the plugin: kept when the form is saved,
  // but never shown to anyone who hasn't set them.
  test('shows the debug switches and fake only when they are already set', () => {
    const { debug } = configSchema.schema.properties;
    const switches = matches(fs.readFileSync(join(ROOT, 'index.js'), 'utf8'), /_debugConfig\(\)\.(\w+)/g);
    expect(Object.keys(debug.properties).sort()).toEqual(switches.sort());

    const isShown = ({ condition }, model) => !!new Function('model', 'arrayIndices', condition.functionBody)(model, [0]);
    expect(isShown(debug, {})).toBe(false);
    expect(isShown(deviceOptions.fake, { devices: [{}] })).toBe(false);
    expect(isShown(deviceOptions.fake, { devices: [{ fake: false }] })).toBe(true);
    switches.forEach((name) => {
      expect(isShown(debug.properties[name], {})).toBe(false);
      expect(isShown(debug.properties[name], { debug: {} })).toBe(false);
      expect(isShown(debug.properties[name], { debug: { [name]: false } })).toBe(true);
    });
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
