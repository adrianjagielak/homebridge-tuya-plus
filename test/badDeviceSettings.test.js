'use strict';

const EventEmitter = require('events');
const { HAP, makeMockAccessory, makeMockPlatform } = require('./support/mocks');

// A class, because EnergyCharacteristics extends it.
const Characteristic = Object.assign(class {}, HAP.Characteristic);
const hap = { ...HAP, Characteristic, uuid: { generate: s => 'uuid:' + s } };

let TuyaLan;
require('../index')({
    platformAccessory: function PlatformAccessory() { return makeMockAccessory(); },
    hap,
    registerPlatform: (plugin, name, cls) => { TuyaLan = cls; },
});

// Set a device up the way a Homebridge start does, up to its first state report.
function start(context) {
    const { log } = makeMockPlatform();
    const platform = new TuyaLan(log, { devices: [] }, { hap, on: jest.fn() });
    platform.registerPlatformAccessories = jest.fn();
    platform._updateAccessoryInformation = jest.fn();

    const device = Object.assign(new EventEmitter(), {
        context: { id: 'bf1234567890abcdef12', name: 'Bad Device', UUID: 'uuid', ...context },
        state: {},
        connected: true,
        _connect: jest.fn(),
    });
    platform.addAccessory(device);
    device.emit('change', {}, device.state);
    return { device, log };
}

// Anything thrown here would be uncaught in Homebridge and stop it.
describe('a device with unusable settings', () => {
    test.each([
        ['missing outlets', { type: 'CustomMultiOutlet' }, 'The outlets definition is missing'],
        ['an invalid mode value', { type: 'AirConditioner', cmdCool: 'very cold' }, "The cmdCool doesn't appear to be valid"],
        ['an invalid value read at the first state report', { type: 'RGBTWLight', cmdWhite: 'white mode' }, "The cmdWhite doesn't appear to be valid"],
    ])('is reported once and left out: %s', (_, context, reason) => {
        const { device, log } = start(context);

        expect(log.error).toHaveBeenCalledTimes(1);
        expect(log.error).toHaveBeenCalledWith(
            expect.stringContaining('could not be set up'), 'Bad Device', device.context.id, expect.stringContaining(reason));
        expect(device.listenerCount('change')).toBe(0);
    });
});
