'use strict';

const BaseAccessory = require('../lib/BaseAccessory');
const { makeInstance, HAP } = require('./support/mocks');

// Minimal concrete subclass — BaseAccessory itself doesn't define _registerCharacteristics
class TestAccessory extends BaseAccessory {
    _registerCharacteristics() {}
}

function make(deviceState = {}, deviceContext = {}) {
    return makeInstance(TestAccessory, deviceState, deviceContext);
}

// ---------------------------------------------------------------------------
// Brightness conversion
// ---------------------------------------------------------------------------
describe('convertBrightnessFromTuyaToHomeKit', () => {
    test('maps scale value (255) to 100%', () => {
        const { instance } = make();
        expect(instance.convertBrightnessFromTuyaToHomeKit(255)).toBe(100);
    });

    test('maps minimum value (27) to ~1%', () => {
        const { instance } = make();
        expect(instance.convertBrightnessFromTuyaToHomeKit(27)).toBe(1);
    });

    test('round-trips with convertBrightnessFromHomeKitToTuya at boundaries', () => {
        const { instance } = make();
        for (const hk of [1, 25, 50, 75, 100]) {
            const tuya = instance.convertBrightnessFromHomeKitToTuya(hk);
            expect(instance.convertBrightnessFromTuyaToHomeKit(tuya)).toBe(hk);
        }
    });

    test('respects custom scaleBrightness from device context', () => {
        const { instance } = make({}, { scaleBrightness: 1000 });
        expect(instance.convertBrightnessFromTuyaToHomeKit(1000)).toBe(100);
    });
});

describe('convertBrightnessFromHomeKitToTuya', () => {
    test('maps 100% to scale (255)', () => {
        const { instance } = make();
        expect(instance.convertBrightnessFromHomeKitToTuya(100)).toBe(255);
    });

    test('maps 1% to minimum (27)', () => {
        const { instance } = make();
        expect(instance.convertBrightnessFromHomeKitToTuya(1)).toBe(27);
    });
});

// ---------------------------------------------------------------------------
// Color temperature conversion
// ---------------------------------------------------------------------------
describe('convertColorTemperatureFromTuyaToHomeKit', () => {
    test('maps scale (255) to min mireds (140)', () => {
        const { instance } = make();
        expect(instance.convertColorTemperatureFromTuyaToHomeKit(255)).toBe(140);
    });

    test('maps 0 to max mireds (400)', () => {
        const { instance } = make();
        expect(instance.convertColorTemperatureFromTuyaToHomeKit(0)).toBe(400);
    });

    test('clamps result to the configured mired window', () => {
        const { instance } = make({}, { minWhiteColor: 154, maxWhiteColor: 370 });
        for (const tuya of [-500, 0, 128, 255, 5000]) {
            const hk = instance.convertColorTemperatureFromTuyaToHomeKit(tuya);
            expect(hk).toBeGreaterThanOrEqual(154);
            expect(hk).toBeLessThanOrEqual(370);
        }
    });

    test('round-trips with convertColorTemperatureFromHomeKitToTuya at boundaries', () => {
        const { instance } = make();
        for (const hk of [140, 200, 300, 400]) {
            const tuya = instance.convertColorTemperatureFromHomeKitToTuya(hk);
            expect(instance.convertColorTemperatureFromTuyaToHomeKit(tuya)).toBe(hk);
        }
    });

    // A missing/unusable data point used to convert to NaN, which HomeKit
    // rejects with a characteristic warning on every read (issue #34).
    test('falls back to the coolest mired for an unreported data point', () => {
        const { instance } = make();
        for (const unusable of [undefined, null, '', 'abc', true, {}]) {
            expect(instance.convertColorTemperatureFromTuyaToHomeKit(unusable)).toBe(140);
        }
    });

    test('reads a data point reported as a string', () => {
        const { instance } = make();
        expect(instance.convertColorTemperatureFromTuyaToHomeKit('255')).toBe(140);
        expect(instance.convertColorTemperatureFromTuyaToHomeKit('0')).toBe(400);
    });

    test('accepts a mired window configured as strings', () => {
        const { instance } = make({}, { minWhiteColor: '154', maxWhiteColor: '370' });
        expect(instance.convertColorTemperatureFromTuyaToHomeKit(255)).toBe(154);
        expect(instance.convertColorTemperatureFromTuyaToHomeKit(0)).toBe(370);
    });
});

