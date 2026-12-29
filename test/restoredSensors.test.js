'use strict';

// What HomeKit gets from a sensor between a restart and the first report of its
// device. The platform and the accessories are real, the devices are not.

const EventEmitter = require('events');
const SeparateGangsAccessory = require('../lib/SeparateGangsAccessory');
const SwitchAccessory = require('../lib/SwitchAccessory');
const { HAP, makeMockPlatform } = require('./support/mocks');

const INFO = { Manufacturer: { UUID: '20' }, Model: { UUID: '21' }, SerialNumber: { UUID: '30' }, FirmwareRevision: { UUID: '52' } };
// A class, because EnergyCharacteristics extends it.
const Characteristic = Object.assign(class {}, HAP.Characteristic, INFO, { ProgrammableSwitchEvent: { UUID: '73', SINGLE_PRESS: 0 } });
const hap = { ...HAP, Characteristic, uuid: { generate: s => 'uuid:' + s } };
const { Service, Categories, Perms } = hap;

// What HAP-NodeJS puts on these services, besides the name. Everything here is read
// only, except for what `CONTROLLABLE` lists.
const READINGS = new Map([
    [Service.AirQualitySensor, ['AirQuality', 'PM2_5Density']],
    [Service.Battery, ['StatusLowBattery', 'BatteryLevel', 'ChargingState']],
    [Service.ContactSensor, ['ContactSensorState']],
    [Service.HumiditySensor, ['CurrentRelativeHumidity']],
    [Service.LeakSensor, ['LeakDetected']],
    [Service.LightSensor, ['CurrentAmbientLightLevel']],
    [Service.OccupancySensor, ['OccupancyDetected']],
    [Service.SmokeSensor, ['SmokeDetected']],
    [Service.TemperatureSensor, ['CurrentTemperature']],
    [Service.Doorbell, ['ProgrammableSwitchEvent']],
]);
const CONTROLLABLE = ['Active', 'On', 'LockTargetState'].map(name => Characteristic[name]);

// Fails reads, answers them and reports changes the way HAP-NodeJS does.
class FakeCharacteristic {
    constructor(type, isReading) {
        const perms = [Perms.PAIRED_READ, ...(type === Characteristic.Name ? [] : [Perms.NOTIFY])];
        if (!isReading && CONTROLLABLE.includes(type)) perms.push(Perms.PAIRED_WRITE);
        Object.assign(this, { UUID: type.UUID, props: { perms }, value: 0, changes: [], updates: 0 });
    }
    updateValue(value) {
        this.updates++;
        this.error = value instanceof Error ? value : null;
        if (this.error) return this;
        if (value !== this.value) this.changes.push([this.value, value]);
        this.value = value;
        return this;
    }
    setValue(value) { return this.updateValue(value); }
    setProps(props) { Object.assign(this.props, props); return this; }
    onGet(handler) { this.handler = handler; return this; }
    onSet() { return this; }
    on() { return this; }
    async read() {
        if (this.handler) return this.handler();
        if (this.error) throw this.error;
        return this.value;
    }
}

class FakeService {
    constructor(type, displayName, subtype) {
        Object.assign(this, { UUID: type.UUID, type, displayName, subtype, characteristics: [] });
        this.getCharacteristic(Characteristic.Name).value = displayName;
        (READINGS.get(type) || []).forEach(name => this.getCharacteristic(Characteristic[name]));
    }
    getCharacteristic(type) {
        let characteristic = this.characteristics.find(c => c.type === type);
        if (!characteristic) {
            characteristic = Object.assign(new FakeCharacteristic(type, READINGS.has(this.type)), { type });
            this.characteristics.push(characteristic);
        }
        return characteristic;
    }
    setCharacteristic(type, value) { this.getCharacteristic(type).value = value; return this; }
    setPrimaryService() {}
}

class PlatformAccessory extends EventEmitter {
    constructor(displayName, UUID, category) {
        super();
        Object.assign(this, { displayName, UUID, category, context: {} });
        this.services = [new FakeService(Service.AccessoryInformation, displayName)];
    }
    getService(type) { return this.services.find(service => service.UUID === type.UUID); }
    getServiceById(type, subtype) { return this.services.find(service => service.UUID === type.UUID && service.subtype === subtype); }
    addService(type, name, subtype) {
        this.services.push(new FakeService(type, name, subtype));
        return this.services.at(-1);
    }
    removeService(service) { this.services.splice(this.services.indexOf(service), 1); }
}

