'use strict';

const AirPurifierAccessory = require('../lib/AirPurifierAccessory');
const { HAP, makeInstance } = require('./support/mocks');

const { TargetAirPurifierState: TAPS } = HAP.Characteristic;

describe('AirPurifierAccessory rotation speed without noRotationSpeed', () => {
    test('reading the speed of a running purifier does not throw', () => {
        const { instance } = makeInstance(AirPurifierAccessory);
        expect(() => instance._getRotationSpeed({1: true, 4: 40})).not.toThrow();
        expect(instance._getRotationSpeed({1: true, 4: 40})).toBe(40);
    });

    test('passes 0-100 values through in both directions', () => {
        const { instance } = makeInstance(AirPurifierAccessory);
        expect(instance.convertRotationSpeedFromHomeKitToTuya(55)).toBe(55);
        expect(instance.convertRotationSpeedFromTuyaToHomeKit(55)).toBe(55);
    });

    test('clamps and defaults unexpected device values', () => {
        const { instance } = makeInstance(AirPurifierAccessory);
        expect(instance.convertRotationSpeedFromTuyaToHomeKit(250)).toBe(100);
        expect(instance.convertRotationSpeedFromTuyaToHomeKit('auto')).toBe(0);
        expect(instance.convertRotationSpeedFromTuyaToHomeKit(undefined)).toBe(0);
    });

    test('a stopped purifier reports 0', () => {
        const { instance } = makeInstance(AirPurifierAccessory);
        expect(instance._getRotationSpeed({1: false, 4: 40})).toBe(0);
    });
});

describe('AirPurifierAccessory rotation speed with noRotationSpeed', () => {
    test('maps the slider onto the configured steps', () => {
        const { instance } = makeInstance(AirPurifierAccessory, {}, { noRotationSpeed: true, fanSpeedSteps: 3 });
        expect(instance.convertRotationSpeedFromHomeKitToTuya(100)).toBe(2);
        expect(instance.convertRotationSpeedFromTuyaToHomeKit(2)).toBe('68');
    });
});

describe('AirPurifierAccessory._getTargetAirPurifierState', () => {
    test('maps auto and manual modes', () => {
        const { instance } = makeInstance(AirPurifierAccessory);
        expect(instance._getTargetAirPurifierState('auto')).toBe(TAPS.AUTO);
        expect(instance._getTargetAirPurifierState('Manual')).toBe(TAPS.MANUAL);
    });

    test('treats an unknown mode as manual instead of an out-of-range value', () => {
        const { instance, platform } = makeInstance(AirPurifierAccessory);
        expect(instance._getTargetAirPurifierState('1F')).toBe(TAPS.MANUAL);
        expect(platform.log.warn).not.toHaveBeenCalled();
    });
});
