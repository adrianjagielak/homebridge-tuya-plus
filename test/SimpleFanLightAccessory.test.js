'use strict';

const SimpleFanLightAccessory = require('../lib/SimpleFanLightAccessory');
const { makeInstance, HAP } = require('./support/mocks');

// Mirror the state that _registerCharacteristics would establish (the mock
// service shares a single characteristic, so wiring the fields manually keeps
// the assertions focused on the write path and the conversion helpers).
// minWhiteColor/maxWhiteColor are only copied onto the instance when the config
// provides them, so omitting them exercises the in-method default fallback.
function makeFanLight(state = {}, context = {}) {
    const result = makeInstance(SimpleFanLightAccessory, state, { type: 'FanLight', ...context });
    const { instance, device } = result;

    instance.dpFanOn = '60';
    instance.dpRotationSpeed = '62';
    instance.dpFanDirection = device.context.dpFanDirection || '63';
    instance.dpLightOn = device.context.dpLightOn || '20';
    instance.dpBrightness = '22';
    instance.dpColorTemp = '23';
    instance.maxSpeed = parseInt(device.context.maxSpeed) || 6;
    instance.fanDefaultSpeed = parseInt(device.context.fanDefaultSpeed) || 1;
    instance.fanCurrentSpeed = 0;
    instance.useStrings = instance._coerceBoolean(device.context.useStrings, true);
    instance.useStringsFan = instance._coerceBoolean(device.context.useStringsFan, instance.useStrings);
    instance.useStringsLight = instance._coerceBoolean(device.context.useStringsLight, instance.useStrings);
    instance.singleDpWrites = instance._coerceBoolean(device.context.singleDpWrites, false);
    instance.lightUseEnum = instance._coerceBoolean(device.context.lightUseEnum, false);
    instance.lightOnCommand = device.context.lightOnCommand || 'On';
    instance.lightOffCommand = device.context.lightOffCommand || 'Off';
    instance.directionForwardCommand = device.context.directionForwardCommand || 'forward';
    instance.directionReverseCommand = device.context.directionReverseCommand || 'reverse';
    if (device.context.brightnessMin !== undefined) instance.brightnessMin = parseInt(device.context.brightnessMin);
    if (device.context.brightnessMax !== undefined) instance.brightnessMax = parseInt(device.context.brightnessMax);
    if (device.context.minWhiteColor !== undefined) instance.minWhiteColor = parseInt(device.context.minWhiteColor);
    if (device.context.maxWhiteColor !== undefined) instance.maxWhiteColor = parseInt(device.context.maxWhiteColor);
    if (device.context.scaleWhiteColor !== undefined) instance.scaleWhiteColor = parseInt(device.context.scaleWhiteColor);
    instance.invertColorTemp = instance._coerceBoolean(device.context.invertColorTemp, false);

    return result;
}

const payloads = device => device.update.mock.calls.map(c => c[0]);

// ---------------------------------------------------------------------------
// Default behaviour: fan power + speed go out together in one legacy packet.
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — combined writes (default)', () => {
    test('setFanOn(true) sends fan power and speed in a single packet', () => {
        const { instance, device } = makeFanLight({ '60': false, '62': '1' });

        instance.setFanOn(true);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '60': true, '62': '1' });
    });

    test('setSpeed sends fan power and speed in a single packet', () => {
        const { instance, device } = makeFanLight({ '60': false, '62': '1' });

        instance.setSpeed(100); // maxSpeed 6 -> tuya 6

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '60': true, '62': '6' });
    });

    test('setSpeed(0) sends fan off and the reset speed in a single packet', () => {
        const { instance, device } = makeFanLight({ '60': true, '62': '5' });

        instance.setSpeed(0);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '60': false, '62': '1' });
    });
});

// ---------------------------------------------------------------------------
// singleDpWrites: each DP goes out as its own packet (issue #43 — some `fsd`
// fan firmwares silently ignore any LAN packet carrying more than one DP).
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — singleDpWrites (per-DP packets)', () => {
    test('every write carries at most one DP', () => {
        const { instance, device } = makeFanLight(
            { '60': false, '62': '1' },
            { singleDpWrites: true }
        );

        instance.setSpeed(100);

        for (const p of payloads(device)) {
            expect(Object.keys(p).length).toBe(1);
        }
    });

    test('setFanOn(true) emits the fan-power DP on its own (the packet that was ignored)', () => {
        // Fan is off at its default speed, so turning it on only needs DP 60 —
        // and it must go out alone, not bundled with the speed DP.
        const { instance, device } = makeFanLight(
            { '60': false, '62': '1' },
            { singleDpWrites: true }
        );

        instance.setFanOn(true);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '60': true });
    });

    test('setFanOn(true) splits power and speed into two packets when both change', () => {
        const { instance, device } = makeFanLight(
            { '60': false, '62': '1' },
            { singleDpWrites: true, fanDefaultSpeed: 3 }
        );

        instance.setFanOn(true);

        expect(device.update).toHaveBeenCalledTimes(2);
        expect(device.update).toHaveBeenCalledWith({ '60': true });
        expect(device.update).toHaveBeenCalledWith({ '62': '3' });
    });

    test('setSpeed splits power and speed into two packets', () => {
        const { instance, device } = makeFanLight(
            { '60': false, '62': '1' },
            { singleDpWrites: true }
        );

        instance.setSpeed(100); // tuya 6, differs from current '1'

        expect(device.update).toHaveBeenCalledTimes(2);
        expect(device.update).toHaveBeenCalledWith({ '60': true });
        expect(device.update).toHaveBeenCalledWith({ '62': '6' });
    });

    test('setSpeed(0) splits fan off and the reset speed into two packets', () => {
        const { instance, device } = makeFanLight(
            { '60': true, '62': '5' },
            { singleDpWrites: true }
        );

        instance.setSpeed(0);

        expect(device.update).toHaveBeenCalledTimes(2);
        expect(device.update).toHaveBeenCalledWith({ '60': false });
        expect(device.update).toHaveBeenCalledWith({ '62': '1' });
    });

    test('respects useStrings: false (numeric speed) in per-DP mode', () => {
        const { instance, device } = makeFanLight(
            { '60': false, '62': 1 },
            { singleDpWrites: true, useStrings: false }
        );

        instance.setSpeed(100); // tuya 6 as a number

        expect(device.update).toHaveBeenCalledWith({ '60': true });
        expect(device.update).toHaveBeenCalledWith({ '62': 6 });
    });
});