describe('convertColorTemperatureFromHomeKitToTuya', () => {
    test('never returns NaN for an unusable value', () => {
        const { instance } = make();
        for (const unusable of [undefined, null, '', 'abc', NaN]) {
            const tuya = instance.convertColorTemperatureFromHomeKitToTuya(unusable);
            expect(Number.isFinite(tuya)).toBe(true);
            expect(tuya).toBe(instance.convertColorTemperatureFromHomeKitToTuya(140));
        }
    });
});

// ---------------------------------------------------------------------------
// HEXHSB color conversion
// ---------------------------------------------------------------------------
describe('convertColorFromTuyaToHomeKit (HEXHSB)', () => {
    test('parses a known HEXHSB value correctly', () => {
        const { instance } = make({}, { colorFunction: 'HEXHSB' });
        instance.colorFunction = 'HEXHSB';
        // Format: RRGGBB + HHHH + SS + BB
        // h=0x00b4=180, s=0x64=100→39%, b=0x64=100→39%
        const result = instance.convertColorFromTuyaToHomeKit('00000000b46464');
        expect(result.h).toBe(180);
        expect(result.s).toBe(Math.round(100 / 2.55)); // 39
        expect(result.b).toBe(Math.round(100 / 2.55)); // 39
    });

    test('handles null/undefined with a default value', () => {
        const { instance } = make({}, { colorFunction: 'HEXHSB' });
        instance.colorFunction = 'HEXHSB';
        const result = instance.convertColorFromTuyaToHomeKit(null);
        expect(result).toHaveProperty('h');
        expect(result).toHaveProperty('s');
        expect(result).toHaveProperty('b');
    });
});

describe('convertColorFromTuyaToHomeKit (HSB)', () => {
    test('parses a known HSB value correctly', () => {
        const { instance } = make({}, { colorFunction: 'HSB' });
        instance.colorFunction = 'HSB';
        // h=0x00b4=180, s=0x03e8=1000→100%, b=0x03e8=1000→100%
        const result = instance.convertColorFromTuyaToHomeKit('00b403e803e8');
        expect(result.h).toBe(180);
        expect(result.s).toBe(100); // 1000/10
        expect(result.b).toBe(100); // 1000/10
    });
});