let TuyaLan;
require('../index')({
    platformAccessory: PlatformAccessory,
    hap,
    registerPlatform: (plugin, name, cls) => { TuyaLan = cls; },
});

const ID = 'bf1234567890abcdef12';

// Restart Homebridge with an accessory in the cache that has `services`, each with
// its old readings, or without one. The device hasn't connected yet.
function restart(config, services, UUID = 'uuid:homebridge-tuya:' + ID) {
    config = { id: ID, name: 'Sensor', ...config };
    const { log } = makeMockPlatform();
    const api = { hap, on: jest.fn(), registerPlatformAccessories: jest.fn(), unregisterPlatformAccessories: jest.fn() };
    const platform = new TuyaLan(log, { devices: [config] }, api);

    let accessory;
    if (services) {
        accessory = new PlatformAccessory('Sensor', UUID, require('../index').CLASS_DEF[config.type.toLowerCase()].getCategory(Categories));
        services.forEach(([type, readings]) => {
            const service = accessory.addService(type, 'Sensor');
            Object.entries(readings).forEach(([name, value]) => { service.getCharacteristic(Characteristic[name]).value = value; });
        });
        platform.configureAccessory(accessory);
    }

    const device = Object.assign(new EventEmitter(), {
        context: { ...config, UUID: 'uuid:homebridge-tuya:' + ID },
        state: {},
        connected: false,
        update: jest.fn(() => true),
        _connect: jest.fn(),
    });
    platform.addAccessory(device);
    if (!accessory) [[, , [accessory]]] = api.registerPlatformAccessories.mock.calls;

    const report = (changes, connected = true) => {
        Object.assign(device, { connected, state: { ...device.state, ...changes } });
        device.emit('change', changes, device.state);
    };
    const reading = (type, name) => accessory.getService(type).getCharacteristic(Characteristic[name]);
    return { platform, accessory, device, report, reading, log };
}

const NO_RESPONSE = { rejects: true };
async function readAll(accessory) {
    const readings = {};
    for (const service of accessory.services.filter(({ type }) => READINGS.has(type)))
        for (const characteristic of service.characteristics.filter(({ type }) => type !== Characteristic.Name)) {
            const name = Object.keys(Characteristic).find(key => Characteristic[key] === characteristic.type);
            readings[name] = await characteristic.read().catch(() => NO_RESPONSE);
        }
    return readings;
}

// Every accessory with sensor readings: its config, a state, and what HomeKit shows for it.
const SENSORS = [
    ['SmokeSensor', {}, { smoke_sensor_status: 'normal', battery_percentage: 80 },
        [[Service.SmokeSensor, { SmokeDetected: 0 }], [Service.Battery, { StatusLowBattery: 0, BatteryLevel: 80, ChargingState: 2 }]]],
    ['LeakSensor', {}, { watersensor_state: 'normal' }, [[Service.LeakSensor, { LeakDetected: 0 }]]],
    ['ContactSensor', {}, { doorcontact_state: true }, [[Service.ContactSensor, { ContactSensorState: 1 }]]],
    ['OccupancySensor', {}, { 1: 'presence', 104: 20 },
        [[Service.OccupancySensor, { OccupancyDetected: 1 }], [Service.LightSensor, { CurrentAmbientLightLevel: 20 }]]],
    ['IRBlaster', {}, { 101: 215, 102: 40 },
        [[Service.TemperatureSensor, { CurrentTemperature: 21.5 }], [Service.HumiditySensor, { CurrentRelativeHumidity: 40 }]]],
    ['Dehumidifier', { noSpeed: true, noChildLock: true }, { 1: true, 4: 50, 103: 21, 104: 45 },
        [[Service.TemperatureSensor, { CurrentTemperature: 21 }], [Service.HumiditySensor, { CurrentRelativeHumidity: 45 }], [Service.HumidifierDehumidifier, {}]]],
    ['AirPurifier', { showAirQuality: true }, { 1: true, 2: 12, 21: 'great' },
        [[Service.AirPurifier, {}], [Service.AirQualitySensor, { AirQuality: 1, PM2_5Density: 12 }]]],
    ['Fan', { dpCurrentTemperature: '7' }, { 1: true, 7: 22 }, [[Service.Fan, {}], [Service.TemperatureSensor, { CurrentTemperature: 22 }]]],
];

