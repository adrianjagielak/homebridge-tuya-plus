'use strict';

const OilDiffuserAccessory = require('../lib/OilDiffuserAccessory');
const { makeInstance, makeMockCharacteristic, HAP } = require('./support/mocks');

// The dp/command fields are normally established by _registerCharacteristics,
// which only runs once the device reports its first state.
function makeDiffuser(state = {}, context = {}) {
    const result = makeInstance(OilDiffuserAccessory, state, { colorFunction: 'HEXHSB', ...context });
    const { instance, device } = result;

    instance.dpLight = '5';
    instance.dpMode = '6';
    instance.dpColor = '8';
    instance.dpColorTemperature = instance._getCustomDP(device.context.dpColorTemperature);
    instance.cmdWhite = 'white';
    instance.cmdColor = 'colour';
    instance.colorFunction = 'HEXHSB';

    return result;
}

// ---------------------------------------------------------------------------
// getColorTemperature
// ---------------------------------------------------------------------------
describe('OilDiffuserAccessory.getColorTemperature', () => {
    // These diffusers have no colour-temperature dp; reading the undefined one
    // returned NaN, which HomeKit rejects with a characteristic warning.
    test('returns the neutral value in white mode when no dp is configured', () => {
        const { instance } = makeDiffuser({ '6': 'white' });
        expect(instance.getColorTemperature()).toBe(0);
    });

    test('returns the neutral value in color mode', () => {
        const { instance } = makeDiffuser({ '6': 'colour' });
        expect(instance.getColorTemperature()).toBe(0);
    });

    test('reads the configured dp in white mode', () => {
        const { instance } = makeDiffuser({ '6': 'white', '4': 255 }, { dpColorTemperature: 4 });
        // convertColorTemperatureFromTuyaToHomeKit(255) == 140
        expect(instance.getColorTemperature()).toBe(140);
    });

    test('rejects (No Response) when the device is not connected', () => {
        const { instance, device } = makeDiffuser({ '6': 'white' });
        device.connected = false;
        expect(() => instance.getColorTemperature()).toThrow(HAP.HapStatusError);
    });
});

// ---------------------------------------------------------------------------
// manufacturer
// ---------------------------------------------------------------------------
describe('OilDiffuserAccessory manufacturer detection', () => {
    test('works without a configured manufacturer', () => {
        const { instance } = makeDiffuser({}, { manufacturer: undefined });
        expect(instance._isBelleLife()).toBe(false);
        expect(instance._isGeeni()).toBe(false);
        expect(instance._isAsakuki()).toBe(false);
    });

    test('matches case- and whitespace-insensitively', () => {
        const { instance } = makeDiffuser({}, { manufacturer: ' Geeni ' });
        expect(instance._isGeeni()).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// mist speed
// ---------------------------------------------------------------------------
describe('OilDiffuserAccessory mist speed', () => {
    // Runs the real registration, which is what sets the speed commands.
    function register(context) {
        const state = { '1': true };
        const { instance, accessory, device } = makeInstance(OilDiffuserAccessory, state, { colorFunction: 'HEXHSB', ...context });
        accessory.getServiceById = jest.fn(() => {
            const chars = new Map();
            return {
                getCharacteristic: jest.fn(type => {
                    if (!chars.has(type)) chars.set(type, makeMockCharacteristic());
                    return chars.get(type);
                }),
            };
        });
        instance._checkServiceName = jest.fn();
        instance._registerCharacteristics(state);
        return { instance, device };
    }

    test.each([[3, 3], ['3', 3], [undefined, 2]])('maxSpeed %p gives the slider %p steps', (maxSpeed, steps) => {
        const { instance } = register({ manufacturer: 'BelleLife', maxSpeed });
        expect(instance.characteristicRotationSpeed.setProps)
            .toHaveBeenCalledWith(expect.objectContaining({ maxValue: steps }));
    });

    test.each([
        ['BelleLife', ['interval', 'small', 'large']],
        ['Geeni', ['2', '1']],
        ['Asakuki', ['small', 'big']],
        ['Generic', ['2', '1']],
    ])('%s: each slider step sends the command it is read back from', (manufacturer, commands) => {
        const { instance } = register({ manufacturer });
        const steps = commands.map((_, i) => i + 1);
        expect(steps.map(step => instance.convertRotationSpeedFromHomeKitToTuya(step))).toEqual(commands);
        expect(commands.map(command => instance.convertRotationSpeedFromTuyaToHomeKit(command))).toEqual(steps);
    });

    test('an unlisted brand uses its cmdInterval and cmdContinuous overrides', () => {
        const { instance } = register({ manufacturer: 'Generic', cmdInterval: 'low', cmdContinuous: 'high' });
        expect(instance.convertRotationSpeedFromHomeKitToTuya(1)).toBe('low');
        expect(instance.convertRotationSpeedFromHomeKitToTuya(2)).toBe('high');
    });

    test('moving the slider on an unlisted brand reaches the device', async () => {
        const { instance, device } = register({ manufacturer: 'Generic' });
        instance.characteristicRotationSpeed.value = 1;
        await instance.setRotationSpeed(2);
        expect(device.update).toHaveBeenCalledWith({ '2': '1' });
    });
});