// ---------------------------------------------------------------------------
// JSON colour_data ({h, s, v}) — issue #117
// ---------------------------------------------------------------------------
describe('JSON colour data', () => {
    test('reads an already-parsed {h, s, v} object without throwing', () => {
        const { instance } = make();
        expect(instance.convertColorFromTuyaToHomeKit({ h: 342, s: 1000, v: 500 })).toEqual({ h: 342, s: 100, b: 50 });
    });

    test('reads a JSON string even when colorFunction says HEXHSB', () => {
        const { instance } = make({}, { colorFunction: 'HEXHSB' });
        expect(instance.convertColorFromTuyaToHomeKit('{"h":120,"s":500,"v":1000}')).toEqual({ h: 120, s: 50, b: 100 });
    });

    test('hex readers fall back to defaults for non-string values instead of throwing', () => {
        const { instance } = make();
        expect(() => instance.convertColorFromTuya_HEXHSB_ToHomeKit({ foo: 1 })).not.toThrow();
        expect(() => instance.convertColorFromTuya_HSB_ToHomeKit(42)).not.toThrow();
    });

    test('writes back an object when the device reports an object', () => {
        const { instance } = make();
        instance.dpColor = '24';
        instance.device.state['24'] = { h: 342, s: 1000, v: 1000 };
        expect(instance.convertColorFromHomeKitToTuya({ h: 200 })).toEqual({ h: 200, s: 1000, v: 1000 });
    });

    test('writes back a JSON string when the device reports a string', () => {
        const { instance } = make();
        instance.dpColor = '24';
        instance.device.state['24'] = '{"h":10,"s":1000,"v":1000}';
        expect(JSON.parse(instance.convertColorFromHomeKitToTuya({ s: 50, b: 25 }))).toEqual({ h: 10, s: 500, v: 250 });
    });

    test('colorFunction JSON forces the JSON format before the device has reported', () => {
        const { instance } = make({}, { colorFunction: 'json' });
        instance.dpColor = '24';
        expect(instance.convertColorFromHomeKitToTuya({ h: 90, s: 100, b: 100 })).toEqual({ h: 90, s: 1000, v: 1000 });
    });

    test('detects JSON and defaults the brightness/white scales to 1000', () => {
        const { instance, device } = make();
        instance._detectColorFunction({ h: 0, s: 0, v: 1000 });
        expect(instance.colorFunction).toBe('JSON');
        expect(device.context.scaleBrightness).toBe(1000);
        expect(device.context.scaleWhiteColor).toBe(1000);
    });

    test('keeps a configured brightness scale', () => {
        const { instance, device } = make({}, { scaleBrightness: 255 });
        instance._detectColorFunction('{"h":0,"s":0,"v":1000}');
        expect(device.context.scaleBrightness).toBe(255);
    });

    test('hex strings are still detected by length', () => {
        const { instance } = make();
        instance._detectColorFunction('00b403e803e8');
        expect(instance.colorFunction).toBe('HSB');
    });
});

// ---------------------------------------------------------------------------
// Color temperature → HomeKit color conversion
// ---------------------------------------------------------------------------
describe('convertHomeKitColorTemperatureToHomeKitColor', () => {
    test('returns an object with h, s, b properties', () => {
        const { instance } = make();
        const color = instance.convertHomeKitColorTemperatureToHomeKitColor(200);
        expect(color).toHaveProperty('h');
        expect(color).toHaveProperty('s');
        expect(color).toHaveProperty('b');
    });

    test('produces values within valid HomeKit ranges', () => {
        const { instance } = make();
        for (const ct of [140, 200, 300, 400, 500]) {
            const { h, s, b } = instance.convertHomeKitColorTemperatureToHomeKitColor(ct);
            expect(h).toBeGreaterThanOrEqual(0);
            expect(h).toBeLessThanOrEqual(360);
            expect(s).toBeGreaterThanOrEqual(0);
            expect(s).toBeLessThanOrEqual(100);
            expect(b).toBeGreaterThanOrEqual(0);
            expect(b).toBeLessThanOrEqual(100);
        }
    });
});

