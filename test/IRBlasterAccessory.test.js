'use strict';

const IRBlasterAccessory = require('../lib/IRBlasterAccessory');
const TuyaIr = require('../lib/TuyaIr');
const { makeInstance, makeMockService, HAP } = require('./support/mocks');

// One mock service per HAP service type, each with its own characteristics.
function makeBlaster(state = {}, context = {}, {withHumidityService = false} = {}) {
    const made = makeInstance(IRBlasterAccessory, state, {name: 'Blaster', type: 'irblaster', ...context});
    const {accessory, device} = made;
    const services = new Map();
    const serviceFor = type => {
        if (!services.has(type)) {
            const service = makeMockService();
            const characteristics = new Map();
            service.getCharacteristic = jest.fn(c => {
                if (!characteristics.has(c)) {
                    const handlers = {};
                    const characteristic = {
                        value: undefined,
                        setProps: jest.fn().mockReturnThis(),
                        setValue: jest.fn().mockReturnThis(),
                        updateValue: jest.fn(function(v) { this.value = v; return this; }),
                        onGet: jest.fn(function(fn) { handlers.get = fn; return this; }),
                        get: () => handlers.get()
                    };
                    characteristics.set(c, characteristic);
                }
                return characteristics.get(c);
            });
            services.set(type, service);
        }
        return services.get(type);
    };
    const present = new Set([HAP.Service.TemperatureSensor]);
    if (withHumidityService) present.add(HAP.Service.HumiditySensor);
    accessory.getService = jest.fn(type => present.has(type) ? serviceFor(type) : undefined);
    accessory.addService = jest.fn(type => { present.add(type); return serviceFor(type); });
    accessory.removeService = jest.fn(service => {
        for (const [type, s] of services) if (s === service) present.delete(type);
    });

    const listeners = [];
    device.on = jest.fn((event, fn) => { if (event === 'change') listeners.push(fn); });
    const emit = changes => {
        Object.assign(device.state, changes);
        listeners.forEach(fn => fn(changes, device.state));
    };

    made.instance._registerCharacteristics(device.state);
    const characteristic = (service, c) => services.get(service) && services.get(service).getCharacteristic(c);
    return {
        ...made, emit, present,
        temperature: () => characteristic(HAP.Service.TemperatureSensor, HAP.Characteristic.CurrentTemperature),
        humidity: () => characteristic(HAP.Service.HumiditySensor, HAP.Characteristic.CurrentRelativeHumidity)
    };
}

describe('IRBlasterAccessory', () => {
    test('is a sensor', () => {
        expect(IRBlasterAccessory.getCategory(HAP.Categories)).toBe(HAP.Categories.SENSOR);
    });

    test('reads temperature in tenths of a degree and humidity in percent', () => {
        const {temperature, humidity} = makeBlaster({'101': 269, '102': 65});
        expect(temperature().value).toBe(26.9);
        expect(temperature().get()).toBe(26.9);
        expect(humidity().value).toBe(65);
        expect(humidity().get()).toBe(65);
    });

    test('allows indoor temperatures below zero', () => {
        const {temperature} = makeBlaster({'101': -25});
        expect(temperature().setProps).toHaveBeenCalledWith({minValue: -40, maxValue: 100});
        expect(temperature().value).toBe(-2.5);
    });

    test('follows the readings the blaster reports', () => {
        const {emit, temperature, humidity} = makeBlaster({'101': 250, '102': 60});
        emit({'101': 231});
        expect(temperature().value).toBe(23.1);
        expect(humidity().updateValue).toHaveBeenCalledTimes(1);
        emit({'102': 72});
        expect(humidity().value).toBe(72);
    });

    test('custom data points and divisor', () => {
        const {temperature, humidity} = makeBlaster({'1': 23, '2': 40}, {dpCurrentTemperature: 1, currentTemperatureDivisor: 1, dpCurrentHumidity: 2});
        expect(temperature().value).toBe(23);
        expect(humidity().value).toBe(40);
    });

    test('a missing or garbled reading answers "No Response" and is never pushed', () => {
        const {temperature, humidity, emit} = makeBlaster({});
        expect(temperature().updateValue).not.toHaveBeenCalled();
        expect(() => temperature().get()).toThrow(HAP.HapStatusError);
        expect(() => humidity().get()).toThrow(HAP.HapStatusError);
        expect(() => emit({'101': 'oops'})).not.toThrow();
        expect(temperature().updateValue).not.toHaveBeenCalled();
    });

    test('clamps humidity to 0-100', () => {
        expect(makeBlaster({'102': 140}).humidity().value).toBe(100);
    });

    test('noHumidity removes the humidity sensor', () => {
        const {accessory, present} = makeBlaster({'101': 250, '102': 60}, {noHumidity: true}, {withHumidityService: true});
        expect(accessory.removeService).toHaveBeenCalledTimes(1);
        expect(present.has(HAP.Service.HumiditySensor)).toBe(false);
        expect(accessory.addService).not.toHaveBeenCalled();
    });

    test('the humidity sensor is added and named after the blaster', () => {
        const {accessory} = makeBlaster({'102': 60});
        expect(accessory.addService).toHaveBeenCalledWith(HAP.Service.HumiditySensor, 'Blaster Humidity');
    });
});

describe('TuyaIr', () => {
    const timing = {headerMark: 3400, headerSpace: 1750, bitMark: 450, oneSpace: 1300, zeroSpace: 420, gap: 17100};

    test('pulseDistance sends each byte least significant bit first between a header and a gap', () => {
        const pulses = TuyaIr.pulseDistance([0x01, 0x80], timing);
        expect(pulses.slice(0, 2)).toEqual([3400, 1750]);
        const spaces = pulses.slice(2, -2).filter((_, i) => i % 2 === 1);
        expect(spaces).toEqual([1300, 420, 420, 420, 420, 420, 420, 420, 420, 420, 420, 420, 420, 420, 420, 1300]);
        expect(pulses.slice(2, -2).filter((_, i) => i % 2 === 0).every(mark => mark === 450)).toBe(true);
        expect(pulses.slice(-2)).toEqual([450, 17100]);
    });

    test('pulsesToBase64 packs little-endian uint16 microseconds, clamped to the field', () => {
        const raw = Buffer.from(TuyaIr.pulsesToBase64([3400, 70000, -5]), 'base64');
        expect([raw.readUInt16LE(0), raw.readUInt16LE(2), raw.readUInt16LE(4)]).toEqual([3400, 0xFFFF, 0]);
    });

    test('irSendCommand builds the ir_send value the blaster accepts', () => {
        const command = JSON.parse(TuyaIr.irSendCommand([9000, 4500]));
        expect(command).toEqual({control: 'send_ir', head: '', key1: '1' + TuyaIr.pulsesToBase64([9000, 4500]), type: 0, delay: 300});
        expect(JSON.parse(TuyaIr.irSendCommand([9000], {delay: 0})).delay).toBe(0);
    });
});
