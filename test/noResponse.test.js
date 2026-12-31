'use strict';

// When HomeKit gets "No Response" from an accessory: until its device has reported its
// state for the first time, and not a moment longer, and for a command that doesn't
// reach the device. The platform and the accessories are real, the devices are not.

const EventEmitter = require('events');
const fs = require('fs');
const plugin = require('../index');
const { hap, PlatformAccessory } = require('./support/fakeHap');
const { makeMockPlatform } = require('./support/mocks');

const { Service, Characteristic, HapStatusError, HAPStatus } = hap;
const NO_RESPONSE = new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
const ID = 'bf1234567890abcdef12';

let TuyaLan;
plugin({
    platformAccessory: PlatformAccessory,
    hap,
    registerPlatform: (name, platform, cls) => { TuyaLan = cls; },
});

const GANGS = { outlets: [{ name: 'One', dp: 1 }, { name: 'Two', dp: 2 }] };
const LIGHT = { 1: true, 2: 'white', 3: 255, 4: 100, 5: '00000000000000' };
const FAN_LIGHT = { 60: true, 62: 1, 63: 'forward', 20: true, 22: 500, 23: 500 };

// Every device type, with the options that give it more services, and a first report.
const DEVICES = [
    ['OccupancySensor', {}, { 1: 'presence', 104: 20 }],
    ['Outlet', { energy: true, voltsId: 20, ampsId: 18, wattsId: 19 }, { 1: true, 18: 100, 19: 100, 20: 2300 }],
    ['SimpleLight', { dpNightLight: 54 }, { 1: true, 54: false }],
    ['RGBTWLight', {}, LIGHT],
    ['RGBTWOutlet', {}, { ...LIGHT, 101: true }],
    ['TWLight', {}, { 1: true, 2: 255, 3: 100 }],
    ['MultiOutlet', { outletCount: 2 }, { 1: true, 2: false }],
    ['CustomMultiOutlet', GANGS, { 1: true, 2: false }],
    ['CustomMultiLight', GANGS, { 1: true, 2: false }],
    ['CustomMultiLight', { ...GANGS, separateAccessories: true }, { 1: true, 2: false }],
    ['MultiLight', { lightCount: 2 }, { 1: true, 2: false }],
    ['AirConditioner', {}, { 1: true, 2: 24, 3: 23, 4: 'cool', 5: '1' }],
    ['IRAirConditioner', { irCodesFile: 'ac.json' }, { 101: 215, 102: 40 }],
    ['AirPurifier', { showAirQuality: true }, { 1: true, 2: 12, 3: 'auto', 4: 'high', 7: false, 21: 'great' }],
    ['AirPurifier', { noRotationSpeed: true, fanSpeedSteps: 4 }, { 1: true, 3: 'auto', 4: 2 }],
    ['Dehumidifier', {}, { 1: true, 4: 50, 6: 2, 7: false, 103: 21, 104: 45 }],
    ['Convector', {}, { 7: true, 2: 21, 3: 20, 4: 'Low', 6: false }],
    ['GarageDoor', {}, { 1: true, 2: true }],
    ['SimpleGarageDoor', { partialOpenMs: 1000, showForceSwitches: true }, { 105: 12 }],
    ['SimpleDimmer', {}, { 1: true, 2: 100 }],
    ['WledDimmer', {}, { 1: true, 2: 255 }],
    ['WledDimmer', { ignoreBrightness: true, presetEffects: [{ id: 3, name: 'Fire' }] }, { 1: true }],
    ['SimpleDimmer2', {}, { 1: true, 2: 100, 3: 100 }],
    ['SimpleBlinds', {}, { 1: 'open' }],
    ['SimpleHeater', {}, { 1: true, 2: 21, 3: 20 }],
    ['Switch', { switchCount: 2 }, { 1: true, 2: false }],
    ['Fan', { dpCurrentTemperature: 7, dpSwing: 8, dpSwingVertical: 9 }, { 1: true, 2: 'forward', 3: '1', 7: 22, 8: true, 9: false }],
    ['FanLight', {}, FAN_LIGHT],
    ['FanLight', {
        dpFanOn: 1, dpFanMode: 2, dpRotationSpeed: 3, dpFanDirection: 8,
        dpLightOn: 15, dpBrightness: 16, dpColorTemp: 19,
        maxSpeed: 5, brightnessSteps: 5,
        colorTempValues: ['Warmwhite', 'Naturalwhite', 'Coolwhite'],
        useStrings: false, useMultiState: false,
    }, { 1: true, 2: 'Normal', 3: 3, 8: 'forward', 15: true, 16: 3, 19: 'Naturalwhite' }],
    ['WaterValve', {}, { 1: false }],
    ['WaterValve', { noTimer: true }, { 1: false }],
    ['WaterValve', { dpCountdown: 11 }, { 1: false, 11: 0 }],
    ['IrrigationSystem', { valveCount: 2 }, { 1: false, 2: false, 46: 90, 49: 'no_rain', 101: false }],
    ['OilDiffuser', {}, { 1: true, 2: '1', 5: true, 6: 'colour', 8: '00000000000000', 9: 0 }],
    ['OilDiffuser', {}, { 1: true, 2: '1', 5: true, 6: 'white', 8: '00000000000000', 9: 0 }],
    ['Doorbell', {}, { 101: '' }],
    ['VerticalBlindsWithTilt', {}, { 1: 'open', 2: 50, 3: 50 }],
    ['PercentBlinds', {}, { 2: 50 }],
    ['ContactSensor', {}, { doorcontact_state: true, battery_percentage: 80 }],
    ['SmokeSensor', {}, { smoke_sensor_status: 'normal', battery_percentage: 80 }],
    ['LeakSensor', {}, { watersensor_state: 'normal', battery_percentage: 80 }],
    ['IRBlaster', {}, { 101: 215, 102: 40 }],
];

