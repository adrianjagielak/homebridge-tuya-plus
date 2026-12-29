'use strict';

const DehumidifierAccessory = require('../lib/DehumidifierAccessory');
const { HAP, makeInstance, makeMockCharacteristic } = require('./support/mocks');

const { Service, Characteristic } = HAP;

// An accessory whose services each hand out a distinct characteristic per
// characteristic type, so updates to one can be told apart from another.
function wireServices(accessory) {
    const services = new Map();
    const serviceFor = type => {
        if (!services.has(type)) {
            const chars = new Map();
            services.set(type, {
                UUID: type.UUID,
                getCharacteristic: jest.fn(c => {
                    if (!chars.has(c)) chars.set(c, makeMockCharacteristic());
                    return chars.get(c);
                }),
                removeCharacteristic: jest.fn(),
                _chars: chars,
            });
        }
        return services.get(type);
    };
    accessory.getService = jest.fn(serviceFor);
    return (type, c) => serviceFor(type).getCharacteristic(c);
}

// Register characteristics with the given state/context and return the
// device 'change' listener plus a characteristic lookup.
function register(state, context = {}) {
    const { instance, accessory, device } = makeInstance(DehumidifierAccessory, state, { type: 'dehumidifier', ...context });
    const char = wireServices(accessory);
    instance._checkServiceName = jest.fn();
    instance._removeCharacteristic = jest.fn();
    instance._registerCharacteristics(state);
    const onChange = device.on.mock.calls.find(([event]) => event === 'change')[1];
    return { instance, device, char, onChange };
}

const PRO_BREEZE = {
    dpHumidity: 2,
    dpFanSpeed: 4,
    fanSpeedValues: ['low', 'high'],
    dpCurrentHumidity: 6,
    dpCurrentTemperature: 7,
    dpChildLock: 16,
};

describe('DehumidifierAccessory.getDp', () => {
    test('falls back to the built-in data-points', () => {
        const { instance } = makeInstance(DehumidifierAccessory);
        expect(instance.getDp('Humidity')).toBe(4);
        expect(instance.getDp('CurrentHumidity')).toBe(104);
    });

    test('honours dp<Name> overrides', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, { dpHumidity: 2 });
        expect(instance.getDp('Humidity')).toBe(2);
    });

    test('still honours the older dps<Name> spelling', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, { dpsHumidity: 3 });
        expect(instance.getDp('Humidity')).toBe(3);
    });

    test('dp<Name> wins over dps<Name>', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, { dpHumidity: 2, dpsHumidity: 3 });
        expect(instance.getDp('Humidity')).toBe(2);
    });
});

describe('DehumidifierAccessory fan speed — numeric (unchanged behaviour)', () => {
    test('slider bounds come from minSpeed/maxSpeed/speedSteps', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, { minSpeed: 1, maxSpeed: 3, speedSteps: 1 });
        expect(instance._getSpeedProps()).toEqual({ minValue: 1, maxValue: 3, minStep: 1 });
    });

    test('device value maps to slider value as before', () => {
        const { instance } = makeInstance(DehumidifierAccessory);
        expect(instance._getRotationSpeed('1')).toBe('1');
        expect(instance._getRotationSpeed(3)).toBe(2);
    });

    test('slider value is written as a string, as before', () => {
        const { instance } = makeInstance(DehumidifierAccessory);
        instance.setStateAsync = jest.fn();
        instance.setRotationSpeed(2);
        expect(instance.setStateAsync).toHaveBeenCalledWith(6, '3');
    });
});

describe('DehumidifierAccessory fan speed — fanSpeedValues', () => {
    test('one slider stop per value', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, PRO_BREEZE);
        expect(instance._getSpeedProps()).toEqual({ minValue: 1, maxValue: 2, minStep: 1 });
    });

    test('device words map to slider stops', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, PRO_BREEZE);
        expect(instance._getRotationSpeed('low')).toBe(1);
        expect(instance._getRotationSpeed('high')).toBe(2);
    });

    test('an unknown word shows the lowest stop rather than NaN', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, PRO_BREEZE);
        expect(instance._getRotationSpeed('turbo')).toBe(1);
    });

    test('slider stops write the matching word, clamped to the range', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, PRO_BREEZE);
        instance.setStateAsync = jest.fn();
        instance.setRotationSpeed(2);
        instance.setRotationSpeed(1);
        instance.setRotationSpeed(9);
        instance.setRotationSpeed(0);
        expect(instance.setStateAsync.mock.calls).toEqual([[4, 'high'], [4, 'low'], [4, 'high'], [4, 'low']]);
    });

    test('noSpeed still suppresses writes', () => {
        const { instance } = makeInstance(DehumidifierAccessory, {}, { ...PRO_BREEZE, noSpeed: true });
        instance.setStateAsync = jest.fn();
        instance.setRotationSpeed(2);
        expect(instance.setStateAsync).not.toHaveBeenCalled();
    });
});

describe('DehumidifierAccessory initial state', () => {
    test('fan speed is read from its own data-point, not the whole state', () => {
        const { char } = register({ '1': true, '4': 'high', '6': 68, '7': 7 }, PRO_BREEZE);
        expect(char(Service.Fan, Characteristic.RotationSpeed).value).toBe(2);
    });

    test('numeric fan speed is read from its own data-point too', () => {
        const { char } = register({ '1': true, '6': '3' });
        expect(char(Service.Fan, Characteristic.RotationSpeed).value).toBe(2);
    });
});

