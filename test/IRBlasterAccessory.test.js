'use strict';

const IRBlasterAccessory = require('../lib/IRBlasterAccessory');
const { makeInstance, mockServicesByType, HAP } = require('./support/mocks');

function makeBlaster(state = {}, context = {}, {withHumidityService = false} = {}) {
    const made = makeInstance(IRBlasterAccessory, state, {name: 'Blaster', type: 'irblaster', ...context});
    const {accessory, device} = made;
    const {TemperatureSensor, HumiditySensor} = HAP.Service;
    const characteristic = mockServicesByType(accessory, withHumidityService ? [TemperatureSensor, HumiditySensor] : [TemperatureSensor]);

    const listeners = [];
    device.on = jest.fn((event, fn) => { if (event === 'change') listeners.push(fn); });
    const emit = changes => {
        Object.assign(device.state, changes);
        listeners.forEach(fn => fn(changes, device.state));
    };

    made.instance._registerCharacteristics(device.state);
    return {
        ...made, emit,
        temperature: () => characteristic(TemperatureSensor, HAP.Characteristic.CurrentTemperature),
        humidity: () => characteristic(HumiditySensor, HAP.Characteristic.CurrentRelativeHumidity)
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

    test('answers "No Response" while the blaster is unreachable, not its last reading', () => {
        const {temperature, humidity, device} = makeBlaster({'101': 269, '102': 65});
        device.connected = false;
        expect(() => temperature().get()).toThrow(HAP.HapStatusError);
        expect(() => humidity().get()).toThrow(HAP.HapStatusError);
        device.connected = true;
        expect(temperature().get()).toBe(26.9);
    });

    test('clamps humidity to 0-100', () => {
        expect(makeBlaster({'102': 140}).humidity().value).toBe(100);
    });

    test('noHumidity removes the humidity sensor', () => {
        const {accessory, humidity} = makeBlaster({'101': 250, '102': 60}, {noHumidity: true}, {withHumidityService: true});
        expect(accessory.removeService).toHaveBeenCalledTimes(1);
        expect(humidity()).toBeUndefined();
        expect(accessory.addService).not.toHaveBeenCalled();
    });

    test('the humidity sensor is added and named after the blaster', () => {
        const {accessory} = makeBlaster({'102': 60});
        expect(accessory.addService).toHaveBeenCalledWith(HAP.Service.HumiditySensor, 'Blaster Humidity');
    });
});