// Start Homebridge with the accessories it has in its cache, if any. The device hasn't
// reported anything yet.
function start(config, cached = []) {
    config = { id: ID, name: 'Device', ...config };
    const { log } = makeMockPlatform();
    const accessories = [...cached];
    const api = {
        hap, on: jest.fn(), user: { storagePath: () => '/homebridge' }, versionGreaterOrEqual: () => true,
        registerPlatformAccessories: jest.fn((name, platformName, added) => accessories.push(...added)),
        unregisterPlatformAccessories: jest.fn(),
    };
    const platform = new TuyaLan(log, { devices: [config] }, api);
    cached.forEach(accessory => platform.configureAccessory(accessory));

    const device = Object.assign(new EventEmitter(), {
        context: { ...config, UUID: 'uuid:homebridge-tuya:' + ID },
        state: {}, connected: false, update: jest.fn(() => true), refresh: jest.fn(), _connect: jest.fn(),
    });
    const report = (changes, connected = true) => {
        Object.assign(device, { connected, state: { ...device.state, ...changes } });
        device.emit('change', changes, device.state);
    };
    const get = (type, name) => accessories[0].getService(type).getCharacteristic(Characteristic[name]);
    return { platform, accessories, api, log, device, report, get, addDevice: () => platform.addAccessory(device) };
}

function startDevice(config, cached) {
    const homebridge = start(config, cached);
    homebridge.addDevice();
    return homebridge;
}

// Start it with the accessories of an earlier start, on which the device reported `state`.
function restart(config, state) {
    const before = startDevice(config);
    before.report(state);
    return startDevice(config, before.accessories.map(accessory => accessory.restore()));
}