// ---------------------------------------------------------------------------
// Fan OFF always goes through a single-DP write, regardless of the flag — this
// is why "fan off works" was already true in the bug report.
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — setFanOn(false)', () => {
    test.each([
        ['default', {}],
        ['singleDpWrites', { singleDpWrites: true }],
    ])('sends a lone fan-off packet (%s)', (_label, context) => {
        const { instance, device } = makeFanLight({ '60': true, '62': '3' }, context);

        instance.setFanOn(false);

        expect(instance.fanCurrentSpeed).toBe(0);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '60': false });
    });
});

// ---------------------------------------------------------------------------
// Enum light on/off: fans whose Light DP is an 'On'/'Off' enum rather than a
// boolean (e.g. Orient AEON V.C.). Default stays boolean for compatibility.
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — enum light (lightUseEnum)', () => {
    test('reads the enum command strings, not truthiness', () => {
        const { instance } = makeFanLight(
            { '20': 'Off' },
            { lightUseEnum: true }
        );
        // The boolean path would read the non-empty string 'Off' as ON (the bug).
        expect(instance.getLightOn()).toBe(false);
        instance.device.state['20'] = 'On';
        expect(instance.getLightOn()).toBe(true);
    });

    test('setLightOn writes the On/Off command strings', () => {
        const { instance, device } = makeFanLight(
            { '20': 'Off' },
            { lightUseEnum: true }
        );

        instance.setLightOn(true);
        expect(device.update).toHaveBeenCalledWith({ '20': 'On' });

        device.state['20'] = 'On';
        instance.setLightOn(false);
        expect(device.update).toHaveBeenCalledWith({ '20': 'Off' });
    });

    test('honours custom on/off command strings', () => {
        const { instance, device } = makeFanLight(
            { '101': 'off' },
            { dpLightOn: '101', lightUseEnum: true, lightOnCommand: 'on', lightOffCommand: 'off' }
        );

        expect(instance.getLightOn()).toBe(false);
        instance.setLightOn(true);
        expect(device.update).toHaveBeenCalledWith({ '101': 'on' });
    });

    test('default (flag off) keeps the boolean behaviour', () => {
        const { instance, device } = makeFanLight({ '20': false });

        expect(instance._getLightOn(true)).toBe(true);
        expect(instance._getLightOn(false)).toBe(false);

        instance.setLightOn(true);
        expect(device.update).toHaveBeenCalledWith({ '20': true });
    });
});

// ---------------------------------------------------------------------------
// Configurable direction commands: map a shared "mode" DP (Windmode
// Normal/Reverse) onto HomeKit's RotationDirection toggle.
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — configurable direction commands', () => {
    const { RotationDirection } = HAP.Characteristic;

    test('reads the reverse command as COUNTER_CLOCKWISE', () => {
        const { instance } = makeFanLight(
            { '3': 'Reverse' },
            { dpFanDirection: '3', directionForwardCommand: 'Normal', directionReverseCommand: 'Reverse' }
        );

        expect(instance.getFanDirection()).toBe(RotationDirection.COUNTER_CLOCKWISE);
        instance.device.state['3'] = 'Normal';
        expect(instance.getFanDirection()).toBe(RotationDirection.CLOCKWISE);
        // Unrelated Windmode values (e.g. Sleep set from the Tuya app) read as forward.
        instance.device.state['3'] = 'Sleep';
        expect(instance.getFanDirection()).toBe(RotationDirection.CLOCKWISE);
    });

    test('setFanDirection writes the configured command strings', () => {
        const { instance, device } = makeFanLight(
            { '3': 'Normal' },
            { dpFanDirection: '3', directionForwardCommand: 'Normal', directionReverseCommand: 'Reverse' }
        );

        instance.setFanDirection(RotationDirection.COUNTER_CLOCKWISE);
        expect(device.update).toHaveBeenCalledWith({ '3': 'Reverse' });

        device.state['3'] = 'Reverse';
        instance.setFanDirection(RotationDirection.CLOCKWISE);
        expect(device.update).toHaveBeenCalledWith({ '3': 'Normal' });
    });

    test('defaults remain forward/reverse when unconfigured', () => {
        const { instance, device } = makeFanLight({ '63': 'forward' });

        expect(instance._getFanDirection('reverse')).toBe(RotationDirection.COUNTER_CLOCKWISE);
        instance.setFanDirection(RotationDirection.COUNTER_CLOCKWISE);
        expect(device.update).toHaveBeenCalledWith({ '63': 'reverse' });
    });
});

