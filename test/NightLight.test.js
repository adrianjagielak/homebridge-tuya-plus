'use strict';

const TWLightAccessory = require('../lib/TWLightAccessory');
const RGBTWLightAccessory = require('../lib/RGBTWLightAccessory');
const { makeInstance, makeMockService, HAP } = require('./support/mocks');

function withNightLightService(accessory) {
    const nightLight = makeMockService(HAP.Service.Lightbulb.UUID);
    nightLight.subtype = 'nightLight';
    accessory.getServiceById.mockImplementation((type, subtype) => (subtype === 'nightLight' ? nightLight : null));
    return nightLight;
}

describe.each([
    ['TWLight', TWLightAccessory],
    ['RGBTWLight', RGBTWLightAccessory],
])('%s night light (dpNightLight)', (_, AccessoryClass) => {
    test('adds a night light Lightbulb when dpNightLight is set', () => {
        const { instance, accessory } = makeInstance(AccessoryClass, {}, { dpNightLight: 54 });
        instance._reconcileNightLightService();
        expect(accessory.addService).toHaveBeenCalledWith(HAP.Service.Lightbulb, 'Test Device Night Light', 'nightLight');
    });

    test('removes a cached night light when dpNightLight is no longer set', () => {
        const { instance, accessory } = makeInstance(AccessoryClass, {}, {});
        const nightLight = withNightLightService(accessory);
        instance._reconcileNightLightService();
        expect(accessory.removeService).toHaveBeenCalledWith(nightLight);
        expect(accessory.addService).not.toHaveBeenCalled();
    });

    test('does nothing without dpNightLight', () => {
        const { instance, accessory } = makeInstance(AccessoryClass, {}, {});
        instance._registerNightLightCharacteristics({});
        expect(accessory.addService).not.toHaveBeenCalled();
        expect(instance.dpNightLight).toBeUndefined();
    });

    test('mirrors and writes the night light DP', () => {
        const { instance, accessory, device } = makeInstance(AccessoryClass, { '54': true }, { dpNightLight: '54' });
        const nightLight = withNightLightService(accessory);
        const on = nightLight._mockChar;

        instance._registerNightLightCharacteristics({ '54': true });
        expect(on.updateValue).toHaveBeenCalledWith(true);

        const onSet = on.onSet.mock.calls[0][0];
        onSet(false);
        expect(device.update).toHaveBeenCalledWith({ '54': false });

        const changeHandler = device.on.mock.calls.find(([event]) => event === 'change')[1];
        on.updateValue.mockClear();
        changeHandler({ '54': false });
        expect(on.updateValue).toHaveBeenCalledWith(false);

        on.updateValue.mockClear();
        changeHandler({ '20': true });
        expect(on.updateValue).not.toHaveBeenCalled();
    });
});