const has = (characteristic, permission) => characteristic.props.perms.includes(permission);
const isReadable = characteristic => has(characteristic, 'pr') && characteristic.type !== Characteristic.ProgrammableSwitchEvent;
const isWritable = characteristic => has(characteristic, 'pw');
const isDescription = ({ displayName }) => ['ConfiguredName', 'IsConfigured', 'ValveType'].includes(displayName);
// Without a handler, HAP answers a write with success and only keeps the value. That
// is right for these alone, because there is nothing to send to a device.
const isSetting = ({ displayName }) => ['IsConfigured', 'SetDuration', 'TargetHumidifierDehumidifierState'].includes(displayName);
const isHandled = characteristic => !!characteristic.setHandler || characteristic.listenerCount('set') > 0;
// What HomeKit and the plugin keep for themselves, or send to WLED instead.
const isLocal = ([name, characteristic]) => isSetting(characteristic) || /ConfiguredName|TransitionControl|wledEffect/.test(name);
// The state of a device, as opposed to constants such as a name.
const isState = characteristic => isReadable(characteristic) && (has(characteristic, 'ev') || isWritable(characteristic)) && !isDescription(characteristic);

// All characteristics of the plugin's own services, by "service.characteristic".
function characteristicsOf({ accessories }, filter = () => true) {
    const notOurs = [Service.AccessoryInformation, Service.CameraRTPStreamManagement, Service.Microphone, Service.Speaker];
    return accessories.flatMap(({ services }, i) => services.filter(({ type }) => !notOurs.includes(type))
        .flatMap(({ name, subtype, characteristics }) => characteristics.filter(filter)
            .map(characteristic => [[i, name, subtype, characteristic.displayName].filter(part => part !== undefined).join('.'), characteristic])));
}

// What a control shows already, and something else. HAP refuses a color temperature of 0.
const valuesFor = ({ displayName, value }) => {
    if (displayName === 'ColorTemperature') return [200, 300];
    return [value, typeof value === 'boolean' ? !value : value ? 0 : 1];
};

// How requests end: 'ok' or the status of the error.
const outcome = async request => {
    const result = request.then(() => 'ok', error => error.hapStatus || error);
    await jest.advanceTimersByTimeAsync(1000); // some writes wait for more to come
    return result;
};
async function outcomes(characteristics, request) {
    const results = await Promise.all(characteristics.map(([, characteristic]) => outcome(request(characteristic))));
    return Object.fromEntries(characteristics.map(([name], i) => [name, results[i]]));
}
const read = characteristic => characteristic.read();
const write = characteristic => characteristic.write(characteristic.value);
const all = (characteristics, result) => Object.fromEntries(characteristics.map(([name]) => [name, result]));

beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(fs, 'readFileSync').mockReturnValue('{"off": "QUJD", "cool": {"low": {"24": "QUJD"}, "high": {"24": "QUJD"}}, "fan": {"low": "QUJD"}, "dry": "QUJD"}');
});
afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

test('the list has every device type', () => {
    expect(new Set(DEVICES.map(([type]) => type.toLowerCase()))).toEqual(new Set(Object.keys(plugin.CLASS_DEF)));
});

describe.each(DEVICES)('%s %j', (type, options, state) => {
    const config = { type, ...options };

    describe.each([['new', () => startDevice(config)], ['restored', () => restart(config, state)]])('as a %s accessory', (_, begin) => {
        test('answers No Response until the first report, and stores no write', async () => {
            const homebridge = begin();
            const reads = characteristicsOf(homebridge, isState);
            const writes = characteristicsOf(homebridge, isWritable);
            const values = writes.map(([, { value }]) => value);

            await expect(outcomes(reads, read)).resolves.toEqual(all(reads, NO_RESPONSE.hapStatus));
            await expect(outcomes(writes, characteristic => characteristic.write(1))).resolves.toEqual(all(writes, NO_RESPONSE.hapStatus));
            await expect(outcomes(reads, read)).resolves.toEqual(all(reads, NO_RESPONSE.hapStatus));
            expect(writes.map(([, { value }]) => value)).toEqual(values);
            expect(homebridge.device.update).not.toHaveBeenCalled();
        });

        test('answers all requests after it, whether HomeKit was turned down before or not', async () => {
            for (const wasAsked of [true, false]) {
                const homebridge = begin();
                const placeholders = characteristicsOf(homebridge).map(([, { getHandler, setHandler }]) => [getHandler, setHandler]);
                if (wasAsked) {
                    await outcomes(characteristicsOf(homebridge, isReadable), read);
                    await outcomes(characteristicsOf(homebridge, isWritable), write);
                }
                const known = characteristicsOf(homebridge);
                homebridge.report(state);
                expect(homebridge.log.error).not.toHaveBeenCalled();

                known.forEach(([, { getHandler, setHandler }], i) => [getHandler, setHandler].forEach((handler, j) => {
                    if (handler) expect(handler).not.toBe(placeholders[i][j]);
                }));
                const reads = characteristicsOf(homebridge, isReadable);
                const writes = characteristicsOf(homebridge, isWritable);
                expect(writes.filter(([, characteristic]) => !isHandled(characteristic) && !isSetting(characteristic))).toEqual([]);
                await expect(outcomes(reads, read)).resolves.toEqual(all(reads, 'ok'));
                await expect(outcomes(writes, write)).resolves.toEqual(all(writes, 'ok'));
                await expect(outcomes(reads, read)).resolves.toEqual(all(reads, 'ok'));
            }
        });
    });
});