// ---------------------------------------------------------------------------
// Direction DP resolution: dpFanDirection overrides the default DP.
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — direction DP resolution', () => {
    test('honours the dpFanDirection config key', () => {
        const { instance } = makeInstance(SimpleFanLightAccessory, {}, { type: 'FanLight', dpFanDirection: 3 });
        instance._registerCharacteristics({});
        expect(instance.dpFanDirection).toBe('3');
    });

    test('defaults to DP 63 when unset', () => {
        const { instance } = makeInstance(SimpleFanLightAccessory, {}, { type: 'FanLight' });
        instance._registerCharacteristics({});
        expect(instance.dpFanDirection).toBe('63');
    });
});

// ---------------------------------------------------------------------------
// convertColorTempFromTuyaToHomeKit — default range, inverted (issue #44)
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory.convertColorTempFromTuyaToHomeKit (default range)', () => {
    test('Tuya 0 (warmest) maps to the warm mired end (370)', () => {
        const { instance } = makeFanLight();
        expect(instance.convertColorTempFromTuyaToHomeKit(0)).toBe(370);
    });

    test('Tuya 1000 (coolest) maps to the cool mired end (154)', () => {
        const { instance } = makeFanLight();
        expect(instance.convertColorTempFromTuyaToHomeKit(1000)).toBe(154);
    });

    test('Tuya midpoint maps to the mired midpoint', () => {
        const { instance } = makeFanLight();
        // 370 - 500*(370-154)/1000 = 262
        expect(instance.convertColorTempFromTuyaToHomeKit(500)).toBe(262);
    });

    test('accepts Tuya values as strings', () => {
        const { instance } = makeFanLight();
        expect(instance.convertColorTempFromTuyaToHomeKit('0')).toBe(370);
        expect(instance.convertColorTempFromTuyaToHomeKit('1000')).toBe(154);
    });

    test('out-of-range / undefined Tuya values stay within bounds', () => {
        const { instance } = makeFanLight();
        expect(instance.convertColorTempFromTuyaToHomeKit(99999)).toBe(154);
        expect(instance.convertColorTempFromTuyaToHomeKit(-5)).toBe(370);
        const undef = instance.convertColorTempFromTuyaToHomeKit(undefined);
        expect(Number.isFinite(undef)).toBe(true);
        expect(undef).toBeGreaterThanOrEqual(154);
        expect(undef).toBeLessThanOrEqual(370);
    });
});

// ---------------------------------------------------------------------------
// convertColorTempFromHomeKitToTuya — default range, inverted (issue #44)
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory.convertColorTempFromHomeKitToTuya (default range)', () => {
    test('warm mired end (370) maps to Tuya 0 (warmest)', () => {
        const { instance } = makeFanLight();
        expect(instance.convertColorTempFromHomeKitToTuya(370)).toBe(0);
    });

    test('cool mired end (154) maps to Tuya 1000 (coolest)', () => {
        const { instance } = makeFanLight();
        expect(instance.convertColorTempFromHomeKitToTuya(154)).toBe(1000);
    });

    test("Apple's warm preset (~370 mired) lands warm, not neutral (issue #44 regression)", () => {
        const { instance } = makeFanLight();
        // The old code produced 313 for the warm preset; it must now be the warm extreme.
        expect(instance.convertColorTempFromHomeKitToTuya(370)).toBeLessThan(100);
    });

    test('cool input (low mired) produces a high Tuya value, warm input (high mired) a low one', () => {
        const { instance } = makeFanLight();
        const cool = instance.convertColorTempFromHomeKitToTuya(154);
        const warm = instance.convertColorTempFromHomeKitToTuya(370);
        expect(cool).toBeGreaterThan(warm);
    });

    test('values outside the configured range are clamped before mapping', () => {
        const { instance } = makeFanLight();
        expect(instance.convertColorTempFromHomeKitToTuya(500)).toBe(0);    // clamped to 370 -> warm
        expect(instance.convertColorTempFromHomeKitToTuya(140)).toBe(1000); // clamped to 154 -> cool
    });
});

// ---------------------------------------------------------------------------
// Configurable range via minWhiteColor / maxWhiteColor (issue #44)
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory color temperature with a configured range', () => {
    test('honours a custom 140..500 mired range', () => {
        const { instance } = makeFanLight({}, { minWhiteColor: 140, maxWhiteColor: 500 });
        expect(instance.convertColorTempFromHomeKitToTuya(500)).toBe(0);     // warm end
        expect(instance.convertColorTempFromHomeKitToTuya(140)).toBe(1000);  // cool end
        expect(instance.convertColorTempFromTuyaToHomeKit(0)).toBe(500);
        expect(instance.convertColorTempFromTuyaToHomeKit(1000)).toBe(140);
    });

    test('string config values are coerced to numbers', () => {
        const { instance } = makeFanLight({}, { minWhiteColor: '154', maxWhiteColor: '370' });
        expect(instance.convertColorTempFromHomeKitToTuya(370)).toBe(0);
        expect(instance.convertColorTempFromTuyaToHomeKit(1000)).toBe(154);
    });
});

