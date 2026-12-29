'use strict';

// Regression guard for HomeKit accessory identity.
//
// HomeKit identifies accessories by UUID. Every UUID this plugin produces
// must be derived from the legacy seed 'homebridge-tuya' (the PLUGIN_NAME
// used in v3.4.0 and earlier) - NOT from the current npm package name
// 'homebridge-tuya-plus'. v3.5.0 broke this and reset every device in
// HomeKit; v3.5.1 restored it.
//
// These tests fail loudly if anyone "cleans up" the seed back to PLUGIN_NAME.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const SeparateGangsAccessory = require('../lib/SeparateGangsAccessory');

const indexSource = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

// HAP-NodeJS's uuid.generate algorithm, reproduced here so the test does not
// require pulling in homebridge or hap-nodejs. Matches
// https://github.com/homebridge/HAP-NodeJS/blob/master/src/lib/util/uuid.ts
function hapGenerate(data) {
    const sha1 = crypto.createHash('sha1').update(data).digest('hex');
    let i = -1;
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        i += 1;
        if (c === 'y') return ((parseInt(sha1[i], 16) & 0x3) | 0x8).toString(16);
        return sha1[i];
    });
}

describe('index.js UUID seed constants', () => {
    test("UUID_SEED is 'homebridge-tuya' (legacy v3.4.0 PLUGIN_NAME)", () => {
        expect(indexSource).toMatch(/const\s+UUID_SEED\s*=\s*'homebridge-tuya'\s*;/);
    });

    test("PLUGIN_NAME is 'homebridge-tuya-plus' (current npm package name)", () => {
        expect(indexSource).toMatch(/const\s+PLUGIN_NAME\s*=\s*'homebridge-tuya-plus'\s*;/);
    });

    test('every UUID.generate(...) call uses UUID_SEED, never PLUGIN_NAME', () => {
        const calls = indexSource.match(/UUID\.generate\([^)]*\)/g) || [];
        expect(calls.length).toBeGreaterThan(0);
        for (const call of calls) {
            expect(call).toMatch(/UUID_SEED/);
            expect(call).not.toMatch(/PLUGIN_NAME/);
        }
    });
});

// Homebridge finds a plugin's config block, and hands cached accessories over
// from homebridge-tuya, by this name. Any other alias orphans both.
describe('platform alias shared with homebridge-tuya', () => {
    test("pluginAlias in config.schema.json is 'TuyaLan'", () => {
        expect(require('../config.schema.json').pluginAlias).toBe('TuyaLan');
    });

    test("PLATFORM_NAME is 'TuyaLan'", () => {
        expect(indexSource).toMatch(/const\s+PLATFORM_NAME\s*=\s*'TuyaLan'\s*;/);
    });
});

// Gangs shown as separate accessories. The light UUIDs are also the ones
// homebridge-tuya-community uses, so its users keep their lights when they switch.
describe('gang UUIDs', () => {
    const listGang = Accessory => SeparateGangsAccessory.listGangs(
        Accessory,
        { name: 'Wall', outlets: [{ name: 'Yard', dp: 2 }], lightCount: 2, outletCount: 2, switchCount: 2 },
        'f7bd0a51-7bb8-4405-9ea6-d3da81023f2f',
        { generate: hapGenerate },
    ).find(({ dp }) => dp === '2').UUID;

    test.each([
        ['MultiLight', require('../lib/MultiLightAccessory'), '7c855a20-552b-4db6-a588-0948bf7e1657'],
        ['CustomMultiLight', require('../lib/CustomMultiLightAccessory'), '7c855a20-552b-4db6-a588-0948bf7e1657'],
        ['MultiOutlet', require('../lib/MultiOutletAccessory'), '6460e49e-8831-4f48-84de-93acb0ac2e90'],
        ['CustomMultiOutlet', require('../lib/CustomMultiOutletAccessory'), '6460e49e-8831-4f48-84de-93acb0ac2e90'],
        ['Switch', require('../lib/SwitchAccessory'), '5bfb7bf8-0635-439d-95cd-8bf477bcd62b'],
    ])('%s is stable', (type, Accessory, uuid) => {
        expect(listGang(Accessory)).toBe(uuid);
    });
});

describe('UUID stability against v3.4.0', () => {
    // Pinned outputs derived from `homebridge-tuya:<deviceId>` (the v3.4.0
    // seed). If any of these change, every existing user's HomeKit identity
    // resets on upgrade.
    const fixtures = [
        {
            seed: 'homebridge-tuya:bf1234567890abcdef1234',
            uuid: 'f7bd0a51-7bb8-4405-9ea6-d3da81023f2f',
        },
        {
            seed: 'homebridge-tuya:fake:device-001',
            uuid: '4922e84f-cbd0-415f-8ad4-43d7891ace87',
        },
    ];

    test.each(fixtures)('UUID for "$seed" is stable', ({ seed, uuid }) => {
        expect(hapGenerate(seed)).toBe(uuid);
    });

    test('legacy seed and v3.5.0 broken seed produce different UUIDs', () => {
        const id = 'bf1234567890abcdef1234';
        expect(hapGenerate('homebridge-tuya:' + id))
            .not.toBe(hapGenerate('homebridge-tuya-plus:' + id));
    });
});