describe('DehumidifierAccessory change events', () => {
    test('current humidity updates both humidity readings', () => {
        const { char, onChange } = register({ '1': true, '4': 'high', '6': 68, '7': 7 }, PRO_BREEZE);
        onChange({ '6': 55 }, { '1': true, '4': 'high', '6': 55, '7': 7 });
        expect(char(Service.HumiditySensor, Characteristic.CurrentRelativeHumidity).value).toBe(55);
        expect(char(Service.HumidifierDehumidifier, Characteristic.CurrentRelativeHumidity).value).toBe(55);
    });

    test('current temperature updates', () => {
        const { char, onChange } = register({ '1': true, '4': 'high', '6': 68, '7': 7 }, PRO_BREEZE);
        onChange({ '7': 9 }, { '1': true, '4': 'high', '6': 68, '7': 9 });
        expect(char(Service.TemperatureSensor, Characteristic.CurrentTemperature).value).toBe(9);
    });

    test('target humidity updates from its configured data-point', () => {
        const { char, onChange } = register({ '1': true, '2': 50, '4': 'high' }, PRO_BREEZE);
        onChange({ '2': 60 }, { '1': true, '2': 60, '4': 'high' });
        expect(char(Service.HumidifierDehumidifier, Characteristic.RelativeHumidityDehumidifierThreshold).value).toBe(60);
    });

    test('target humidity updates from the default data-point', () => {
        const { char, onChange } = register({ '1': true, '4': 50 });
        onChange({ '4': 65 }, { '1': true, '4': 65 });
        expect(char(Service.HumidifierDehumidifier, Characteristic.RelativeHumidityDehumidifierThreshold).value).toBe(65);
    });

    test('fan speed word changes move the slider', () => {
        const { char, onChange } = register({ '1': true, '4': 'high' }, PRO_BREEZE);
        onChange({ '4': 'low' }, { '1': true, '4': 'low' });
        expect(char(Service.Fan, Characteristic.RotationSpeed).value).toBe(1);
    });

    test('water tank state updates', () => {
        const { char, onChange } = register({ '1': true, '11': false });
        expect(char(Service.HumidifierDehumidifier, Characteristic.WaterLevel).value).toBe(50);
        onChange({ '11': true }, { '1': true, '11': true });
        expect(char(Service.HumidifierDehumidifier, Characteristic.WaterLevel).value).toBe(100);
    });
});

describe('DehumidifierAccessory fan On', () => {
    test('reflects the power state at startup', () => {
        const { char } = register({ '1': true, '4': 'low' });
        expect(char(Service.Fan, Characteristic.On).value).toBe(true);
    });

    test('follows the power data point', () => {
        const { char, onChange } = register({ '1': true, '4': 'low' });
        onChange({ '1': false }, { '1': false, '4': 'low' });
        expect(char(Service.Fan, Characteristic.On).value).toBe(false);
    });

    test('turning the fan tile off switches the dehumidifier off', async () => {
        const { char, device } = register({ '1': true, '4': 'low' });
        const onSet = char(Service.Fan, Characteristic.On).onSet.mock.calls[0][0];
        await onSet(false);
        expect(device.update).toHaveBeenCalledWith({ '1': false });
    });

    test('is not wired when noSpeed is set', () => {
        const { char } = register({ '1': true }, { noSpeed: true });
        expect(char(Service.Fan, Characteristic.On).onSet).not.toHaveBeenCalled();
    });
});

describe('DehumidifierAccessory optional services on a cached accessory', () => {
    // What Homebridge restores is the set of services from the previous run,
    // whatever the config says now.
    function reload(cachedTypes, context) {
        const { instance, accessory } = makeInstance(DehumidifierAccessory, {}, { type: 'dehumidifier', ...context });
        const char = wireServices(accessory);
        const serviceFor = accessory.getService;
        const present = new Set([
            Service.AccessoryInformation, Service.TemperatureSensor, Service.HumiditySensor,
            Service.HumidifierDehumidifier, ...cachedTypes,
        ]);
        accessory.getService = jest.fn(type => present.has(type) ? serviceFor(type) : undefined);
        accessory.addService = jest.fn(type => {
            present.add(type);
            return serviceFor(type);
        });
        accessory.removeService = jest.fn(service => {
            present.forEach(type => { if (type.UUID === service.UUID) present.delete(type); });
        });
        instance._checkServiceName = jest.fn();
        instance._removeCharacteristic = jest.fn();
        instance._registerCharacteristics({ '1': true, '6': '1', '7': true });
        return { accessory, char, present };
    }

    test('turning noSpeed off again adds the fan instead of crashing', () => {
        const { char, present } = reload([Service.LockMechanism], {});
        expect(present.has(Service.Fan)).toBe(true);
        expect(char(Service.Fan, Characteristic.On).value).toBe(true);
    });

    test('turning noChildLock off again adds the lock instead of crashing', () => {
        const { char, present } = reload([Service.Fan], {});
        expect(present.has(Service.LockMechanism)).toBe(true);
        expect(char(Service.LockMechanism, Characteristic.LockTargetState).value).toBe(Characteristic.LockTargetState.SECURED);
    });

    test('noSpeed and noChildLock remove the services cached without them', () => {
        const { present } = reload([Service.Fan, Service.LockMechanism], { noSpeed: true, noChildLock: true });
        expect(present.has(Service.Fan)).toBe(false);
        expect(present.has(Service.LockMechanism)).toBe(false);
    });

    test('an unchanged config leaves the cached services alone', () => {
        const { accessory } = reload([Service.Fan, Service.LockMechanism], {});
        expect(accessory.addService).not.toHaveBeenCalled();
        expect(accessory.removeService).not.toHaveBeenCalled();
    });
});