// ---------------------------------------------------------------------------
// scaleWhiteColor / invertColorTemp (e.g. PRISM+ Oasis: 0..100, 0 = coolest)
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory color temperature with scaleWhiteColor / invertColorTemp', () => {
    test('scaleWhiteColor maps the whole mired range onto a 0..100 DP', () => {
        const { instance } = makeFanLight({}, { scaleWhiteColor: 100 });
        expect(instance.convertColorTempFromTuyaToHomeKit(0)).toBe(370);
        expect(instance.convertColorTempFromTuyaToHomeKit(100)).toBe(154);
        expect(instance.convertColorTempFromTuyaToHomeKit(50)).toBe(262);
        expect(instance.convertColorTempFromHomeKitToTuya(370)).toBe(0);
        expect(instance.convertColorTempFromHomeKitToTuya(154)).toBe(100);
    });

    test('scaleWhiteColor clamps Tuya values above the configured scale', () => {
        const { instance } = makeFanLight({}, { scaleWhiteColor: 100 });
        expect(instance.convertColorTempFromTuyaToHomeKit(1000)).toBe(154);
    });

    test('invertColorTemp treats Tuya 0 as the coolest end', () => {
        const { instance } = makeFanLight({}, { scaleWhiteColor: 100, invertColorTemp: true });
        expect(instance.convertColorTempFromTuyaToHomeKit(0)).toBe(154);
        expect(instance.convertColorTempFromTuyaToHomeKit(100)).toBe(370);
        expect(instance.convertColorTempFromHomeKitToTuya(154)).toBe(0);
        expect(instance.convertColorTempFromHomeKitToTuya(370)).toBe(100);
    });

    test('invertColorTemp works on the default 0..1000 scale and accepts string booleans', () => {
        const { instance } = makeFanLight({}, { invertColorTemp: 'true' });
        expect(instance.convertColorTempFromTuyaToHomeKit(0)).toBe(154);
        expect(instance.convertColorTempFromHomeKitToTuya(370)).toBe(1000);
    });

    test('HomeKit -> Tuya -> HomeKit stays within the rounding of a 0..100 inverted scale', () => {
        const { instance } = makeFanLight({}, { scaleWhiteColor: 100, invertColorTemp: true });
        for (let hk = 154; hk <= 370; hk += 1) {
            const back = instance.convertColorTempFromTuyaToHomeKit(instance.convertColorTempFromHomeKitToTuya(hk));
            // One Tuya step is (370-154)/100 ≈ 2.2 mired, so rounding can move it by about half of that.
            expect(Math.abs(back - hk)).toBeLessThanOrEqual(2);
        }
    });

    test('setColorTemp writes the scaled, inverted value', () => {
        const { instance, device } = makeFanLight({ '23': 50 }, { scaleWhiteColor: 100, invertColorTemp: true, useStrings: false });
        instance.setColorTemp(370); // warm preset -> 100 on an inverted 0..100 DP
        expect(device.update).toHaveBeenCalledWith({ '23': 100 });
    });
});

// ---------------------------------------------------------------------------
// Round-trip stability
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory color temperature round-trips', () => {
    test('HomeKit -> Tuya -> HomeKit is stable across the default range', () => {
        const { instance } = makeFanLight();
        for (let hk = 154; hk <= 370; hk += 1) {
            const tuya = instance.convertColorTempFromHomeKitToTuya(hk);
            const back = instance.convertColorTempFromTuyaToHomeKit(tuya);
            // Allow ±1 mired for rounding through the 0..1000 integer scale.
            expect(Math.abs(back - hk)).toBeLessThanOrEqual(1);
        }
    });
});

// ---------------------------------------------------------------------------
// getColorTemp / setColorTemp integration
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory.getColorTemp / setColorTemp', () => {
    test('getColorTemp reads and converts the Tuya DP', () => {
        const { instance } = makeFanLight({ '23': 0 });
        expect(instance.getColorTemp()).toBe(370); // Tuya 0 -> warm
    });

    test('setColorTemp writes the inverted, range-mapped Tuya value as a string', () => {
        const { instance, device } = makeFanLight({ '23': 500 });
        instance.setColorTemp(370); // warm preset -> Tuya 0
        expect(device.update).toHaveBeenCalledWith({ '23': '0' });
    });

    test('setColorTemp writes a numeric value when useStrings is false', () => {
        const { instance, device } = makeFanLight({ '23': 500 }, { useStrings: false });
        instance.setColorTemp(154); // cool end -> Tuya 1000
        expect(device.update).toHaveBeenCalledWith({ '23': 1000 });
    });

    test('setColorTemp rejects (No Response) and writes nothing when disconnected', async () => {
        const { instance, device } = makeFanLight({ '23': 500 });
        device.connected = false;
        await expect(instance.setColorTemp(370)).rejects.toBeInstanceOf(HAP.HapStatusError);
        expect(device.update).not.toHaveBeenCalled();
    });

});

