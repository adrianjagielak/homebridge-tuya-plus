'use strict';

const EventEmitter = require('events');
const TuyaDevice = require('../lib/TuyaDevice');
const { HAP, makeMockPlatform } = require('./support/mocks');

const INFO = {
    Manufacturer: { UUID: '20' },
    Model: { UUID: '21' },
    SerialNumber: { UUID: '30' },
    FirmwareRevision: { UUID: '52' },
};
// A class, because EnergyCharacteristics extends it.
const Characteristic = Object.assign(class {}, HAP.Characteristic, INFO);
const hap = { ...HAP, Characteristic, uuid: { generate: s => 'uuid:' + s } };
const { Service, Categories, Perms } = hap;

function makeCharacteristic(type) {
    return {
        UUID: type.UUID,
        value: null,
        props: { perms: type === Characteristic.On ? [Perms.NOTIFY, Perms.PAIRED_READ, Perms.PAIRED_WRITE] : [] },
        updateValue(value) { this.value = value; return this; },
        setValue(value) { this.value = value; return this; },
        onGet(handler) { this.get = handler; return this; },
        onSet(handler) { this.set = handler; return this; },
    };
}

class MockService {
    constructor(type, displayName, subtype) {
        Object.assign(this, { UUID: type.UUID, displayName, subtype, characteristics: [] });
        if (type === Service.AccessoryInformation) return;
        this.getCharacteristic(Characteristic.On);
        this.getCharacteristic(Characteristic.Name).value = displayName;
    }
    getCharacteristic(type) {
        let characteristic = this.characteristics.find(({ UUID }) => UUID === type.UUID);
        if (!characteristic) this.characteristics.push(characteristic = makeCharacteristic(type));
        return characteristic;
    }
    setCharacteristic(type, value) {
        this.getCharacteristic(type).value = value;
        return this;
    }
}

class PlatformAccessory extends EventEmitter {
    constructor(displayName, UUID, category) {
        super();
        Object.assign(this, { displayName, UUID, category, context: {} });
        this.services = [new MockService(Service.AccessoryInformation)];
    }
    getService(type) { return this.services.find(({ UUID }) => UUID === type.UUID); }
    getServiceById(type, id) { return this.services.find(({ UUID, subtype }) => UUID === type.UUID && subtype === id); }
    addService(type, name, subtype) {
        this.services.push(new MockService(type, name, subtype));
        return this.services.at(-1);
    }
    removeService(service) { this.services.splice(this.services.indexOf(service), 1); }
    info(name) { return this.getService(Service.AccessoryInformation).getCharacteristic(INFO[name]).value; }
}

let TuyaLan;
require('../index')({
    platformAccessory: PlatformAccessory,
    hap,
    registerPlatform: (plugin, name, cls) => { TuyaLan = cls; },
});

const ID = 'bf1234567890abcdef12';
const DEVICE_UUID = 'uuid:homebridge-tuya:' + ID;
const OUTLETS = [{ name: 'Laundry', dp: 1 }, { name: 'Yard', dp: '3' }];

const makeConfig = (config = {}) => ({ id: ID, name: 'Wall', type: 'Switch', switchCount: 2, ...config });

// Start Homebridge with the accessories an earlier start left in the cache.
// Devices are connected, and report `state` as their first state.
function start(configs, cached = [], state = { 1: true, 2: false, 3: true }) {
    const { log } = makeMockPlatform();
    const accessories = [...cached];
    const api = {
        hap,
        on: jest.fn(),
        registerPlatformAccessories: jest.fn((plugin, name, added) => {
            added.forEach(accessory => {
                expect(accessories.map(({ UUID }) => UUID)).not.toContain(accessory.UUID); // fatal in Homebridge
                accessories.push(accessory);
            });
        }),
        unregisterPlatformAccessories: jest.fn((plugin, name, [removed]) => accessories.splice(accessories.indexOf(removed), 1)),
    };
    const platform = new TuyaLan(log, { devices: configs }, api);
    cached.forEach(accessory => platform.configureAccessory(accessory));

    const devices = configs.map(config => Object.assign(new EventEmitter(), {
        context: { ...config, id: config.id.trim(), UUID: 'uuid:homebridge-tuya:' + config.id.trim() }, // like discoverDevices()
        state: { ...state },
        connected: true,
        update: jest.fn(() => true),
        _connect: jest.fn(),
    }));
    devices.forEach(device => {
        platform.addAccessory(device);
        device.emit('connect');
        device.emit('change', {}, device.state);
    });
    jest.advanceTimersByTime(1000); // when accessories that are no longer configured are removed
    return { platform, log, api, accessories, devices, device: devices[0] };
}