// The accessory has its own handlers in both cases. A command has to fail even if it
// asks for what HomeKit shows already: nobody knows whether that is still true.
describe.each(DEVICES)('%s %j', (type, options, state) => {
    test.each([
        ['is set up without any state, because it is out of reach', homebridge => homebridge.report({}, false)],
        ['is gone after its first report', homebridge => { homebridge.report(state); homebridge.device.connected = false; }],
    ])('fails every command while the device %s', async (_, begin) => {
        const homebridge = restart({ type, ...options }, state);
        begin(homebridge);
        const isOnlyInHomeKit = ([name]) => options.ignoreBrightness && name.endsWith('.Brightness');
        const controls = characteristicsOf(homebridge, isWritable).filter(control => !isLocal(control) && !isOnlyInHomeKit(control));
        for (const i of [0, 1])
            await expect(outcomes(controls, control => control.write(valuesFor(control)[i]))).resolves.toEqual(all(controls, NO_RESPONSE.hapStatus));
        expect(homebridge.device.update).not.toHaveBeenCalled();
    });
});

// HAP logs a warning with a stack trace for a value that is undefined, every time.
describe.each(DEVICES)('%s %j', (type, options, state) => {
    const others = { 250: 1 };

    test.each([
        ['has reported everything', [[state]]],
        ['is out of reach', [[{}, false]]],
        ['does not answer with its state', [[{}]]],
        ['reports other data points than expected', [[others]]],
        ['reports its data points one by one', [[{}], ...Object.keys(state).map(dp => [{ [dp]: state[dp] }])]],
        ['reports its data points one by one, the last one first', [[others], ...Object.keys(state).reverse().map(dp => [{ [dp]: state[dp] }])]],
    ])('gives HomeKit no missing value when the device %s', async (_, reports) => {
        for (const homebridge of [startDevice({ type, ...options }), restart({ type, ...options }, state)]) {
            const check = when => {
                const missing = characteristicsOf(homebridge).filter(([, { warnings }]) => warnings.length);
                expect([when, missing.map(([name, { warnings }]) => [name, warnings])]).toEqual([when, []]);
            };
            for (const [changes, connected] of reports) {
                homebridge.report(changes, connected);
                check(`updating ${JSON.stringify(changes)}`);
                await outcomes(characteristicsOf(homebridge, isReadable), read);
                check(`reading after ${JSON.stringify(changes)}`);
            }
        }
    });
});

