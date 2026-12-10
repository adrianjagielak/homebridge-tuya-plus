'use strict';

const RGBTWOutletAccessory = require('../lib/RGBTWOutletAccessory');
const { HAP, makeInstance, makeMockCharacteristic, makeMockService } = require('./support/mocks');

// One distinct mock characteristic per HAP characteristic, so a value written
// to the wrong characteristic shows up.
function makeServiceWithCharacteristics() {
    const service = makeMockService();
    const characteristics = new Map();
    service.getCharacteristic.mockImplementation(type => {
        if (!characteristics.has(type)) characteristics.set(type, makeMockCharacteristic());
        return characteristics.get(type);
    });
    return { service, characteristics };
}

function makeOutlet(dps) {
    const result = makeInstance(RGBTWOutletAccessory, dps, { colorFunction: 'HSB' });
    const light = makeServiceWithCharacteristics();
    const outlet = makeServiceWithCharacteristics();
    result.accessory.getServiceById.mockImplementation((type, subtype) => (subtype === 'lightbulb' ? light.service : outlet.service));
    result.instance._justRegistered = true;
    result.platform.EnergyCharacteristics = {};
    result.instance._registerCharacteristics(dps);
    const onChange = result.device.on.mock.calls.find(([event]) => event === 'change')[1];
    return { ...result, light: light.characteristics, onChange };
}

describe('RGBTWOutletAccessory colour change from the device', () => {
    test('reports the new saturation, not the hue, as Saturation', () => {
        const dps = { '1': true, '2': 'colour', '3': 255, '4': 255, '5': '0000ffff', '101': true };
        const { instance, light, onChange } = makeOutlet(dps);
        const newColour = instance.convertColorFromHomeKitToTuya({ h: 200, s: 40, b: 100 });

        onChange({ '5': newColour }, { ...dps, '5': newColour });

        expect(light.get(HAP.Characteristic.Hue).value).toBe(200);
        expect(light.get(HAP.Characteristic.Saturation).value).toBe(40);
    });
});