const channelsOf = accessory => accessory.services.slice(1);
// '' for the accessory of a whole device, ':light:1' for that of a gang.
const suffixOf = ({ UUID }) => UUID.slice(UUID.indexOf(ID) + ID.length);
const describeAccessory = accessory => [
    suffixOf(accessory),
    accessory.displayName,
    accessory.category,
    ...channelsOf(accessory).map(({ UUID, displayName, subtype }) => [UUID, displayName, subtype]),
];
const powerOf = accessory => channelsOf(accessory)[0].getCharacteristic(Characteristic.On);

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('without separateAccessories', () => {
    test.each([
        ['Switch', { switchCount: 2 }, Categories.SWITCH, Service.Switch, [['Wall 1', 'switch 1'], ['Wall 2', 'switch 2']]],
        ['MultiOutlet', { outletCount: '2' }, Categories.OUTLET, Service.Outlet, [['Wall 1', 'outlet 1'], ['Wall 2', 'outlet 2']]],
        ['CustomMultiOutlet', { outlets: OUTLETS }, Categories.OUTLET, Service.Outlet, [['Laundry - Wall', 'outlet 1'], ['Yard - Wall', 'outlet 3']]],
        ['CustomMultiLight', { outlets: OUTLETS }, Categories.LIGHTBULB, Service.Lightbulb, [['Laundry - Wall', 'light 1'], ['Yard - Wall', 'light 3']]],
        ['CustomMultiLight', { lights: OUTLETS }, Categories.LIGHTBULB, Service.Lightbulb, [['Laundry - Wall', 'light 1'], ['Yard - Wall', 'light 3']]],
    ])('%s stays one accessory with a service per gang (%j)', (type, options, category, { UUID }, channels) => {
        [undefined, false, 'false', 0].forEach(separateAccessories => {
            const { accessories } = start([makeConfig({ type, ...options, separateAccessories })]);
            expect(accessories.map(describeAccessory)).toEqual([
                ['', 'Wall', category, ...channels.map(([name, subtype]) => [UUID, name, subtype])],
            ]);
        });
    });
});

