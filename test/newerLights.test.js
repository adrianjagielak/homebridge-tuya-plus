'use strict';

// Lights that number their data points from 20, without any of them in their settings.

const EventEmitter = require('events');
const { hap, PlatformAccessory } = require('./support/fakeHap');
const { makeMockPlatform } = require('./support/mocks');

const { Service, Characteristic } = hap;
const TYPES = {
    RGBTWLight: require('../lib/RGBTWLightAccessory'),
    TWLight: require('../lib/TWLightAccessory'),
};
const WHITE = { 20: false, 21: 'white', 22: 500, 23: 1000, 24: '003403e803e8', 25: '000e0d0000000000000000c80000', 26: 0 };
const COLOR = { ...WHITE, 20: true, 21: 'colour' };

function start(type, config = {}) {
    const platform = { ...makeMockPlatform(), api: { hap, versionGreaterOrEqual: () => true } };
    const device = Object.assign(new EventEmitter(), {
        context: { name: 'Lamp', type, ...config }, state: {}, connected: true, update: jest.fn(() => true), _connect: jest.fn(),
    });
    const accessory = new PlatformAccessory('Lamp', 'uuid', 5);
    new TYPES[type](platform, accessory, device);
    const light = accessory.getService(Service.Lightbulb);
    return {
        device,
        log: platform.log,
        report: (changes, connected = true) => {
            Object.assign(device, { connected, state: { ...device.state, ...changes } });
            device.emit('change', changes, device.state);
        },
        get: name => light.getCharacteristic(Characteristic[name]),
        shown: async (...names) => Promise.all(names.map(name => light.getCharacteristic(Characteristic[name]).read())),
        values: (...names) => names.map(name => light.getCharacteristic(Characteristic[name]).value),
        warnings: () => light.characteristics.flatMap(({ warnings }) => warnings),
    };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe.each(Object.keys(TYPES))('a newer %s', type => {
    test.each([
        ['at once', [[WHITE]]],
        ['after it was out of reach', [[{}, false], [WHITE]]],
        ['one by one', Object.keys(WHITE).map(dp => [{ [dp]: WHITE[dp] }])],
    ])('works without any settings if it reports its state %s', async (_, reports) => {
        const { device, report, get, shown, values, warnings, log } = start(type);
        reports.forEach(args => report(...args));

        expect(values('On')).toEqual([false]);
        await expect(shown('On', 'Brightness')).resolves.toEqual([false, 50]);
        await get('On').write(true);
        await get('Brightness').write(100);
        await get('Brightness').write(1);
        expect(device.update.mock.calls).toEqual([[{ 20: true }], [{ 22: 1000 }], [{ 22: 10 }]]);

        report({ 20: true, 22: 1000 });
        expect(values('On', 'Brightness')).toEqual([true, 100]);
        expect(warnings()).toEqual([]);
        expect(log.warn).not.toHaveBeenCalled();
    });

    test('shows its lowest brightness as 1%', async () => {
        const { report, shown } = start(type);
        report({ ...WHITE, 22: 10 });
        await expect(shown('Brightness')).resolves.toEqual([1]);
    });

    test('uses the whole range of white', async () => {
        const { device, report, get, shown } = start(type, { minWhiteColor: 150, maxWhiteColor: 350 });
        report(WHITE);
        await expect(shown('ColorTemperature')).resolves.toEqual([150]);
        await get('ColorTemperature').write(350);
        expect(device.update).toHaveBeenCalledWith({ 23: 1 });
    });

    test('keeps the scales in its settings', async () => {
        const { report, shown } = start(type, { scaleBrightness: 500, minBrightness: 5 });
        report(WHITE);
        await expect(shown('Brightness')).resolves.toEqual([100]);
    });
});

describe('a newer RGBTWLight', () => {
    test('shows and changes its color', async () => {
        const { device, report, get, shown } = start('RGBTWLight');
        report(COLOR);
        await expect(shown('Hue', 'Saturation', 'Brightness')).resolves.toEqual([52, 100, 100]);

        const written = get('Hue').write(120);
        await jest.advanceTimersByTimeAsync(500);
        await written;
        expect(device.update.mock.calls).toEqual([[{ 24: '007803e803e8' }]]);
    });

    test('understands the JSON color of the cloud', async () => {
        const { report, shown } = start('RGBTWLight');
        report({ ...COLOR, 24: '{"h":52,"s":500,"v":1000}' });
        await expect(shown('Hue', 'Saturation', 'Brightness')).resolves.toEqual([52, 50, 100]);
    });
});

describe.each([
    ['that has older data points as well', {}, { 1: true, 2: 'white', 3: 255, 4: 255, 5: '', 20: false, 22: 1000 }, true, { 1: false }],
    ['whose settings name a data point', { dpPower: 7 }, { ...WHITE, 7: true }, true, { 7: false }],
    ['whose data point 20 is no switch', {}, { 20: 5, 22: 1000 }, false, { 1: true }],
    ['with a switch 20 but no brightness', {}, { 20: true }, false, { 1: true }],
])('a light %s', (_, config, state, isOn, command) => {
    test.each(Object.keys(TYPES))('is left as it was (%s)', async type => {
        const { device, report, get, shown } = start(type, config);
        report(state);
        await expect(shown('On')).resolves.toEqual([isOn]);
        await get('On').write(!isOn);
        expect(device.update.mock.calls).toEqual([[command]]);
        expect(device.context).toEqual({ name: 'Lamp', type, ...config });
    });
});