describe('a value the device has not reported', () => {
    test('does not switch an outlet off in HomeKit that is out of reach after a restart', async () => {
        const homebridge = restart({ type: 'Outlet' }, { 1: true });
        const on = homebridge.get(Service.Outlet, 'On');
        homebridge.report({}, false);
        expect([on.value, on.changes]).toEqual([true, []]);
        await expect(on.read()).rejects.toEqual(NO_RESPONSE);

        homebridge.report({ 1: true });
        await expect(on.read()).resolves.toBe(true);
        homebridge.report({ 1: false });
        expect(on.changes).toEqual([[true, false]]);
    });

    test('leaves a device usable that does not answer when it is asked for its state', async () => {
        const homebridge = startDevice({ type: 'Outlet' });
        const on = homebridge.get(Service.Outlet, 'On');
        homebridge.report({});
        await expect(on.read()).resolves.toBe(false);
        await on.write(true);
        expect(homebridge.device.update).toHaveBeenCalledWith({ 1: true });
        expect(homebridge.log.warn).not.toHaveBeenCalled();
    });

    // A device may take a moment to report everything, or do it one by one.
    test('is logged once if it is still missing after a minute, with the data points there are', async () => {
        const homebridge = startDevice({ type: 'Outlet' });
        const on = homebridge.get(Service.Outlet, 'On');
        homebridge.report({ 20: false, 22: 1000, 'user@example.org': 'x' });
        await expect(on.read()).resolves.toBe(false);
        await jest.advanceTimersByTimeAsync(59000);
        await on.read();
        expect(homebridge.log.warn).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(1000);
        for (let i = 0; i < 3; i++) await expect(on.read()).resolves.toBe(false);
        expect(homebridge.log.warn.mock.calls).toEqual([[expect.stringMatching(/^Device: .*"On".* 20, 22\.$/)]]);
    });

    test('is not logged if it came in later', async () => {
        const homebridge = startDevice({ type: 'Switch', switchCount: 2 });
        const second = homebridge.accessories[0].getServiceById(Service.Switch, 'switch 2').getCharacteristic(Characteristic.On);
        homebridge.report({ 1: true });
        await second.read();
        homebridge.report({ 2: true });
        await jest.advanceTimersByTimeAsync(120000);
        await expect(second.read()).resolves.toBe(true);
        expect(homebridge.log.warn).not.toHaveBeenCalled();
    });

    // HAP kept the last speed for one that is unknown, but only after a warning.
    test.each([
        ['a purifier in auto mode keeps its last speed', { type: 'AirPurifier', manufacturer: 'Proscenic', noRotationSpeed: true, fanSpeedSteps: 3 }, 'AirPurifier', [{ 1: true, 4: 'high' }, { 4: 'auto' }], [68, 68]],
        ['a purifier without fanSpeedSteps shows 0 then', { type: 'AirPurifier', manufacturer: 'Proscenic', noRotationSpeed: true }, 'AirPurifier', [{ 1: true, 4: 'high' }, { 4: 'auto' }], [68, 0]],
        ['an oil diffuser shows a new speed', { type: 'OilDiffuser' }, 'HumidifierDehumidifier', [{ 1: true, 2: '1' }, { 2: '2' }], [2, 1]],
        ['an oil diffuser with named speeds as well', { type: 'OilDiffuser', manufacturer: 'BelleLife', maxSpeed: 3 }, 'HumidifierDehumidifier', [{ 1: true, 2: 'small' }, { 2: 'large' }], [2, 3]],
        ['an oil diffuser keeps its last speed if the new one is unknown', { type: 'OilDiffuser' }, 'HumidifierDehumidifier', [{ 1: true, 2: '1' }, { 2: '7' }], [2, 2]],
    ])('%s', async (_, config, service, reports, speeds) => {
        const homebridge = startDevice(config);
        const speed = homebridge.get(Service[service], 'RotationSpeed');
        const shown = [];
        for (const changes of reports) {
            homebridge.report(changes);
            if (config.type === 'OilDiffuser') expect(speed.value).toBe(speeds[shown.length]);
            shown.push(await speed.read());
        }
        expect(shown.map(Number)).toEqual(speeds);
        expect(speed.warnings).toEqual([]);
    });

    test('an oil diffuser that is off is turned on by the speed it had last', async () => {
        const homebridge = startDevice({ type: 'OilDiffuser' });
        [{ 1: true, 2: '2' }, { 2: '1' }, { 1: false }].forEach(changes => homebridge.report(changes));
        await homebridge.get(Service.HumidifierDehumidifier, 'RotationSpeed').write(2);
        expect(homebridge.device.update.mock.calls).toEqual([[{ 1: true }]]);
    });

    test('a heater that is as warm as it should be shows no missing state', async () => {
        const homebridge = startDevice({ type: 'SimpleHeater' });
        homebridge.report({ 1: true, 2: 21, 3: 21 });
        const state = homebridge.get(Service.HeaterCooler, 'CurrentHeaterCoolerState');
        await expect(state.read()).resolves.toBe(0);
        homebridge.report({ 3: 20 });
        await expect(state.read()).resolves.toBe(2);
        expect(state.warnings).toEqual([]);
    });

    test('a garage door keeps its state when it reports one that is unknown', async () => {
        const homebridge = startDevice({ type: 'GarageDoor', manufacturer: 'Kogan' });
        const current = homebridge.get(Service.GarageDoorOpener, 'CurrentDoorState');
        homebridge.report({ 102: 'closed' });
        homebridge.report({ 102: 'confused' });
        await expect(current.read()).resolves.toBe(1);
        expect([current.changes, current.warnings]).toEqual([[[0, 1]], []]);
    });
});