describe.each(SENSORS)('%s after a restart', (type, config, state, services) => {
    const cached = Object.assign({}, ...services.map(([, readings]) => readings));
    const nothing = Object.fromEntries(Object.keys(cached).map(name => [name, NO_RESPONSE]));

    test('shows No Response instead of the cached readings until the device connects', async () => {
        const { accessory } = restart({ type, ...config }, services);
        await expect(readAll(accessory)).resolves.toEqual(nothing);
    });

    test('shows its readings with the first report, even if they are unchanged', async () => {
        const { accessory, report } = restart({ type, ...config }, services);
        report(state);
        await expect(readAll(accessory)).resolves.toEqual(cached);
        accessory.services.filter(({ type }) => READINGS.has(type)).flatMap(({ characteristics }) => characteristics)
            .filter(({ type }) => type !== Characteristic.Name).forEach(({ changes }) => expect(changes).toEqual([]));
    });

    test('shows No Response as a new accessory too', async () => {
        const { accessory, report } = restart({ type, ...config });
        const readings = await readAll(accessory);
        expect(Object.keys(readings).length).toBeGreaterThan(0);
        expect(Object.values(readings).every(value => value === NO_RESPONSE)).toBe(true);
        report(state);
        await expect(readAll(accessory)).resolves.toEqual(cached);
    });
});