describe('with separateAccessories', () => {
    test.each([
        ['Switch', { switchCount: 2 }, Categories.SWITCH, Service.Switch, [[':switch:1', 'Wall 1'], [':switch:2', 'Wall 2']]],
        ['MultiOutlet', { outletCount: '2' }, Categories.OUTLET, Service.Outlet, [[':outlet:1', 'Wall 1'], [':outlet:2', 'Wall 2']]],
        ['CustomMultiOutlet', { outlets: OUTLETS }, Categories.OUTLET, Service.Outlet, [[':outlet:1', 'Laundry - Wall'], [':outlet:3', 'Yard - Wall']]],
        ['CustomMultiLight', { outlets: OUTLETS }, Categories.LIGHTBULB, Service.Lightbulb, [[':light:1', 'Laundry - Wall'], [':light:3', 'Yard - Wall']]],
        ['CustomMultiLight', { lights: OUTLETS }, Categories.LIGHTBULB, Service.Lightbulb, [[':light:1', 'Laundry - Wall'], [':light:3', 'Yard - Wall']]],
        ['MultiLight', { lightCount: 2, separateAccessories: undefined }, Categories.LIGHTBULB, Service.Lightbulb, [[':light:1', 'Wall 1'], [':light:2', 'Wall 2']]],
    ])('%s has an accessory per gang (%j)', (type, options, category, { UUID }, gangs) => {
        const { accessories } = start([makeConfig({ type, separateAccessories: true, ...options })]);
        expect(accessories.map(describeAccessory)).toEqual(
            gangs.map(([suffix, name]) => [suffix, name, category, [UUID, name, undefined]]));
    });

    test('ignores the option on a type without gangs', () => {
        const { accessories } = start([makeConfig({ type: 'SimpleLight', separateAccessories: true })]);
        expect(accessories.map(suffixOf)).toEqual(['']);
    });

    test('a data point listed twice is one gang, under its last name', () => {
        const outlets = [{ name: 'Old', dp: 1 }, { name: 'New', dp: '1' }];
        const { accessories } = start([makeConfig({ type: 'CustomMultiOutlet', outlets, separateAccessories: true })]);
        expect(accessories.map(({ displayName }) => displayName)).toEqual(['New - Wall']);
    });

    test('the gangs share one connection', () => {
        const { device, log } = start([makeConfig({ separateAccessories: true })]);
        expect(device._connect).toHaveBeenCalledTimes(1);
        expect(log.mock.calls.filter(([text]) => text === 'Connected to')).toEqual([['Connected to', 'Wall']]);
    });

    test('changes to several gangs within 500 ms go out together', async () => {
        const { device, accessories } = start([makeConfig({ separateAccessories: true })]);
        const [first, second] = accessories.map(powerOf);

        const writes = [first.set(false)];
        jest.advanceTimersByTime(400);
        writes.push(second.set(true));
        jest.advanceTimersByTime(499);
        expect(device.update).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        await Promise.all(writes);
        expect(device.update.mock.calls).toEqual([[{ 1: false }], [{ 2: true }]]);
    });

    test('each gang follows its own data point', () => {
        const { device, accessories } = start([makeConfig({ separateAccessories: true })]);
        const [first, second] = accessories.map(powerOf);
        expect([first.value, second.value]).toEqual([true, false]);
        expect([first.get(), second.get()]).toEqual([true, false]);

        device.emit('change', { 2: true }, { 1: true, 2: true });
        expect([first.value, second.value]).toEqual([true, true]);
        device.emit('change', { 1: false }, { 1: false, 2: true });
        expect([first.value, second.value]).toEqual([false, true]);
    });

    test('every gang shows No Response while the device is unreachable', () => {
        const { device, accessories } = start([makeConfig({ separateAccessories: true })]);
        device.connected = false;
        accessories.map(powerOf).forEach(power => {
            expect(() => power.get()).toThrow(HAP.HapStatusError);
            expect(() => power.set(true)).toThrow(HAP.HapStatusError);
        });
    });

    test('restored gangs show No Response until the device reports its state', () => {
        const config = makeConfig({ separateAccessories: true });
        const { accessories } = start([config]);
        const { log } = makeMockPlatform();
        const platform = new TuyaLan(log, { devices: [config] }, { hap, on: jest.fn() });
        accessories.forEach(accessory => platform.configureAccessory(accessory));
        accessories.map(powerOf).forEach(({ value }) => expect(value).toEqual(new Error('Unreachable')));
    });

    test('identify names the gang', () => {
        const { accessories, log } = start([makeConfig({ separateAccessories: true })]);
        const callback = jest.fn();
        accessories[1].emit('identify', false, callback);
        expect(log).toHaveBeenCalledWith('%s - identify', 'Wall 2');
        expect(callback).toHaveBeenCalledTimes(1);
    });

    test('every gang has the device information and its own serial number', () => {
        const info = { manufacturer: 'Acme', model: 'W2', serialNumber: 'SN-1', firmwareVersion: '1.2.3' };
        const { accessories } = start([makeConfig({ separateAccessories: true, ...info })]);
        expect(accessories.map(a => a.info('SerialNumber'))).toEqual(['SN-1-1', 'SN-1-2']);
        accessories.forEach(a => {
            expect([a.info('Manufacturer'), a.info('Model'), a.info('FirmwareRevision')]).toEqual(['Acme', 'W2', '1.2.3']);
        });

        const changed = start([makeConfig({ separateAccessories: true })], accessories);
        expect(changed.accessories.map(a => a.info('SerialNumber'))).toEqual([ID.slice(8) + '-1', ID.slice(8) + '-2']);
    });

    test('an unusable firmware version is reported once, not once per gang', () => {
        const { log } = start([makeConfig({ separateAccessories: true, firmwareVersion: 'latest' })]);
        expect(log.warn).toHaveBeenCalledTimes(1);
    });

    test('works over the cloud when the LAN is not available', async () => {
        const { platform, accessories } = start([]);
        const device = new TuyaDevice({ ...makeConfig({ separateAccessories: true }), UUID: DEVICE_UUID, log: platform.log, connect: false });
        device.cloud = Object.assign(new EventEmitter(), {
            acceptsCommands: true,
            isStale: () => false,
            connected: true,
            state: { 1: true, switch_1: true, 2: false, switch_2: false },
            codeByDpId: { 1: 'switch_1', 2: 'switch_2' },
            dpIdByCode: { switch_1: '1', switch_2: '2' },
            update: jest.fn(() => true),
            _connect: jest.fn(),
        });
        platform.addAccessory(device);
        device.cloud.emit('change');
        const [first, second] = accessories.map(powerOf);
        expect([first.get(), second.get()]).toEqual([true, false]);
        expect(device.cloud._connect).toHaveBeenCalledTimes(1);

        const writes = [first.set(false), second.set(true)];
        jest.advanceTimersByTime(500);
        await Promise.all(writes);
        expect(device.cloud.update.mock.calls).toEqual([[{ 1: false }], [{ 2: true }]]);
    });
});