describe('until the first report', () => {
    test('names and other things that say what an accessory is can be read, but not changed', async () => {
        const zones = { type: 'IrrigationSystem', valves: [{ dp: 1, name: 'Lawn' }, { dp: 2, name: 'Beds' }] };
        const homebridge = restart(zones, { 1: false, 2: false });
        const valve = homebridge.accessories[0].getServiceById(Service.Valve, 'valve-2');
        const value = name => valve.getCharacteristic(Characteristic[name]).read();
        const expected = { Name: 'Beds', ConfiguredName: 'Beds', ServiceLabelIndex: 2, ValveType: 1, IsConfigured: 1 };

        const rename = () => valve.getCharacteristic(Characteristic.ConfiguredName).write('Roses');
        await expect(rename()).rejects.toEqual(NO_RESPONSE);
        for (const [name, shown] of Object.entries(expected)) await expect(value(name)).resolves.toBe(shown);

        homebridge.report({ 1: false, 2: false });
        await rename();
        await expect(value('ConfiguredName')).resolves.toBe('Roses');
    });

    test.each([
        ['has no type', { type: undefined }],
        ['has an unknown type', { type: 'Toaster' }],
        ['lacks its list of outlets', { type: 'CustomMultiOutlet', outlets: undefined }],
    ])('a device that %s now keeps its accessory on No Response', async (_, change) => {
        const config = { type: 'CustomMultiOutlet', ...GANGS };
        const before = startDevice(config);
        before.report({ 1: true, 2: true });
        const { platform, accessories, api } = start({ ...config, ...change }, before.accessories.map(accessory => accessory.restore()));
        platform.discoverDevices();
        await jest.advanceTimersByTimeAsync(5000);

        const on = accessories[0].getService(Service.Outlet).getCharacteristic(Characteristic.On);
        await expect(on.write(false)).rejects.toEqual(NO_RESPONSE);
        await expect(on.read()).rejects.toEqual(NO_RESPONSE);
        expect(on.value).toBe(true);
        expect(api.unregisterPlatformAccessories).not.toHaveBeenCalled();
    });

    test('a camera is left to HAP, which has its own handlers', () => {
        const homebridge = restart({ type: 'Doorbell' }, {});
        [['CameraRTPStreamManagement', 'SetupEndpoints'], ['Microphone', 'Mute'], ['Speaker', 'Mute']].forEach(([service, name]) => {
            const { getHandler, setHandler, updates } = homebridge.get(Service[service], name);
            expect([getHandler, setHandler, updates]).toEqual([undefined, undefined, 0]);
        });
    });

    test('is logged at debug only', () => {
        const { log } = restart({ type: 'Outlet' }, { 1: true });
        expect(log.debug).toHaveBeenCalledWith(expect.stringContaining('No Response'), 'Device');
        [log, log.info, log.warn, log.error].forEach(method => expect(method).not.toHaveBeenCalled());
    });
});

