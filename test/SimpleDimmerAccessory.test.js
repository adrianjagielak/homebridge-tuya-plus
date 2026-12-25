'use strict';

const SimpleDimmerAccessory = require('../lib/SimpleDimmerAccessory');
const SimpleDimmer2Accessory = require('../lib/SimpleDimmer2Accessory');
const WledDimmerAccessory = require('../lib/WledDimmerAccessory');
const { HAP, makeInstance, makeMockCharacteristic } = require('./support/mocks');

describe.each([
    ['SimpleDimmer', SimpleDimmerAccessory],
    ['SimpleDimmer2', SimpleDimmer2Accessory],
    ['WledDimmer', WledDimmerAccessory],
])('%s forcePowerWrite', (type, AccessoryClass) => {
    function makePowerSetter(state, context = {}) {
        const { instance, accessory, device } = makeInstance(AccessoryClass, state, { type, ...context });
        const on = makeMockCharacteristic();
        const other = makeMockCharacteristic();
        accessory._mockService.getCharacteristic.mockImplementation(c => c === HAP.Characteristic.On ? on : other);
        instance._registerCharacteristics(state);
        return { device, setPower: on.onSet.mock.calls[0][0] };
    }

    test('skips a power write matching the cached state by default', async () => {
        const { device, setPower } = makePowerSetter({ '1': false });
        await setPower(false);
        expect(device.update).not.toHaveBeenCalled();

        await setPower(true);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test.each([true, 'true'])('sends power off despite a stale cached state when set to %p', async forcePowerWrite => {
        const { device, setPower } = makePowerSetter({ '1': false }, { forcePowerWrite });
        await setPower(false);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': false });
    });

    test('writes to a custom power DP', async () => {
        const { device, setPower } = makePowerSetter({ '20': false }, { forcePowerWrite: true, dpPower: 20 });
        await setPower(false);
        expect(device.update).toHaveBeenCalledWith({ '20': false });
    });

    test('still reports a rejected write', async () => {
        const { device, setPower } = makePowerSetter({ '1': false }, { forcePowerWrite: true });
        device.update.mockReturnValue(false);
        await expect(setPower(false)).rejects.toBeInstanceOf(HAP.HapStatusError);
    });
});