// ---------------------------------------------------------------------------
// useStringsFan / useStringsLight override useStrings per side, and inherit it
// when unset so configs written before the split keep their old behaviour.
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — useStringsFan / useStringsLight', () => {
    test('both sides inherit useStrings: false when neither override is set', () => {
        const fan = makeFanLight({ '60': false, '62': 1 }, { useStrings: false });
        fan.instance.setSpeed(100);
        expect(fan.device.update).toHaveBeenCalledWith({ '60': true, '62': 6 });

        const light = makeFanLight({ '22': 500, '23': 500 }, { useStrings: false });
        light.instance.setBrightness(100);
        light.instance.setColorTemp(154);
        expect(payloads(light.device)).toEqual([{ '22': 1000 }, { '23': 1000 }]);
    });

    test('both sides inherit the useStrings default (strings) when nothing is set', () => {
        const fan = makeFanLight({ '60': false, '62': 1 });
        fan.instance.setSpeed(100);
        expect(fan.device.update).toHaveBeenCalledWith({ '60': true, '62': '6' });

        const light = makeFanLight({ '22': 500, '23': 500 });
        light.instance.setBrightness(100);
        light.instance.setColorTemp(154);
        expect(payloads(light.device)).toEqual([{ '22': '1000' }, { '23': '1000' }]);
    });

    test('useStringsFan overrides the fan only, leaving the light on useStrings', () => {
        const { instance, device } = makeFanLight(
            { '60': false, '62': 1, '22': 500, '23': 500 },
            { useStrings: true, useStringsFan: false }
        );
        instance.setSpeed(100);
        instance.setBrightness(100);
        instance.setColorTemp(154);
        expect(payloads(device)).toEqual([{ '60': true, '62': 6 }, { '22': '1000' }, { '23': '1000' }]);
    });

    test('useStringsLight overrides the light only, leaving the fan on useStrings', () => {
        const { instance, device } = makeFanLight(
            { '60': false, '62': 1, '22': 500, '23': 500 },
            { useStrings: false, useStringsLight: true }
        );
        instance.setSpeed(100);
        instance.setBrightness(100);
        instance.setColorTemp(154);
        expect(payloads(device)).toEqual([{ '60': true, '62': 6 }, { '22': '1000' }, { '23': '1000' }]);
    });

    test('accepts the string form of the overrides, as hand-written configs produce', () => {
        const { instance, device } = makeFanLight(
            { '60': false, '62': 1, '23': 500 },
            { useStrings: 'true', useStringsFan: 'false', useStringsLight: 'true' }
        );
        instance.setSpeed(100);
        instance.setColorTemp(154);
        expect(payloads(device)).toEqual([{ '60': true, '62': 6 }, { '23': '1000' }]);
    });

    test('setFanOn from off applies useStringsFan to the default speed', () => {
        const { instance, device } = makeFanLight({ '60': false, '62': 1 }, { useStrings: true, useStringsFan: false });
        instance.setFanOn(true);
        expect(device.update).toHaveBeenCalledWith({ '60': true, '62': 1 });
    });
});


describe('SimpleFanLightAccessory brightness conversion', () => {
    test('defaults to the 10-1000 Tuya range', () => {
        const { instance } = makeFanLight();
        expect(instance.convertBrightnessFromHomeKitToTuya(0)).toBe(10);
        expect(instance.convertBrightnessFromHomeKitToTuya(100)).toBe(1000);
        expect(instance.convertBrightnessFromTuyaToHomeKit(10)).toBe(0);
        expect(instance.convertBrightnessFromTuyaToHomeKit(1000)).toBe(100);
    });

    test('honours a configured 0-100 range', () => {
        const { instance } = makeFanLight({}, { brightnessMin: 0, brightnessMax: 100 });
        expect(instance.convertBrightnessFromHomeKitToTuya(50)).toBe(50);
        expect(instance.convertBrightnessFromHomeKitToTuya(100)).toBe(100);
        expect(instance.convertBrightnessFromTuyaToHomeKit(100)).toBe(100);
        expect(instance.convertBrightnessFromTuyaToHomeKit(50)).toBe(50);
    });

    test('round-trips through a custom range', () => {
        const { instance } = makeFanLight({}, { brightnessMin: 1, brightnessMax: 255 });
        for (const pct of [0, 25, 50, 75, 100]) {
            const tuya = instance.convertBrightnessFromHomeKitToTuya(pct);
            expect(Math.abs(instance.convertBrightnessFromTuyaToHomeKit(tuya) - pct)).toBeLessThanOrEqual(1);
        }
    });
});

// ---------------------------------------------------------------------------
// Default fanCurrentSpeed tracking & ignored legacy dpColorTemperature key
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — default speed memory and dpColorTemp', () => {
    test('restores the speed set in HomeKit after the fan is turned off by the device', () => {
        const initialState = { '60': false, '62': '1' };
        const { instance, device } = makeInstance(SimpleFanLightAccessory, initialState, { type: 'FanLight' });
        instance._registerCharacteristics(initialState);
        const onChange = device.on.mock.calls.find(c => c[0] === 'change')[1];

        // 1. Speed set in HomeKit (83% -> speed 5 of 6)
        instance.setSpeed(83);
        expect(device.update).toHaveBeenCalledWith({ '60': true, '62': '5' });

        // 2. Fan turned off externally (remote / Tuya app)
        device.state['60'] = false;
        device.state['62'] = '5';
        onChange({ '60': false }, device.state);

        // 3. Turning back on in HomeKit with default options restores speed 5, not fanDefaultSpeed (1)
        device.update.mockClear();
        instance.setFanOn(true);
        expect(device.update).toHaveBeenCalledWith({ '60': true, '62': '5' });
    });

    test('ignores legacy dpColorTemperature so stale schema values stay unused', () => {
        const { instance } = makeInstance(SimpleFanLightAccessory, {}, { type: 'FanLight', dpColorTemperature: 19 });
        instance._registerCharacteristics({});
        expect(instance.dpColorTemp).toBe('23');
    });
});