describe('an accessory that can not be set up', () => {
    // Fails after it has set the handlers of its switch.
    const FAILING = { type: 'Outlet' };
    const fail = () => jest.spyOn(require('../lib/OutletAccessory').prototype, '_registerCharacteristics').mockImplementation(function() {
        const { Service, Characteristic } = this.hap;
        this.accessory.getService(Service.Outlet).getCharacteristic(Characteristic.On)
            .onGet(() => true).onSet(() => {});
        this.accessory.addService(Service.TemperatureSensor, 'Extra');
        throw new Error('half way');
    });

    test.each([['new', () => startDevice(FAILING)], ['restored', () => restart(FAILING, { 1: true })]])('answers No Response from then on (%s)', async (_, begin) => {
        const homebridge = begin();
        fail();
        homebridge.report({ 1: false });
        expect(homebridge.log.error).toHaveBeenCalledTimes(1);

        const check = async () => {
            const reads = characteristicsOf(homebridge, isState);
            expect(reads).toHaveLength(2);
            await expect(outcomes(reads, read)).resolves.toEqual(all(reads, NO_RESPONSE.hapStatus));
            const [[, on]] = characteristicsOf(homebridge, isWritable);
            await expect(on.write(!on.value)).rejects.toEqual(NO_RESPONSE);
        };
        await check();
        homebridge.report({ 1: true });
        homebridge.device.emit('readable');
        await check();
    });
});

describe('after the first report', () => {
    test('a heater that was turned off too early can be turned off', async () => {
        const on = { 1: true, 2: 21, 3: 20 };
        const homebridge = restart({ type: 'SimpleHeater' }, on);
        const active = homebridge.get(Service.HeaterCooler, 'Active');
        await expect(active.write(0)).rejects.toEqual(NO_RESPONSE);

        homebridge.report(on);
        await expect(active.read()).resolves.toBe(1);
        await active.write(0);
        expect(homebridge.device.update.mock.calls).toEqual([[{ 1: false }]]);
    });

    test.each([
        ['its next change', device => device.emit('change', {}, device.state)],
        ['its state being confirmed', device => device.emit('readable')],
        ['the LAN is back', device => device.emit('reachable')], // which isn't a change if its state is the same
    ])('the obstruction sensor of a garage door, which nothing sets, is on No Response only until %s', async (_, confirm) => {
        const homebridge = restart({ type: 'GarageDoor' }, { 1: true, 2: true });
        const obstruction = homebridge.get(Service.GarageDoorOpener, 'ObstructionDetected');
        await expect(obstruction.read()).rejects.toEqual(NO_RESPONSE);

        homebridge.report({ 1: true, 2: true }, false);
        await expect(obstruction.read()).rejects.toEqual(NO_RESPONSE);
        homebridge.device.connected = true;
        confirm(homebridge.device);
        await expect(obstruction.read()).resolves.toBe(false);
        ['change', 'readable', 'reachable'].forEach(event => expect(homebridge.device.listenerCount(event)).toBe(event === 'change' ? 1 : 0));
    });

    // As before: only the main control of a service shows whether anything is behind it.
    test.each([
        ['brightness', { type: 'FanLight' }, { useBrightness: false }, FAN_LIGHT, 'Lightbulb', 'Brightness', 49],
        ['run timer', { type: 'WaterValve' }, { noTimer: true }, { 1: false }, 'Valve', 'SetDuration', 600],
    ])('a %s that was removed from the config does not show No Response', async (_, config, removed, state, service, name, value) => {
        const before = startDevice(config);
        before.report(state);
        await before.get(Service[service], name).read();
        const homebridge = startDevice({ ...config, ...removed }, before.accessories.map(accessory => accessory.restore()));
        await expect(homebridge.get(Service[service], name).read()).rejects.toEqual(NO_RESPONSE);
        homebridge.report(state);
        await expect(homebridge.get(Service[service], name).read()).resolves.toBe(value);
    });

    test('a service whose main control nothing handles still shows No Response', async () => {
        const homebridge = restart({ type: 'FanLight', useLight: false }, FAN_LIGHT);
        homebridge.report(FAN_LIGHT);
        await expect(homebridge.get(Service.Lightbulb, 'On').read()).rejects.toEqual(NO_RESPONSE);
        await expect(homebridge.get(Service.Fan, 'On').read()).resolves.toBe(true);
    });

    test('the duration HomeKit showed last does not become the setting of a valve', async () => {
        const homebridge = restart({ type: 'WaterValve', defaultDuration: 300 }, { 1: false });
        homebridge.get(Service.Valve, 'SetDuration').value = 1200;
        homebridge.report({ 1: false });
        await expect(homebridge.get(Service.Valve, 'SetDuration').read()).resolves.toBe(300);
    });

    test('HomeKit is only told about what has changed', () => {
        const homebridge = restart({ type: 'Outlet' }, { 1: true });
        homebridge.report({ 1: true });
        expect(homebridge.get(Service.Outlet, 'On').changes).toEqual([]);

        const changed = restart({ type: 'Outlet' }, { 1: true });
        changed.report({ 1: false });
        expect(changed.get(Service.Outlet, 'On').changes).toEqual([[true, false]]);
    });
});