describe('a restored sensor', () => {
    const smoke = [[Service.SmokeSensor, { SmokeDetected: 0 }], [Service.Battery, { StatusLowBattery: 0, BatteryLevel: 80, ChargingState: 2 }]];

    test('keeps its name', async () => {
        const { reading } = restart({ type: 'SmokeSensor' }, smoke);
        await expect(reading(Service.SmokeSensor, 'Name').read()).resolves.toBe('Sensor');
    });

    test('without a cached reading does not fall back to the default of HAP either', async () => {
        const { accessory } = restart({ type: 'SmokeSensor' }, [[Service.SmokeSensor, { SmokeDetected: null }]]);
        await expect(readAll(accessory)).resolves.toEqual({ SmokeDetected: NO_RESPONSE });
    });

    test('an alarm in the first report reaches HomeKit as a change', () => {
        const { report, reading } = restart({ type: 'SmokeSensor' }, smoke);
        report({ smoke_sensor_status: 'alarm', battery_percentage: 80 });
        expect(reading(Service.SmokeSensor, 'SmokeDetected').changes).toEqual([[0, 1]]);
    });

    test('a battery level the device no longer reports does not leave the sensor on No Response', async () => {
        const { accessory, report } = restart({ type: 'SmokeSensor' }, smoke);
        report({ smoke_sensor_status: 'normal' });
        await expect(readAll(accessory)).resolves.toEqual({ SmokeDetected: 0, StatusLowBattery: 0, BatteryLevel: 80, ChargingState: 2 });
    });

    test('a reading that is missing from the first report stays on No Response', async () => {
        const { accessory, report } = restart({ type: 'SmokeSensor' }, smoke);
        report({ battery_percentage: 70 });
        await expect(readAll(accessory)).resolves.toMatchObject({ SmokeDetected: NO_RESPONSE, BatteryLevel: 70 });
        report({ smoke_sensor_status: 'alarm' });
        await expect(readAll(accessory)).resolves.toMatchObject({ SmokeDetected: 1 });
    });

    test('a service whose option was removed from the config does not stay on No Response', async () => {
        const { accessory, report } = restart({ type: 'Fan' }, [[Service.Fan, {}], [Service.TemperatureSensor, { CurrentTemperature: 22 }]]);
        await expect(readAll(accessory)).resolves.toEqual({ CurrentTemperature: NO_RESPONSE });
        report({ 1: true });
        await expect(readAll(accessory)).resolves.toEqual({ CurrentTemperature: 22 });
    });

    test.each([
        ['its next change', device => device.emit('change', {}, device.state)],
        ['its state being confirmed', device => device.emit('readable')]
    ])('stays on No Response while its device is not connected, until %s', async (_, connect) => {
        const { accessory, device, report } = restart({ type: 'SmokeSensor' }, smoke);
        report({ smoke_sensor_status: 'normal' }, false);
        const nothing = { SmokeDetected: NO_RESPONSE, StatusLowBattery: NO_RESPONSE, BatteryLevel: NO_RESPONSE, ChargingState: NO_RESPONSE };
        await expect(readAll(accessory)).resolves.toEqual(nothing);

        device.connected = true;
        connect(device);
        await expect(readAll(accessory)).resolves.toEqual({ SmokeDetected: 0, StatusLowBattery: 0, BatteryLevel: 80, ChargingState: 2 });
    });

    // The first change can be held back while the LAN gets a head start.
    test('stays on No Response while it is not set up, even if its device is readable already', async () => {
        const { accessory, device, report } = restart({ type: 'SmokeSensor' }, smoke);
        device.connected = true;
        device.emit('readable');
        await expect(readAll(accessory)).resolves.toMatchObject({ SmokeDetected: NO_RESPONSE, BatteryLevel: NO_RESPONSE });
        report({ smoke_sensor_status: 'normal' });
        await expect(readAll(accessory)).resolves.toMatchObject({ SmokeDetected: 0, BatteryLevel: 80 });
    });

    test('a leftover sensor service on a gang with its own accessory does not stay on No Response', async () => {
        const { UUID } = SeparateGangsAccessory.listGangs(SwitchAccessory, { name: 'Wall', switchCount: 1 }, 'uuid:homebridge-tuya:' + ID, hap.uuid)[0];
        const { accessory, report } = restart({ type: 'Switch', switchCount: 1, separateAccessories: true },
            [[Service.Switch, {}], [Service.TemperatureSensor, { CurrentTemperature: 22 }]], UUID);
        await expect(readAll(accessory)).resolves.toEqual({ CurrentTemperature: NO_RESPONSE });
        report({ 1: true });
        await expect(readAll(accessory)).resolves.toEqual({ CurrentTemperature: 22 });
    });

    test('the marks are cleared only once', () => {
        const { device, report, reading } = restart({ type: 'SmokeSensor' }, smoke);
        report({ smoke_sensor_status: 'normal' });
        const { updates } = reading(Service.Battery, 'BatteryLevel');
        report({ smoke_sensor_status: 'alarm' });
        device.emit('readable');
        expect(reading(Service.Battery, 'BatteryLevel').updates).toBe(updates);
    });

    test('stays on No Response when its device could not be set up', async () => {
        const { accessory, device, report, log } = restart({ type: 'SmokeSensor' }, [[Service.Battery, { StatusLowBattery: 0, BatteryLevel: 80, ChargingState: 2 }]]);
        report({ smoke_sensor_status: 'normal' }); // the accessory has no smoke sensor service
        expect(log.error).toHaveBeenCalledWith(expect.stringContaining('could not be set up'), 'Sensor', ID, expect.any(String));
        device.emit('readable');
        await expect(readAll(accessory)).resolves.toMatchObject({ BatteryLevel: NO_RESPONSE });
    });

    test('the button event of a doorbell is left alone, because updating it would ring', () => {
        const { reading, report } = restart({ type: 'Doorbell' }, [[Service.Doorbell, { ProgrammableSwitchEvent: 0 }]]);
        expect(reading(Service.Doorbell, 'ProgrammableSwitchEvent').updates).toBe(0);
        jest.spyOn(require('../lib/DoorbellAccessory').prototype, 'configureCamera').mockImplementation(() => {});
        report({});
        expect(reading(Service.Doorbell, 'ProgrammableSwitchEvent').updates).toBe(0);
    });

    test('a simulated device behaves the same', async () => {
        jest.useFakeTimers();
        try {
            const UUID = 'uuid:homebridge-tuya:fake:' + ID;
            const { log } = makeMockPlatform();
            const platform = new TuyaLan(log, { devices: [{ id: ID, name: 'Fan', type: 'Fan', fake: true }] }, { hap, on: jest.fn() });
            const accessory = new PlatformAccessory('Fan', UUID, Categories.FAN);
            accessory.addService(Service.Fan, 'Fan');
            accessory.addService(Service.TemperatureSensor, 'Fan').getCharacteristic(Characteristic.CurrentTemperature).value = 22;
            platform.configureAccessory(accessory);
            platform.discoverDevices();
            await expect(readAll(accessory)).resolves.toEqual({ CurrentTemperature: NO_RESPONSE });
            jest.advanceTimersByTime(1000);
            await expect(readAll(accessory)).resolves.toEqual({ CurrentTemperature: 22 });
        } finally {
            jest.useRealTimers();
        }
    });
});