// ---------------------------------------------------------------------------
// Discrete brightness steps (e.g. Ventair Skyfan DC DP 16: 1..5 -> 20%..100%)
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — discrete brightnessSteps', () => {
    function makeSteppedLight(state = {}, context = {}) {
        const result = makeInstance(SimpleFanLightAccessory, state, {
            type: 'FanLight',
            dpLightOn: 15,
            dpBrightness: 16,
            brightnessSteps: 5,
            useStrings: false,
            ...context
        });
        result.instance._registerCharacteristics(state);
        return result;
    }

    test('maps levels 1..5 cleanly to 20%..100% and back', () => {
        const { instance } = makeSteppedLight({ '15': true, '16': 1 });
        expect(instance.convertBrightnessFromTuyaToHomeKit(1)).toBe(20);
        expect(instance.convertBrightnessFromTuyaToHomeKit(2)).toBe(40);
        expect(instance.convertBrightnessFromTuyaToHomeKit(3)).toBe(60);
        expect(instance.convertBrightnessFromTuyaToHomeKit(4)).toBe(80);
        expect(instance.convertBrightnessFromTuyaToHomeKit(5)).toBe(100);

        expect(instance.convertBrightnessFromHomeKitToTuya(20)).toBe(1);
        expect(instance.convertBrightnessFromHomeKitToTuya(40)).toBe(2);
        expect(instance.convertBrightnessFromHomeKitToTuya(60)).toBe(3);
        expect(instance.convertBrightnessFromHomeKitToTuya(80)).toBe(4);
        expect(instance.convertBrightnessFromHomeKitToTuya(100)).toBe(5);
    });

    test('setBrightness writes integer step and turns light off at 0%', () => {
        const { instance, device } = makeSteppedLight({ '15': true, '16': 1 });

        instance.setBrightness(60);
        expect(device.update).toHaveBeenCalledWith({ '16': 3 });

        device.update.mockClear();
        instance.setBrightness(0);
        expect(device.update).toHaveBeenCalledWith({ '15': false });
    });

    test.each([
        [2, 50],
        [4, 25],
        [5, 20],
        [10, 10],
        [3, 1],
        [6, 1],
        [7, 1],
    ])('uses an integer minStep (%i steps -> minStep %i)', (brightnessSteps, expectedStep) => {
        const { makeMockCharacteristic, makeMockService } = require('./support/mocks');
        const { instance, accessory } = makeInstance(SimpleFanLightAccessory, {}, {
            type: 'FanLight',
            brightnessSteps,
        });
        const lightSvc = makeMockService(HAP.Service.Lightbulb.UUID);
        const brightnessChar = makeMockCharacteristic();
        lightSvc.getCharacteristic = jest.fn().mockImplementation(c =>
            c === HAP.Characteristic.Brightness ? brightnessChar : makeMockCharacteristic()
        );
        accessory.getService = jest.fn().mockImplementation(svc =>
            svc === HAP.Service.Lightbulb ? lightSvc : accessory._mockService
        );

        instance._registerCharacteristics({});

        expect(brightnessChar.setProps).toHaveBeenCalledWith({
            minValue: 0,
            maxValue: 100,
            minStep: expectedStep,
        });
    });
});

// ---------------------------------------------------------------------------
// Discrete enum colour temperature (e.g. Ventair Skyfan DC DP 19)
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — enum colorTempValues', () => {
    function makeEnumCct(state = {}, context = {}) {
        const result = makeInstance(SimpleFanLightAccessory, state, {
            type: 'FanLight',
            dpColorTemp: 19,
            colorTempValues: ['Warmwhite', 'Naturalwhite', 'Coolwhite'],
            useStrings: false,
            ...context
        });
        result.instance._registerCharacteristics(state);
        return result;
    }

    test('maps enum strings to warm/neutral/cool mireds and back', () => {
        const { instance } = makeEnumCct({ '19': 'Naturalwhite' });

        expect(instance.convertColorTempFromTuyaToHomeKit('Warmwhite')).toBe(370);
        expect(instance.convertColorTempFromTuyaToHomeKit('Naturalwhite')).toBe(262);
        expect(instance.convertColorTempFromTuyaToHomeKit('Coolwhite')).toBe(154);

        expect(instance.convertColorTempFromHomeKitToTuya(370)).toBe('Warmwhite');
        expect(instance.convertColorTempFromHomeKitToTuya(333)).toBe('Warmwhite');
        expect(instance.convertColorTempFromHomeKitToTuya(262)).toBe('Naturalwhite');
        expect(instance.convertColorTempFromHomeKitToTuya(154)).toBe('Coolwhite');
        expect(instance.convertColorTempFromHomeKitToTuya(180)).toBe('Coolwhite');
    });

    test('accepts comma-separated string config and writes enum directly', () => {
        const { instance, device } = makeEnumCct(
            { '19': 'Naturalwhite' },
            { colorTempValues: 'Warmwhite, Naturalwhite, Coolwhite' }
        );

        instance.setColorTemp(370);
        expect(device.update).toHaveBeenCalledWith({ '19': 'Warmwhite' });

        device.state['19'] = 'Warmwhite';
        instance.setColorTemp(154);
        expect(device.update).toHaveBeenCalledWith({ '19': 'Coolwhite' });
    });

    test('handles unknown or case-variant Tuya values safely', () => {
        const { instance } = makeEnumCct({ '19': 'warmwhite' });
        expect(instance.convertColorTempFromTuyaToHomeKit('warmwhite')).toBe(370);
        expect(instance.convertColorTempFromTuyaToHomeKit('unexpected')).toBe(262);
    });
});