describe('a command that does not reach the device', () => {
    const report = type => DEVICES.find(([name]) => name === type)[2];

    // These wait for more changes before they send them, except for the blinds.
    describe.each([
        ['MultiOutlet', { outletCount: 2 }, 'Outlet', 'On', false],
        ['CustomMultiOutlet', GANGS, 'Outlet', 'On', false],
        ['Switch', { switchCount: 2 }, 'Switch', 'On', false],
        ['RGBTWLight', {}, 'Lightbulb', 'Hue', 120],
        ['RGBTWOutlet', {}, 'Lightbulb', 'Hue', 120],
        ['OilDiffuser', {}, 'Lightbulb', 'Hue', 120],
        ['PercentBlinds', {}, 'WindowCovering', 'TargetPosition', 20],
    ])('of a %s', (type, options, service, name, value) => {
        const begin = () => {
            const homebridge = startDevice({ type, ...options });
            homebridge.report(report(type));
            return { ...homebridge, characteristic: homebridge.get(Service[service], name) };
        };

        // A device with the cloud as a fallback answers later than one on the LAN.
        test.each([['at once', false], ['later', Promise.resolve(false)]])('fails when it is refused %s', async (_, answer) => {
            const { device, characteristic } = begin();
            const { value: before } = characteristic;
            device.update.mockReturnValue(answer);
            await expect(outcome(characteristic.write(value))).resolves.toBe(NO_RESPONSE.hapStatus);
            expect(device.update).toHaveBeenCalled();
            expect(characteristic.value).toBe(before);

            device.update.mockReturnValue(answer === false ? true : Promise.resolve(true));
            await expect(outcome(characteristic.write(value))).resolves.toBe('ok');
            expect(characteristic.value).toBe(value);
        });
    });

    test.each([
        ['MultiOutlet', { outletCount: 2 }],
        ['CustomMultiOutlet', GANGS],
        ['Switch', { switchCount: 2 }],
        ['Switch', { switchCount: 2, separateAccessories: true }],
    ])('of one gang does not make the others fail (%s %j)', async (type, options) => {
        const homebridge = startDevice({ type, ...options });
        homebridge.report({ 1: false, 2: false });
        homebridge.device.update.mockImplementation(dps => !(2 in dps));
        const gangs = characteristicsOf(homebridge, isWritable);
        await expect(outcomes(gangs, gang => gang.write(true)).then(Object.values)).resolves.toEqual(['ok', NO_RESPONSE.hapStatus]);
        expect(gangs.map(([, { value }]) => value)).toEqual([true, false]);
    });
});
