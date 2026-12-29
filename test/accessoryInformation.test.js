'use strict';

const { HAP, makeMockDevice, makeMockPlatform } = require('./support/mocks');

// A class, because EnergyCharacteristics extends it.
const Characteristic = Object.assign(class {}, HAP.Characteristic, {
    Manufacturer: { UUID: '20' },
    Model: { UUID: '21' },
    SerialNumber: { UUID: '30' },
    FirmwareRevision: { UUID: '52' },
});
const hap = { ...HAP, Characteristic, uuid: { generate: s => 'uuid:' + s } };

const ID = 'bf1234567890abcdef12';
const DEFAULT_SERIAL = ID.slice(8);

class PlatformAccessory {
    constructor(displayName, uuid, category) {
        Object.assign(this, { displayName, UUID: uuid, category });
        this.values = new Map();
        this.info = {
            setCharacteristic: jest.fn((type, value) => {
                this.values.set(type, value);
                return this.info;
            }),
        };
    }
    getService() { return this.info; }
    addService() {}
    on() {}
    get serial() { return this.values.get(Characteristic.SerialNumber); }
    get firmware() { return this.values.get(Characteristic.FirmwareRevision); }
    get manufacturer() { return this.values.get(Characteristic.Manufacturer); }
    get model() { return this.values.get(Characteristic.Model); }
}

let TuyaLan;
require('../index')({
    platformAccessory: PlatformAccessory,
    hap,
    registerPlatform: (plugin, name, cls) => { TuyaLan = cls; },
});

// Run addAccessory the way a Homebridge start does. Pass the accessory of an
// earlier start as `cached` to restore it from the cache.
function start(config = {}, cached = null) {
    const { log } = makeMockPlatform();
    const platform = new TuyaLan(log, { devices: [] }, { hap, on: jest.fn() });
    platform.registerPlatformAccessories = jest.fn();
    platform.removeAccessory = jest.fn();
    const UUID = 'uuid:' + ID;
    if (cached) {
        // Homebridge 2 does this to every cached accessory at startup.
        cached.values.set(Characteristic.FirmwareRevision, '0');
        platform.cachedAccessories.set(UUID, cached);
    }
    const device = makeMockDevice({}, { id: ID, type: 'outlet', UUID, manufacturer: undefined, model: undefined, ...config });
    platform.addAccessory(device);
    const { accessory } = platform.cachedAccessories.get(UUID);
    return { accessory, log, platform };
}

describe('accessory information', () => {
    test('without the options, uses the default serial and leaves the firmware to Homebridge', () => {
        const { accessory, log } = start();
        expect(accessory.serial).toBe(DEFAULT_SERIAL);
        expect(accessory.manufacturer).toBe('Unknown');
        expect(accessory.model).toBe('Unknown');
        expect(accessory.values.has(Characteristic.FirmwareRevision)).toBe(false);

        start({}, accessory);
        expect(accessory.serial).toBe(DEFAULT_SERIAL);
        expect(accessory.firmware).toBe('0');
        expect(log.warn).not.toHaveBeenCalled();
    });

    test('setting, changing and removing the options reaches an accessory that is already paired', () => {
        const { accessory } = start();

        const second = start({ serialNumber: 'SN-1', firmwareVersion: '1.2.3', manufacturer: 'Acme', model: 'Plug' }, accessory);
        expect(second.accessory).toBe(accessory);
        expect(second.platform.registerPlatformAccessories).not.toHaveBeenCalled();
        expect(second.platform.removeAccessory).not.toHaveBeenCalled();
        expect(accessory).toMatchObject({ serial: 'SN-1', firmware: '1.2.3', manufacturer: 'Acme', model: 'Plug' });

        start({ serialNumber: 'SN-2', firmwareVersion: '1.2.4' }, accessory);
        expect(accessory).toMatchObject({ serial: 'SN-2', firmware: '1.2.4', manufacturer: 'Unknown', model: 'Unknown' });

        start({}, accessory);
        expect(accessory).toMatchObject({ serial: DEFAULT_SERIAL, firmware: '0' });
        expect(accessory.UUID).toBe('uuid:' + ID);
    });

    test('passes numbers on as strings', () => {
        const { accessory } = start({ serialNumber: 12345, firmwareVersion: 1.2, manufacturer: 5, model: 42 });
        expect(accessory).toMatchObject({ serial: '12345', firmware: '1.2', manufacturer: '5', model: '42' });
    });

    test.each(['', '  ', 'A', 7, null, true, {}])('falls back to the default serial for %p', serialNumber => {
        expect(start({ serialNumber }).accessory.serial).toBe(DEFAULT_SERIAL);
    });

    test('never hands HAP a serial number it would refuse', () => {
        expect(start({ id: 'short' }).accessory.serial).toBe('Default-SerialNumber');
    });

    test.each([['1', '1'], ['1.2', '1.2'], [' 1.2.3 ', '1.2.3'], ['V1.1.17', '1.1.17']])('accepts firmware version %p', (firmwareVersion, expected) => {
        const { accessory, log } = start({ firmwareVersion });
        expect(accessory.firmware).toBe(expected);
        expect(log.warn).not.toHaveBeenCalled();
    });

    test.each(['latest', '1.2.3.4', '1.0-beta', '1.'])('ignores firmware version %p with a warning', firmwareVersion => {
        const { accessory, log } = start({ firmwareVersion });
        expect(accessory.values.has(Characteristic.FirmwareRevision)).toBe(false);
        expect(log.warn).toHaveBeenCalledTimes(1);
    });

    test.each(['', null])('treats firmware version %p as not set', firmwareVersion => {
        const { accessory, log } = start({ firmwareVersion });
        expect(accessory.values.has(Characteristic.FirmwareRevision)).toBe(false);
        expect(log.warn).not.toHaveBeenCalled();
    });
});