describe('changing the settings', () => {
    test('a restart keeps every accessory', () => {
        const config = makeConfig({ separateAccessories: true });
        const first = start([config]);
        const cached = [...first.accessories];
        const second = start([config], cached);
        expect(second.accessories).toEqual(cached);
        expect(second.api.registerPlatformAccessories).not.toHaveBeenCalled();
        expect(second.api.unregisterPlatformAccessories).not.toHaveBeenCalled();
    });

    test.each([
        ['separate gangs', { separateAccessories: true }],
        ['MultiLight', { type: 'MultiLight', lightCount: 2 }],
        ['separate gangs that are misconfigured', { separateAccessories: true }, { type: 'CustomMultiOutlet', outlets: [] }],
    ])('spaces around the device id keep the accessories of %s', (_, options, mistake = {}) => {
        const { accessories } = start([makeConfig(options)]);
        const cached = [...accessories];
        expect(cached).toHaveLength(2);
        [' ' + ID, ID + ' '].forEach(id => {
            const restarted = start([makeConfig({ ...options, ...mistake, id })], cached);
            expect(restarted.accessories).toEqual(cached);
            expect(restarted.api.registerPlatformAccessories).not.toHaveBeenCalled();
            expect(restarted.api.unregisterPlatformAccessories).not.toHaveBeenCalled();
        });
    });

    test('turning the option on and off replaces the accessories and leaves none behind', () => {
        const off = start([makeConfig()]);
        expect(off.accessories.map(suffixOf)).toEqual(['']);
        const on = start([makeConfig({ separateAccessories: true })], off.accessories);
        expect(on.accessories.map(suffixOf)).toEqual([':switch:1', ':switch:2']);
        const offAgain = start([makeConfig({ separateAccessories: false })], on.accessories);
        expect(offAgain.accessories.map(suffixOf)).toEqual(['']);
    });

    test('adding, renaming and removing gangs leaves the others alone', () => {
        const withGangs = (...outlets) => [makeConfig({ type: 'CustomMultiLight', separateAccessories: true, outlets })];
        const [laundry, yard] = OUTLETS;
        const { accessories: [first, second] } = start(withGangs(laundry, yard));

        const added = start(withGangs(laundry, yard, { name: 'Porch', dp: 4 }), [first, second]);
        expect(added.accessories.slice(0, 2)).toEqual([first, second]);
        expect(added.accessories[2].displayName).toBe('Porch - Wall');

        const removed = start(withGangs({ name: 'Garden', dp: 3 }, { name: 'Porch', dp: 4 }), added.accessories);
        expect(removed.accessories).toEqual([second, added.accessories[2]]);
        expect(removed.api.unregisterPlatformAccessories.mock.calls.map(([, , [accessory]]) => accessory)).toEqual([first]);
        expect([second.displayName, channelsOf(second)[0].displayName]).toEqual(['Garden - Wall', 'Garden - Wall']);
    });

    test('a duplicate entry of the same device does not keep its old accessory', () => {
        const { accessories } = start([makeConfig()]);
        const { log } = makeMockPlatform();
        const devices = [makeConfig({ separateAccessories: true }), makeConfig()];
        const platform = new TuyaLan(log, { devices }, { hap, on: jest.fn(), unregisterPlatformAccessories: jest.fn() });
        platform.configureAccessory(accessories[0]);
        expect(platform.cachedAccessories.size).toBe(0);
    });

    // Removing an accessory makes HomeKit forget its room and automations.
    test.each([
        ['a gang without a data point', { outlets: [OUTLETS[0], { name: 'Yard' }] }, 'The outlet definition #2 is missing or is malformed'],
        ['a missing list', { outlets: undefined }, 'The outlets definition is missing or is malformed'],
        ['an empty list', { outlets: [] }, 'No gangs are configured'],
    ])('%s is reported, and keeps the accessories and the other devices', (_, mistake, reason) => {
        const config = makeConfig({ type: 'CustomMultiOutlet', outlets: OUTLETS, separateAccessories: true });
        const other = makeConfig({ id: 'bf999999999999999999', name: 'Other', separateAccessories: true });
        const { accessories } = start([config, other]);
        const cached = [...accessories];

        const broken = start([{ ...config, ...mistake }, other], accessories);
        expect(broken.accessories).toEqual(cached);
        expect(broken.log.error).toHaveBeenCalledTimes(1);
        expect(broken.log.error).toHaveBeenCalledWith(expect.stringContaining('could not be set up'), 'Wall', ID, expect.stringContaining(reason));
        expect(cached.map(powerOf).map(({ value }) => value)).toEqual([new Error('Unreachable'), new Error('Unreachable'), true, false]);
    });

    test('an unknown type keeps the accessories', () => {
        const { accessories } = start([makeConfig({ separateAccessories: true })]);
        const { log } = makeMockPlatform();
        const platform = new TuyaLan(log, { devices: [makeConfig({ type: 'Swich', separateAccessories: true })] }, { hap, on: jest.fn() });
        accessories.forEach(accessory => platform.configureAccessory(accessory));
        expect(platform.cachedAccessories.size).toBe(2);
    });
});