// ---------------------------------------------------------------------------
// Async helpers
// ---------------------------------------------------------------------------
describe('getStateAsync', () => {
    test('returns a single DP value when connected', () => {
        const { instance } = make({ '1': true });
        expect(instance.getStateAsync('1')).toBe(true);
    });

    test('returns an object keyed by DP when passed an array', () => {
        const { instance } = make({ '1': true, '2': 50 });
        expect(instance.getStateAsync(['1', '2'])).toEqual({ '1': true, '2': 50 });
    });

    test('throws a comm-failure HapStatusError when device is not connected', () => {
        const { instance, device } = make();
        device.connected = false;
        let err;
        try { instance.getStateAsync('1'); } catch (e) { err = e; }
        expect(err).toBeInstanceOf(HAP.HapStatusError);
        expect(err.hapStatus).toBe(HAP.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    });
});

describe('setStateAsync', () => {
    test('calls device.update with the correct DP and value', () => {
        const { instance, device } = make({ '1': false });
        instance.setStateAsync('1', true);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('does not call device.update when value matches current state', () => {
        const { instance, device } = make({ '1': true });
        instance.setStateAsync('1', true);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('rejects with a comm-failure HapStatusError when device is not connected', async () => {
        const { instance, device } = make({ '1': false });
        device.connected = false;
        await expect(instance.setStateAsync('1', true)).rejects.toBeInstanceOf(HAP.HapStatusError);
        expect(device.update).not.toHaveBeenCalled();
    });
});

describe('setMultiStateAsync', () => {
    test('calls device.update once per changed DP', () => {
        const { instance, device } = make({ '1': false, '2': 0 });
        instance.setMultiStateAsync({ '1': true, '2': 50 });
        expect(device.update).toHaveBeenCalledTimes(2);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
        expect(device.update).toHaveBeenCalledWith({ '2': 50 });
    });

    test('skips DPs whose value has not changed', () => {
        const { instance, device } = make({ '1': true, '2': 50 });
        instance.setMultiStateAsync({ '1': true, '2': 50 });
        expect(device.update).not.toHaveBeenCalled();
    });

    test('resolves when the device accepts the writes', async () => {
        const { instance } = make({ '1': false });
        await expect(instance.setMultiStateAsync({ '1': true })).resolves.toBeUndefined();
    });

    test('rejects with a comm-failure HapStatusError when device is not connected', async () => {
        const { instance, device } = make({ '1': false });
        device.connected = false;
        await expect(instance.setMultiStateAsync({ '1': true, '2': 50 })).rejects.toBeInstanceOf(HAP.HapStatusError);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('rejects when the device write is not accepted (returns false)', async () => {
        const { instance, device } = make({ '1': false });
        device.update.mockReturnValue(false);
        await expect(instance.setMultiStateAsync({ '1': true })).rejects.toBeInstanceOf(HAP.HapStatusError);
    });

    test('awaits an async device write result (cloud) and rejects on failure', async () => {
        const { instance, device } = make({ '1': false });
        device.update.mockResolvedValue(false);
        await expect(instance.setMultiStateAsync({ '1': true })).rejects.toBeInstanceOf(HAP.HapStatusError);
    });
});

describe('setMultiStateLegacyAsync', () => {
    test('calls device.update once with the full dps object', () => {
        const { instance, device } = make();
        instance.setMultiStateLegacyAsync({ '1': true, '3': '2' });
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '3': '2' });
    });

    test('rejects with a comm-failure HapStatusError when device is not connected', async () => {
        const { instance, device } = make();
        device.connected = false;
        await expect(instance.setMultiStateLegacyAsync({ '1': true })).rejects.toBeInstanceOf(HAP.HapStatusError);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('rejects when the device write is not accepted (returns false)', async () => {
        const { instance, device } = make();
        device.update.mockReturnValue(false);
        await expect(instance.setMultiStateLegacyAsync({ '1': true })).rejects.toBeInstanceOf(HAP.HapStatusError);
    });
});

describe('background write helpers (never throw/reject)', () => {
    test('setStateInBackground swallows a disconnected-device failure', async () => {
        const { instance, device } = make({ '1': false });
        device.connected = false;
        expect(() => instance.setStateInBackground('1', true)).not.toThrow();
        // Give the rejected inner promise a tick to settle; it must be caught.
        await Promise.resolve();
    });

    test('setMultiStateLegacyInBackground still dispatches the write when connected', () => {
        const { instance, device } = make();
        instance.setMultiStateLegacyInBackground({ '1': true });
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });
});

describe('getDividedStateAsync', () => {
    test('returns state value divided by divisor', () => {
        const { instance } = make({ '5': 2200 });
        expect(instance.getDividedStateAsync('5', 10)).toBeCloseTo(220);
    });

    test('throws a comm-failure HapStatusError when state value is not finite', () => {
        const { instance } = make({ '5': 'bad' });
        let err;
        try { instance.getDividedStateAsync('5', 10); } catch (e) { err = e; }
        expect(err).toBeInstanceOf(HAP.HapStatusError);
        expect(err.hapStatus).toBe(HAP.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    });
});

describe('getState (callback)', () => {
    test('returns the DP value via the callback when connected', done => {
        const { instance } = make({ '1': true });
        instance.getState('1', (err, value) => {
            expect(err).toBeNull();
            expect(value).toBe(true);
            done();
        });
    });

    test('invokes the callback with a comm-failure error when not connected', () => {
        const { instance, device } = make({ '1': true });
        device.connected = false;
        const cb = jest.fn();
        instance.getState('1', cb);
        expect(cb).toHaveBeenCalledWith(expect.any(HAP.HapStatusError));
    });
});

describe('setMultiState (legacy callback)', () => {
    test('invokes the callback without error on a successful write', () => {
        const { instance } = make({ '1': false });
        const cb = jest.fn();
        instance.setMultiState({ '1': true }, cb);
        expect(cb).toHaveBeenCalledWith(null);
    });

    test('invokes the callback with a comm-failure error when not connected', () => {
        const { instance, device } = make({ '1': false });
        device.connected = false;
        const cb = jest.fn();
        instance.setMultiState({ '1': true }, cb);
        expect(device.update).not.toHaveBeenCalled();
        expect(cb).toHaveBeenCalledWith(expect.any(HAP.HapStatusError));
    });

    test('invokes the callback with a comm-failure error when the write is not accepted', () => {
        const { instance, device } = make({ '1': false });
        device.update.mockReturnValue(false);
        const cb = jest.fn();
        instance.setMultiState({ '1': true }, cb);
        expect(cb).toHaveBeenCalledWith(expect.any(HAP.HapStatusError));
    });

    test('tolerates a missing callback when not connected', () => {
        const { instance, device } = make({ '1': false });
        device.connected = false;
        expect(() => instance.setMultiState({ '1': true })).not.toThrow();
    });
});

describe('setMultiStateLegacy (legacy callback)', () => {
    test('invokes the callback with a comm-failure error when not connected', () => {
        const { instance, device } = make();
        device.connected = false;
        const cb = jest.fn();
        instance.setMultiStateLegacy({ '1': true }, cb);
        expect(device.update).not.toHaveBeenCalled();
        expect(cb).toHaveBeenCalledWith(expect.any(HAP.HapStatusError));
    });
});

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------
describe('_getCustomDP', () => {
    test('returns string for valid positive integers', () => {
        const { instance } = make();
        expect(instance._getCustomDP(1)).toBe('1');
        expect(instance._getCustomDP('101')).toBe('101');
    });

    test('returns false for invalid values', () => {
        const { instance } = make();
        expect(instance._getCustomDP(0)).toBe(false);
        expect(instance._getCustomDP(-1)).toBe(false);
        expect(instance._getCustomDP('abc')).toBe(false);
        expect(instance._getCustomDP(undefined)).toBe(false);
    });
});

describe('_coerceBoolean', () => {
    test('passes through booleans', () => {
        const { instance } = make();
        expect(instance._coerceBoolean(true)).toBe(true);
        expect(instance._coerceBoolean(false)).toBe(false);
    });

    test('coerces strings', () => {
        const { instance } = make();
        expect(instance._coerceBoolean('true')).toBe(true);
        expect(instance._coerceBoolean('false')).toBe(false);
        expect(instance._coerceBoolean('TRUE')).toBe(true);
    });

    test('coerces numbers', () => {
        const { instance } = make();
        expect(instance._coerceBoolean(1)).toBe(true);
        expect(instance._coerceBoolean(0)).toBe(false);
    });

    test('falls back to defaultValue for unrecognised input', () => {
        const { instance } = make();
        expect(instance._coerceBoolean(null, true)).toBe(true);
        expect(instance._coerceBoolean(undefined, false)).toBe(false);
    });
});
