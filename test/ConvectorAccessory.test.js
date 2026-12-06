'use strict';

const ConvectorAccessory = require('../lib/ConvectorAccessory');
const { makeInstance, HAP } = require('./support/mocks');

const { Active, CurrentHeaterCoolerState, TargetHeaterCoolerState, SwingMode } = HAP.Characteristic;

// The mock HeaterCooler service shares a single characteristic, so most tests
// wire the DP fields manually (mirroring what _registerCharacteristics does) and
// assert on the mapping helpers and the DP packets that go out. The registration
// tests at the bottom drive _registerCharacteristics itself.
function makeConvector(state = {}, context = {}) {
    const result = makeInstance(ConvectorAccessory, state, { type: 'Convector', ...context });
    const { instance } = result;

    instance.dpActive = '1';
    instance.dpRotationSpeed = '5';
    instance.dpSwing = instance._getCustomDP(context.dpSwing);
    instance.cmdLow = context.cmdLow || 'LOW';
    instance.cmdHigh = context.cmdHigh || 'HIGH';
    instance._configureLevels();
    instance.characteristicRotationSpeed = { value: 0, updateValue: jest.fn() };
    return result;
}

// A fan heater whose level DP is an enum of "1" (low heat), "2" (high heat),
// "auto" (thermostat-driven heat) and "off" (fan only).
const fanHeater = {
    fanSpeedValues: ['1', '2'],
    coolModeValue: 'off',
    autoModeValue: 'auto',
};

// ---------------------------------------------------------------------------
// Original cmdLow / cmdHigh slider — unchanged unless fanSpeedValues is set
// ---------------------------------------------------------------------------
describe('ConvectorAccessory cmdLow / cmdHigh slider', () => {
    test('maps the low and high commands to the slider ends', () => {
        const { instance } = makeConvector();
        expect(instance.convertRotationSpeedFromTuyaToHomeKit('LOW')).toBe(1);
        expect(instance.convertRotationSpeedFromTuyaToHomeKit('HIGH')).toBe(100);
        expect(instance.convertRotationSpeedFromHomeKitToTuya(20)).toBe('LOW');
        expect(instance.convertRotationSpeedFromHomeKitToTuya(80)).toBe('HIGH');
    });

    test('a level outside cmdLow / cmdHigh reads as 0 instead of undefined', () => {
        const { instance } = makeConvector();
        expect(instance.convertRotationSpeedFromTuyaToHomeKit('auto')).toBe(0);
    });

    test('heat is the only target state', () => {
        const { instance } = makeConvector();
        expect(instance._getValidTargetHeaterCoolerStates()).toEqual([TargetHeaterCoolerState.HEAT]);
        expect(instance._getTargetHeaterCoolerState('LOW')).toBe(TargetHeaterCoolerState.HEAT);
    });

    test('selecting heat only turns the device on', () => {
        const { instance, device } = makeConvector({ '1': false, '5': 'LOW' });
        instance.setTargetHeaterCoolerState(TargetHeaterCoolerState.HEAT);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });
});