// homebridge-tuya-community caches one accessory per light, without any context,
// and names every service after the device.
describe('coming from homebridge-tuya-community', () => {
    const makeForkAccessory = (name, dp) => {
        const accessory = new PlatformAccessory(name, `uuid:${DEVICE_UUID}:light:${dp}`, Categories.LIGHTBULB);
        accessory.addService(Service.Lightbulb, 'Wall');
        return accessory;
    };

    test.each([
        ['MultiLight', { lightCount: 2 }, [['Wall 1', 1], ['Wall 2', 2]]],
        ['CustomMultiLight', { lights: OUTLETS, separateAccessories: true }, [['Laundry - Wall', 1], ['Yard - Wall', 3]]],
    ])('%s keeps its accessories and services', (type, options, gangs) => {
        const cached = gangs.map(([name, dp]) => makeForkAccessory(name, dp));
        const services = cached.map(accessory => channelsOf(accessory)[0]);

        const { accessories, api } = start([makeConfig({ type, ...options })], cached);
        expect(accessories).toEqual(cached);
        expect(accessories.map(channelsOf)).toEqual(services.map(service => [service]));
        expect(api.registerPlatformAccessories).not.toHaveBeenCalled();
        expect(api.unregisterPlatformAccessories).not.toHaveBeenCalled();
        expect(accessories.map(({ displayName }) => displayName)).toEqual(gangs.map(([name]) => name));
        expect(services.map(({ displayName }) => displayName)).toEqual(gangs.map(([name]) => name));
        expect(accessories.map(powerOf).every(({ set }) => typeof set === 'function')).toBe(true);
    });
});