// ---------------------------------------------------------------------------
// useMultiState: false — independent power and speed writes (no slider race)
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — useMultiState: false', () => {
    function makeIndependentFan(state = {}, context = {}) {
        const result = makeInstance(SimpleFanLightAccessory, state, {
            type: 'FanLight',
            dpFanOn: 1,
            dpRotationSpeed: 3,
            dpFanMode: 2,
            maxSpeed: 5,
            useStrings: false,
            useMultiState: false,
            ...context
        });
        result.instance._registerCharacteristics(state);
        return result;
    }

    test('setFanOn(true) only writes the power DP without resetting speed', () => {
        const { instance, device } = makeIndependentFan({ '1': false, '2': 'Normal', '3': 4 });

        instance.setFanOn(true);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('setSpeed(0) turns the fan off without touching the speed DP', () => {
        const { instance, device } = makeIndependentFan({ '1': true, '2': 'Normal', '3': 4 });

        instance.setSpeed(0);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': false });
    });

    test('setSpeed(>0) wakes fan if off and returns to Normal from ECO/Sleep', () => {
        const { instance, device } = makeIndependentFan({ '1': false, '2': 'Sleep', '3': 2 });

        instance.setSpeed(80); // speed 4

        expect(payloads(device)).toEqual([
            { '1': true },
            { '2': 'Normal' },
            { '3': 4 }
        ]);
    });

    test('setSpeed(>0) while running in Normal only writes the speed DP', () => {
        const { instance, device } = makeIndependentFan({ '1': true, '2': 'Normal', '3': 2 });

        instance.setSpeed(100); // speed 5

        expect(payloads(device)).toEqual([{ '3': 5 }]);
    });
});

// ---------------------------------------------------------------------------
// Fan mode switches (e.g. Ventair Skyfan DC DP 2: Normal / ECO / Sleep)
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — fan mode switches (dpFanMode)', () => {
    function makeModeFan(state = {}, context = {}) {
        const result = makeInstance(SimpleFanLightAccessory, state, {
            type: 'FanLight',
            dpFanOn: 1,
            dpFanMode: 2,
            dpRotationSpeed: 3,
            maxSpeed: 5,
            useStrings: false,
            useMultiState: false,
            ...context
        });
        result.instance._registerCharacteristics(state);
        return result;
    }

    test('mode switches read false when the fan is off even if DP 2 persists Sleep', () => {
        const { instance } = makeModeFan({ '1': false, '2': 'Sleep', '3': 3 });
        expect(instance.getFanMode('Sleep')).toBe(false);
        expect(instance.getFanMode('ECO')).toBe(false);

        instance.device.state['1'] = true;
        expect(instance.getFanMode('Sleep')).toBe(true);
        expect(instance.getFanMode('ECO')).toBe(false);
    });

    test('turning on a mode switch wakes the fan if off and sets DP 2', () => {
        const { instance, device } = makeModeFan({ '1': false, '2': 'Normal', '3': 3 });

        instance.setFanMode('ECO', true);

        expect(payloads(device)).toEqual([{ '1': true }, { '2': 'ECO' }]);
    });

    test('turning off the active mode reverts to Normal, but turning off an inactive mode is a no-op', () => {
        const { instance, device } = makeModeFan({ '1': true, '2': 'Sleep', '3': 3 });

        instance.setFanMode('ECO', false);
        expect(device.update).not.toHaveBeenCalled();

        instance.setFanMode('Sleep', false);
        expect(device.update).toHaveBeenCalledWith({ '2': 'Normal' });
    });

    test('turning off an inactive mode rejects with No Response when disconnected', () => {
        const { instance, device } = makeModeFan({ '1': true, '2': 'Sleep', '3': 3 });
        device.connected = false;
        expect(() => instance.setFanMode('ECO', false)).toThrow(HAP.HapStatusError);
    });

    test('registers mode switch services and cleans up stale ones', () => {
        const { instance, accessory } = makeInstance(SimpleFanLightAccessory, {}, {
            type: 'FanLight',
            name: 'Skyfan DC',
            dpFanMode: 2,
            fanModes: ['ECO', 'Sleep']
        });
        const baseService = accessory._mockService;
        accessory.getService = jest.fn().mockImplementation(svc =>
            svc === HAP.Service.ServiceLabel ? null : baseService
        );
        const staleService = { UUID: HAP.Service.Switch.UUID, subtype: 'mode-old' };
        accessory.services = [staleService];

        instance._registerCharacteristics({});

        expect(accessory.removeService).toHaveBeenCalledWith(staleService);
        expect(accessory.addService).toHaveBeenCalledWith(HAP.Service.Switch, 'Skyfan DC ECO Mode', 'mode-eco');
        expect(accessory.addService).toHaveBeenCalledWith(HAP.Service.Switch, 'Skyfan DC Sleep Mode', 'mode-sleep');
        expect(accessory.addService).toHaveBeenCalledWith(HAP.Service.ServiceLabel, 'Skyfan DC');
    });
});

