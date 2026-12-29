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

function start(type, config = {}, cached = {}) {
    const platform = { ...makeMockPlatform(), api: { hap, versionGreaterOrEqual: () => true } };
    const device = Object.assign(new EventEmitter(), {
        context: { name: 'Lamp', type, ...config }, state: {}, connected: true, update: jest.fn(() => true), _connect: jest.fn(),
    });
    const accessory = new PlatformAccessory('Lamp', 'uuid', 5);
    const isNew = !Object.keys(cached).length;
    if (!isNew) accessory.addService(Service.Lightbulb, 'Lamp');
    Object.keys(cached).forEach(name => { accessory.getService(Service.Lightbulb).getCharacteristic(Characteristic[name]).value = cached[name]; });
    new TYPES[type](platform, accessory, device, isNew);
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

const ON = { ...WHITE, 20: true, 23: 500 };
const inPieces = (state, order = Object.keys(state)) => order.map(dp => [{ [dp]: state[dp] }]);

describe.each(Object.keys(TYPES))('a newer %s', type => {
    test.each([
        ['at once', [[ON]]],
        ['after it was out of reach', [[{}, false], [ON]]],
        ['one by one', inPieces(ON)],
        ['one by one, the last one first', inPieces(ON, Object.keys(ON).reverse())],
        ['one by one, with the brightness last', inPieces(ON, [20, 21, 23, 24, 22])],
        ['one by one, with the mode last', inPieces(ON, [20, 22, 23, 24, 21])],
        ['by id and by code', [[{ switch_led: true }], [{ ...ON, switch_led: true, bright_value: 500 }]]],
    ])('works without any settings if it reports its state %s', async (_, reports) => {
        const { device, report, get, shown, values, warnings, log } = start(type, { minWhiteColor: 150, maxWhiteColor: 350 });
        reports.forEach(args => report(...args));

        // HomeKit has to be told, because nobody may be reading right now.
        const expected = [true, 50, 250];
        expect(values('On', 'Brightness', 'ColorTemperature')).toEqual(expected);
        await expect(shown('On', 'Brightness', 'ColorTemperature')).resolves.toEqual(expected);

        await get('On').write(false);
        await get('Brightness').write(100);
        await get('Brightness').write(1);
        expect(device.update.mock.calls).toEqual([[{ 20: false }], [{ 22: 1000 }], [{ 22: 10 }]]);

        report({ 20: false, 22: 1000 });
        expect(values('On', 'Brightness')).toEqual([false, 100]);
        expect(warnings()).toEqual([]);
        expect(log.warn).not.toHaveBeenCalled();
    });

    test.each([['at once', [[ON]]], ['one by one', inPieces(ON)], ['with the mode last', inPieces(ON, [20, 22, 23, 24, 21])]])('replaces what was cached from before a restart, reported %s', (_, reports) => {
        const cached = { On: false, Brightness: 10, ColorTemperature: 150, Hue: 240, Saturation: 80 };
        const { report, values } = start(type, { minWhiteColor: 150, maxWhiteColor: 350 }, cached);
        report({}, false);
        reports.forEach(args => report(...args));
        expect(values('On', 'Brightness', 'ColorTemperature')).toEqual([true, 50, 250]);
    });

    test('stays one if its brightness comes as text', async () => {
        const { report, shown, values } = start(type);
        report(ON);
        report({ 22: '1000' });
        expect(values('On', 'Brightness')).toEqual([true, 100]);
        await expect(shown('On', 'Brightness')).resolves.toEqual([true, 100]);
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

    test('shows a color that came before the brightness', () => {
        const { report, values } = start('RGBTWLight');
        inPieces(COLOR, [20, 21, 24, 22]).forEach(args => report(...args));
        expect(values('On', 'Hue', 'Saturation', 'Brightness')).toEqual([true, 52, 100, 100]);
    });

    test('stays on in HomeKit if it reports its mode before it confirms that it was turned on', async () => {
        const { report, get } = start('RGBTWLight', { dpPower: 20, dpMode: 21, dpBrightness: 22, dpColorTemperature: 23, dpColor: 24 });
        report({ 20: false, 22: 500 });
        await get('On').write(true);
        const { changes } = get('On');
        changes.length = 0;
        report({ 21: 'white' });
        report({ 20: true });
        expect(changes).toEqual([]);
        expect(get('On').value).toBe(true);
    });

    test('shows white in HomeKit once it is clear that it is not in color mode', () => {
        const { report, values } = start('RGBTWLight', {}, { Hue: 240, Saturation: 80 });
        inPieces(WHITE, [20, 22, 23, 24, 21]).forEach(args => report(...args));
        const { h, s } = TYPES.RGBTWLight.prototype.convertHomeKitColorTemperatureToHomeKitColor(140);
        expect(values('ColorTemperature', 'Brightness', 'Hue', 'Saturation')).toEqual([140, 50, h, s]);
    });

    test('gets a color in whole numbers', async () => {
        const { device, report, get } = start('RGBTWLight');
        report(COLOR);
        const written = Promise.all([get('Hue').write(120.5), get('Saturation').write(33.33)]);
        await jest.advanceTimersByTimeAsync(500);
        await written;
        expect(device.update.mock.calls).toEqual([[{ 24: '0079014d03e8' }]]);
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

test('a light with older data points keeps the scales that come with its colorFunction', async () => {
    const { device, report, get, values } = start('RGBTWLight', { colorFunction: 'HSB' });
    report({ 20: false, 22: 500 });
    report({ 1: true, 2: 'white', 3: 500, 4: 500, 5: '00f003e803e8' });
    expect(values('On', 'Brightness')).toEqual([true, 49]);
    await get('Brightness').write(75);
    expect(device.update.mock.calls).toEqual([[{ 3: 754 }]]);
});

test.each([
    ['RGBTWLight', { 1: true, 2: 'white', 3: 255, 4: 255, 5: '00ff000078ffff' }, { 3: 140 }],
    ['TWLight', { 1: true, 2: 255, 3: 255 }, { 2: 140 }],
])('a %s that reports its older data points after the newer ones is left as it was', async (type, state, command) => {
    const { device, report, get, shown, values } = start(type);
    report({ 20: false, 22: 500 });
    expect(values('On', 'Brightness')).toEqual([false, type === 'TWLight' ? 50 : 100]);
    report(state);
    expect(values('On', 'Brightness')).toEqual([true, 100]);
    await expect(shown('On', 'Brightness')).resolves.toEqual([true, 100]);
    await get('Brightness').write(50);
    expect(device.update.mock.calls).toEqual([[command]]);
    expect(device.context).toEqual({ name: 'Lamp', type });
});