// ---------------------------------------------------------------------------
// fanSpeedValues — every heat level spread evenly over the slider
// ---------------------------------------------------------------------------
describe('ConvectorAccessory fanSpeedValues', () => {
    test('spreads the levels evenly over the slider', () => {
        const { instance } = makeConvector({}, { fanSpeedValues: ['1', '2', '3'] });
        expect([1, 33, 34, 35, 66, 67, 68, 100].map(v => instance.convertRotationSpeedFromHomeKitToTuya(v)))
            .toEqual(['1', '1', '1', '2', '2', '2', '3', '3']);
        expect(['1', '2', '3'].map(v => instance.convertRotationSpeedFromTuyaToHomeKit(v))).toEqual([34, 67, 100]);
    });

    test('each level round-trips through its slider stop', () => {
        const { instance } = makeConvector({}, fanHeater);
        ['1', '2'].forEach(level => {
            expect(instance.convertRotationSpeedFromHomeKitToTuya(instance.convertRotationSpeedFromTuyaToHomeKit(level))).toBe(level);
        });
    });

    test('a level outside fanSpeedValues reads as 0', () => {
        const { instance } = makeConvector({}, fanHeater);
        expect(instance.convertRotationSpeedFromTuyaToHomeKit('auto')).toBe(0);
        expect(instance.convertRotationSpeedFromTuyaToHomeKit('off')).toBe(0);
    });

    test('accepts numeric values from the config', () => {
        const { instance } = makeConvector({}, { fanSpeedValues: [1, 2] });
        expect(instance.convertRotationSpeedFromHomeKitToTuya(100)).toBe('2');
        expect(instance.convertRotationSpeedFromTuyaToHomeKit(1)).toBe(50);
    });

    test('moving the slider writes the level and turns the device on', () => {
        const { instance, device } = makeConvector({ '1': false, '5': '2' }, fanHeater);
        instance.setRotationSpeed(30);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
        expect(device.update).toHaveBeenCalledWith({ '5': '1' });
    });

    test('writes even though the slider already showed that position', () => {
        // The device runs its Auto mode, so the slider reads 0; a stale slider
        // value must not stop the write.
        const { instance, device } = makeConvector({ '1': true, '5': 'auto' }, fanHeater);
        instance.characteristicRotationSpeed.value = 50;
        instance.setRotationSpeed(50);
        expect(device.update).toHaveBeenCalledWith({ '5': '1' });
    });

    test('does not write when the device already runs that level', () => {
        const { instance, device } = makeConvector({ '1': true, '5': '1' }, fanHeater);
        instance.setRotationSpeed(20);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('snaps the slider to the level stop', async () => {
        const { instance } = makeConvector({ '1': true, '5': '1' }, fanHeater);
        instance.setRotationSpeed(80);
        await new Promise(resolve => process.nextTick(resolve));
        expect(instance.characteristicRotationSpeed.updateValue).toHaveBeenCalledWith(100);
    });

    test('0 turns the device off', () => {
        const { instance, device } = makeConvector({ '1': true, '5': '2' }, fanHeater);
        instance.setRotationSpeed(0);
        expect(device.update).toHaveBeenCalledWith({ '1': false });
    });

    test('rejects (No Response) and writes nothing when disconnected', () => {
        const { instance, device } = makeConvector({ '1': true, '5': '2' }, fanHeater);
        device.connected = false;
        expect(() => instance.setRotationSpeed(30)).toThrow(HAP.HapStatusError);
        expect(device.update).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// coolModeValue / autoModeValue — HomeKit Cool / Auto modes on the level DP
// ---------------------------------------------------------------------------
describe('ConvectorAccessory Cool / Auto modes', () => {
    test('offers Auto, Heat and Cool only when configured', () => {
        expect(makeConvector({}, fanHeater).instance._getValidTargetHeaterCoolerStates())
            .toEqual([TargetHeaterCoolerState.AUTO, TargetHeaterCoolerState.HEAT, TargetHeaterCoolerState.COOL]);
        expect(makeConvector({}, { coolModeValue: 'off' }).instance._getValidTargetHeaterCoolerStates())
            .toEqual([TargetHeaterCoolerState.HEAT, TargetHeaterCoolerState.COOL]);
    });

    test('maps the level to the target state', () => {
        const { instance } = makeConvector({}, fanHeater);
        expect(instance._getTargetHeaterCoolerState('off')).toBe(TargetHeaterCoolerState.COOL);
        expect(instance._getTargetHeaterCoolerState('auto')).toBe(TargetHeaterCoolerState.AUTO);
        expect(instance._getTargetHeaterCoolerState('1')).toBe(TargetHeaterCoolerState.HEAT);
        expect(instance._getTargetHeaterCoolerState('2')).toBe(TargetHeaterCoolerState.HEAT);
    });

    test('reports cooling for the fan-only level and heating otherwise', () => {
        const { instance } = makeConvector({}, fanHeater);
        expect(instance._getCurrentHeaterCoolerState({ '1': true, '5': 'off' })).toBe(CurrentHeaterCoolerState.COOLING);
        expect(instance._getCurrentHeaterCoolerState({ '1': true, '5': 'auto' })).toBe(CurrentHeaterCoolerState.HEATING);
        expect(instance._getCurrentHeaterCoolerState({ '1': false, '5': 'off' })).toBe(CurrentHeaterCoolerState.INACTIVE);
    });

    test('selecting Cool writes the fan-only level', () => {
        const { instance, device } = makeConvector({ '1': true, '5': '2' }, fanHeater);
        instance.setTargetHeaterCoolerState(TargetHeaterCoolerState.COOL);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '5': 'off' });
    });

    test('selecting Auto writes the automatic level', () => {
        const { instance, device } = makeConvector({ '1': false, '5': '1' }, fanHeater);
        instance.setTargetHeaterCoolerState(TargetHeaterCoolerState.AUTO);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
        expect(device.update).toHaveBeenCalledWith({ '5': 'auto' });
    });

    test('selecting Heat from Cool or Auto writes the highest heat level by default', () => {
        const { instance, device } = makeConvector({ '1': true, '5': 'off' }, fanHeater);
        instance.setTargetHeaterCoolerState(TargetHeaterCoolerState.HEAT);
        expect(device.update).toHaveBeenCalledWith({ '5': '2' });
    });

    test('heatModeValue picks the heat level used when leaving Cool or Auto', () => {
        const { instance, device } = makeConvector({ '1': true, '5': 'auto' }, { ...fanHeater, heatModeValue: '1' });
        instance.setTargetHeaterCoolerState(TargetHeaterCoolerState.HEAT);
        expect(device.update).toHaveBeenCalledWith({ '5': '1' });
    });

    test('selecting Heat while heating keeps the current level', () => {
        const { instance, device } = makeConvector({ '1': false, '5': '1' }, fanHeater);
        instance.setTargetHeaterCoolerState(TargetHeaterCoolerState.HEAT);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('rejects (No Response) and writes nothing when disconnected', () => {
        const { instance, device } = makeConvector({ '1': true, '5': '2' }, fanHeater);
        device.connected = false;
        expect(() => instance.setTargetHeaterCoolerState(TargetHeaterCoolerState.COOL)).toThrow(HAP.HapStatusError);
        expect(device.update).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// dpSwing — boolean oscillation DP mapped to HomeKit SwingMode
// ---------------------------------------------------------------------------
describe('ConvectorAccessory swing', () => {
    test('reads the swing DP', () => {
        const { instance } = makeConvector({ '102': true }, { dpSwing: 102 });
        expect(instance.getSwingMode()).toBe(SwingMode.SWING_ENABLED);
        expect(instance._getSwingMode(false)).toBe(SwingMode.SWING_DISABLED);
    });

    test('writes true to the swing DP to start oscillating', () => {
        const { instance, device } = makeConvector({ '102': false }, { dpSwing: 102 });
        instance.setSwingMode(SwingMode.SWING_ENABLED);
        expect(device.update).toHaveBeenCalledWith({ '102': true });
    });

    test('writes false to the swing DP to stop oscillating', () => {
        const { instance, device } = makeConvector({ '102': true }, { dpSwing: 102 });
        instance.setSwingMode(SwingMode.SWING_DISABLED);
        expect(device.update).toHaveBeenCalledWith({ '102': false });
    });
});

// ---------------------------------------------------------------------------
// _registerCharacteristics — what the HeaterCooler service exposes
// ---------------------------------------------------------------------------
describe('ConvectorAccessory._registerCharacteristics', () => {
    function register(state, context) {
        const result = makeInstance(ConvectorAccessory, state, { type: 'Convector', name: 'Heater', ...context });
        const service = result.accessory._mockService;
        result.instance._registerCharacteristics(state);
        return { ...result, service };
    }

    const requestedCharacteristics = service => service.getCharacteristic.mock.calls.map(([c]) => c);

    test('the default configuration keeps a Heat-only service', () => {
        const { service } = register({ '7': true, '2': 20, '3': 18, '4': 'LOW' }, {});
        expect(service._mockChar.setProps).toHaveBeenCalledWith(expect.objectContaining({
            minValue: TargetHeaterCoolerState.HEAT,
            maxValue: TargetHeaterCoolerState.HEAT,
            validValues: [TargetHeaterCoolerState.HEAT],
        }));
        expect(requestedCharacteristics(service)).not.toContain(HAP.Characteristic.SwingMode);
        expect(requestedCharacteristics(service)).not.toContain(HAP.Characteristic.CoolingThresholdTemperature);
    });

    test('Cool / Auto modes add every target state and a cooling threshold', () => {
        const { instance, service } = register(
            { '1': true, '2': 25, '3': 18, '5': 'auto' },
            { dpActive: 1, dpRotationSpeed: 5, minTemperature: 10, maxTemperature: 49, ...fanHeater },
        );
        expect(service._mockChar.setProps).toHaveBeenCalledWith(expect.objectContaining({
            minValue: TargetHeaterCoolerState.AUTO,
            maxValue: TargetHeaterCoolerState.COOL,
            validValues: [TargetHeaterCoolerState.AUTO, TargetHeaterCoolerState.HEAT, TargetHeaterCoolerState.COOL],
        }));
        expect(requestedCharacteristics(service)).toContain(HAP.Characteristic.CoolingThresholdTemperature);
        expect(instance.coolingThresholdTemperature).toBe(27);
    });

    test('dpSwing adds the SwingMode characteristic', () => {
        const { service } = register({ '7': true, '102': true }, { dpSwing: 102 });
        expect(requestedCharacteristics(service)).toContain(HAP.Characteristic.SwingMode);
    });
    describe('swingOnPowerOn', () => {
        // `changes` only ever holds DPs whose value changed (TuyaAccessory._change).
        function setup(context, state) {
            const result = register({ ...state }, { dpActive: 1, dpSwing: 102, ...context });
            const onChange = result.device.on.mock.calls.find(([event]) => event === 'change')[1];
            result.device.update.mockClear();
            result.emit = changes => {
                Object.assign(result.device.state, changes);
                onChange(changes, { ...result.device.state });
            };
            return result;
        }

        test('turns oscillation on when the device reports a power on', () => {
            const { device, emit } = setup({ swingOnPowerOn: true }, { '1': false, '102': false });
            emit({ '1': true });
            expect(device.update).toHaveBeenCalledWith({ '102': true });
        });

        test('works when HomeKit already shows the device as on (power on from the Home app)', () => {
            const { device, service, emit } = setup({ swingOnPowerOn: true }, { '1': false, '102': false });
            service._mockChar.value = Active.ACTIVE;
            emit({ '1': true });
            expect(device.update).toHaveBeenCalledWith({ '102': true });
        });

        test('turns oscillation back on when the device switches it off right after powering on', () => {
            const { device, emit } = setup({ swingOnPowerOn: true }, { '1': false, '102': true });
            emit({ '1': true });
            expect(device.update).not.toHaveBeenCalled();
            emit({ '102': false });
            expect(device.update).toHaveBeenCalledWith({ '102': true });
        });

        test('leaves oscillation off when it is switched off later', () => {
            const { device, emit } = setup({ swingOnPowerOn: true }, { '1': false, '102': true });
            const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
            emit({ '1': true });
            now.mockReturnValue(1000 + 6000);
            emit({ '102': false });
            now.mockRestore();
            expect(device.update).not.toHaveBeenCalled();
        });

        test('leaves oscillation off when HomeKit switches it off right after powering on', () => {
            const { instance, device, emit } = setup({ swingOnPowerOn: true }, { '1': false, '102': true });
            emit({ '1': true });
            instance.setSwingMode(SwingMode.SWING_DISABLED);
            expect(device.update).toHaveBeenCalledWith({ '102': false });
            device.update.mockClear();
            emit({ '102': false });
            expect(device.update).not.toHaveBeenCalled();
        });

        test('does nothing without the option', () => {
            const { device, emit } = setup({}, { '1': false, '102': false });
            emit({ '1': true });
            expect(device.update).not.toHaveBeenCalled();
        });

        test('does nothing when the device is switched off', () => {
            const { device, emit } = setup({ swingOnPowerOn: true }, { '1': true, '102': false });
            emit({ '1': false });
            expect(device.update).not.toHaveBeenCalled();
        });
    });

    describe('powerOnModeValue', () => {
        function setup(context, state) {
            const result = register({ ...state }, { dpActive: 1, dpRotationSpeed: 5, ...fanHeater, powerOnModeValue: 'auto', ...context });
            const onChange = result.device.on.mock.calls.find(([event]) => event === 'change')[1];
            result.device.update.mockClear();
            result.emit = changes => {
                Object.assign(result.device.state, changes);
                onChange(changes, { ...result.device.state });
            };
            return result;
        }

        test('switches to that level when the device is powered on', () => {
            const { device, emit } = setup({}, { '1': false, '5': 'off' });
            emit({ '1': true });
            expect(device.update).toHaveBeenCalledWith({ '5': 'auto' });
        });

        test('does nothing when the device is already at that level', () => {
            const { device, emit } = setup({}, { '1': false, '5': 'auto' });
            emit({ '1': true });
            expect(device.update).not.toHaveBeenCalled();
        });

        test('keeps a level reported along with the power on', () => {
            const { device, emit } = setup({}, { '1': false, '5': 'off' });
            emit({ '1': true, '5': '1' });
            expect(device.update).not.toHaveBeenCalled();
        });

        test('keeps the mode picked in HomeKit to power the device on', () => {
            const { instance, device, emit } = setup({}, { '1': false, '5': 'off' });
            instance.setTargetHeaterCoolerState(TargetHeaterCoolerState.HEAT);
            device.update.mockClear();
            emit({ '1': true });
            emit({ '5': '2' });
            expect(device.update).not.toHaveBeenCalled();
        });

        test('does nothing without the option', () => {
            const { device, emit } = setup({ powerOnModeValue: undefined }, { '1': false, '5': 'off' });
            emit({ '1': true });
            expect(device.update).not.toHaveBeenCalled();
        });
    });
});