// ---------------------------------------------------------------------------
// End-to-end Ventair Skyfan DC (decomin-3 ceilingfan) change-event sync test
// ---------------------------------------------------------------------------
describe('SimpleFanLightAccessory — Skyfan DC live state updates', () => {
    test('syncs fan, speed, direction, mode, light, stepped brightness, and enum CCT on device change', () => {
        const { makeMockService, makeMockCharacteristic } = require('./support/mocks');
        const initialState = {
            '1': false, '2': 'Normal', '3': 1, '8': 'forward',
            '15': false, '16': 1, '19': 'Warmwhite'
        };
        const { instance, accessory, device } = makeInstance(SimpleFanLightAccessory, initialState, {
            type: 'FanLight',
            name: 'Skyfan DC',
            dpFanOn: 1,
            dpFanMode: 2,
            dpRotationSpeed: 3,
            dpFanDirection: 8,
            dpLightOn: 15,
            dpBrightness: 16,
            dpColorTemp: 19,
            maxSpeed: 5,
            brightnessSteps: 5,
            colorTempValues: ['Warmwhite', 'Naturalwhite', 'Coolwhite'],
            fanModes: ['ECO', 'Sleep'],
            useStrings: false,
            useMultiState: false
        });

        const servicesByKey = new Map();
        const getOrCreate = (key) => {
            if (!servicesByKey.has(key)) {
                const svc = makeMockService(key);
                const chars = new Map();
                svc.getCharacteristic = jest.fn().mockImplementation((c) => {
                    const id = c.UUID || String(c);
                    if (!chars.has(id)) {
                        chars.set(id, makeMockCharacteristic());
                    }
                    return chars.get(id);
                });
                servicesByKey.set(key, svc);
            }
            return servicesByKey.get(key);
        };
        accessory.getService = jest.fn().mockImplementation((svcType) => getOrCreate(svcType.UUID));
        accessory.addService = jest.fn().mockImplementation((svcType, _name, subtype) => getOrCreate(svcType.UUID + ':' + subtype));
        accessory.getServiceById = jest.fn().mockImplementation((svcType, subtype) => servicesByKey.get(svcType.UUID + ':' + subtype) || null);

        instance._registerCharacteristics(initialState);

        const changeCall = device.on.mock.calls.find(c => c[0] === 'change');
        expect(changeCall).not.toBe(undefined);
        const onChange = changeCall[1];

        const nextState = {
            '1': true, '2': 'Sleep', '3': 4, '8': 'reverse',
            '15': true, '16': 3, '19': 'Coolwhite'
        };
        onChange(nextState, nextState);

        const fanSvc = getOrCreate(HAP.Service.Fan.UUID);
        const lightSvc = getOrCreate(HAP.Service.Lightbulb.UUID);
        const sleepSvc = getOrCreate(HAP.Service.Switch.UUID + ':mode-sleep');
        const ecoSvc = getOrCreate(HAP.Service.Switch.UUID + ':mode-eco');

        expect(fanSvc.getCharacteristic(HAP.Characteristic.On).value).toBe(true);
        expect(fanSvc.getCharacteristic(HAP.Characteristic.RotationSpeed).value).toBe(80);
        expect(fanSvc.getCharacteristic(HAP.Characteristic.RotationDirection).value).toBe(HAP.Characteristic.RotationDirection.COUNTER_CLOCKWISE);
        expect(lightSvc.getCharacteristic(HAP.Characteristic.On).value).toBe(true);
        expect(lightSvc.getCharacteristic(HAP.Characteristic.Brightness).value).toBe(60);
        expect(lightSvc.getCharacteristic(HAP.Characteristic.ColorTemperature).value).toBe(154);
        expect(sleepSvc.getCharacteristic(HAP.Characteristic.On).value).toBe(true);
        expect(ecoSvc.getCharacteristic(HAP.Characteristic.On).value).toBe(false);

        expect(ecoSvc.addOptionalCharacteristic).toHaveBeenCalledWith(HAP.Characteristic.ServiceLabelIndex);
        expect(ecoSvc.addOptionalCharacteristic).toHaveBeenCalledWith(HAP.Characteristic.ConfiguredName);
        expect(sleepSvc.addOptionalCharacteristic).toHaveBeenCalledWith(HAP.Characteristic.ServiceLabelIndex);
        expect(sleepSvc.addOptionalCharacteristic).toHaveBeenCalledWith(HAP.Characteristic.ConfiguredName);
        expect(ecoSvc.getCharacteristic(HAP.Characteristic.ConfiguredName).value).toBe('ECO Mode');
        expect(sleepSvc.getCharacteristic(HAP.Characteristic.ConfiguredName).value).toBe('Sleep Mode');
        expect(ecoSvc.getCharacteristic(HAP.Characteristic.ServiceLabelIndex).value).toBe(1);
        expect(sleepSvc.getCharacteristic(HAP.Characteristic.ServiceLabelIndex).value).toBe(2);

        const offState = { ...nextState, '1': false };
        onChange({ '1': false }, offState);
        expect(sleepSvc.getCharacteristic(HAP.Characteristic.On).value).toBe(false);
    });

    test('reconciles and persists removal of stale mode switches on cached accessory startup', () => {
        const { makeMockPlatform, makeMockAccessory, makeMockDevice } = require('./support/mocks');
        const platform = makeMockPlatform();
        platform.api.updatePlatformAccessories = jest.fn();
        const accessory = makeMockAccessory();
        const staleMode = { UUID: HAP.Service.Switch.UUID, subtype: 'mode-sleep' };
        accessory.services = [staleMode];
        const device = makeMockDevice({}, {
            type: 'FanLight',
            name: 'Skyfan DC'
        });

        new SimpleFanLightAccessory(platform, accessory, device, false);

        expect(accessory.removeService).toHaveBeenCalledWith(staleMode);
        expect(platform.api.updatePlatformAccessories).toHaveBeenCalledWith([accessory]);
    });
});
