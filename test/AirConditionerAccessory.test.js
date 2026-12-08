'use strict';

const AirConditionerAccessory = require('../lib/AirConditionerAccessory');
const { makeInstance, HAP } = require('./support/mocks');

const { TargetHeaterCoolerState, CurrentHeaterCoolerState, SwingMode } = HAP.Characteristic;

function makeAC(state = {}, context = {}) {
    const result = makeInstance(AirConditionerAccessory, state, { type: 'AirConditioner', ...context });
    const { instance } = result;

    instance.dpActive = '1';
    instance.dpMode = '4';
    instance.dpSwingMode = instance._getCustomDP(context.dpSwingMode) || '104';
    return result;
}

// ---------------------------------------------------------------------------
// cmdCool / cmdHeat / cmdAuto — the raw values of the mode DP
// ---------------------------------------------------------------------------
describe('AirConditionerAccessory mode values', () => {
    test('default to COOL, HEAT and AUTO', () => {
        const { instance } = makeAC();
        expect(instance.cmdCool).toBe('COOL');
        expect(instance.cmdHeat).toBe('HEAT');
        expect(instance.cmdAuto).toBe('AUTO');
    });

    test('accept words', () => {
        const { instance } = makeAC({}, { cmdCool: 'cold', cmdHeat: 'hot', cmdAuto: 'auto' });
        expect(instance.cmdCool).toBe('cold');
        expect(instance.cmdHeat).toBe('hot');
        expect(instance.cmdAuto).toBe('auto');
    });

    test('accept numbers', () => {
        const { instance } = makeAC({}, { cmdCool: '1', cmdHeat: '4', cmdAuto: '0' });
        expect(instance.cmdCool).toBe('1');
        expect(instance.cmdHeat).toBe('4');
        expect(instance.cmdAuto).toBe('0');
    });

    test.each(['cmdCool', 'cmdHeat', 'cmdAuto'])('reject anything else for %s', (option) => {
        expect(() => makeAC({}, { [option]: 'not valid' })).toThrow(`The ${option} doesn't appear to be valid`);
    });
});

// ---------------------------------------------------------------------------
// Numeric modes — e.g. "0" auto, "1" cool, "2" dry, "3" fan, "4" heat
// ---------------------------------------------------------------------------
describe('AirConditionerAccessory numeric modes', () => {
    const numericModes = { cmdCool: '1', cmdHeat: '4', cmdAuto: '0' };

    test('are read as the matching target state', () => {
        const { instance } = makeAC({}, numericModes);
        expect(instance._getTargetHeaterCoolerState('0')).toBe(TargetHeaterCoolerState.AUTO);
        expect(instance._getTargetHeaterCoolerState('1')).toBe(TargetHeaterCoolerState.COOL);
        expect(instance._getTargetHeaterCoolerState('4')).toBe(TargetHeaterCoolerState.HEAT);
    });

    test('are read as the matching current state', () => {
        const { instance } = makeAC({}, numericModes);
        expect(instance._getCurrentHeaterCoolerState({ '1': true, '4': '1' })).toBe(CurrentHeaterCoolerState.COOLING);
        expect(instance._getCurrentHeaterCoolerState({ '1': true, '4': '4' })).toBe(CurrentHeaterCoolerState.HEATING);
        expect(instance._getCurrentHeaterCoolerState({ '1': true, '4': '2' })).toBe(CurrentHeaterCoolerState.IDLE);
        expect(instance._getCurrentHeaterCoolerState({ '1': false, '4': '1' })).toBe(CurrentHeaterCoolerState.INACTIVE);
    });

    test.each([['COOL', '1'], ['HEAT', '4'], ['AUTO', '0']])('%s writes "%s"', (target, mode) => {
        const { instance, device } = makeAC({ '1': false, '4': '2' }, numericModes);
        instance.setTargetHeaterCoolerState(TargetHeaterCoolerState[target]);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '4': mode });
    });
});

// ---------------------------------------------------------------------------
// Swing — a boolean DP unless on/off values are configured
// ---------------------------------------------------------------------------
describe('AirConditionerAccessory boolean swing', () => {
    test('reads booleans', () => {
        const { instance } = makeAC();
        expect(instance._getSwingMode(true)).toBe(SwingMode.SWING_ENABLED);
        expect(instance._getSwingMode(false)).toBe(SwingMode.SWING_DISABLED);
        expect(instance._getSwingMode(undefined)).toBe(SwingMode.SWING_DISABLED);
    });

    test.each([
        ['unset', {}],
        ['empty', { swingOnValue: '', swingOffValue: '' }],
    ])('writes booleans when the on/off values are %s', (_, context) => {
        const { instance, device } = makeAC({ '104': null }, context);
        instance.setSwingMode(SwingMode.SWING_ENABLED);
        expect(device.update).toHaveBeenLastCalledWith({ '104': true });
        instance.setSwingMode(SwingMode.SWING_DISABLED);
        expect(device.update).toHaveBeenLastCalledWith({ '104': false });
    });

    test('noSwing ignores writes', () => {
        const { instance, device } = makeAC({ '104': false }, { noSwing: true });
        instance.setSwingMode(SwingMode.SWING_ENABLED);
        expect(device.update).not.toHaveBeenCalled();
    });
});

describe('AirConditionerAccessory swing on/off values', () => {
    const enumSwing = { dpSwingMode: 137, swingOnValue: '1', swingOffValue: '0' };

    test('the off value disables swing and any other value enables it', () => {
        const { instance } = makeAC({}, enumSwing);
        expect(instance._getSwingMode('0')).toBe(SwingMode.SWING_DISABLED);
        expect(instance._getSwingMode('1')).toBe(SwingMode.SWING_ENABLED);
        expect(instance._getSwingMode('2')).toBe(SwingMode.SWING_ENABLED);
        expect(instance._getSwingMode(undefined)).toBe(SwingMode.SWING_DISABLED);
    });

    test('setSwingMode writes the configured on value', () => {
        const { instance, device } = makeAC({ '137': '0' }, enumSwing);
        instance.setSwingMode(SwingMode.SWING_ENABLED);
        expect(device.update).toHaveBeenCalledWith({ '137': '1' });
    });

    test('setSwingMode writes the configured off value', () => {
        const { instance, device } = makeAC({ '137': '1' }, enumSwing);
        instance.setSwingMode(SwingMode.SWING_DISABLED);
        expect(device.update).toHaveBeenCalledWith({ '137': '0' });
    });
});
