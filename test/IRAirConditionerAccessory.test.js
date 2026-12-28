'use strict';

const IRAirConditionerAccessory = require('../lib/IRAirConditionerAccessory');
const IrCodeTable = require('../lib/IrCodeTable');
const { makeInstance, HAP } = require('./support/mocks');

// A fake code is its state's name in base64, so a test can read back what was sent.
const code = name => Buffer.from(name).toString('base64');
const temps = (prefix, from, to) => {
    const level = {};
    for (let t = from; t <= to; t++) level[String(t)] = code(`${prefix} ${t}`);
    return level;
};
const TABLE = () => ({
    off: code('off'),
    cool: {low: temps('cool low', 17, 30), high: temps('cool high', 17, 30)},
    heat: {low: temps('heat low', 18, 28)},
    auto: {low: temps('auto low', 22, 26)},
    dry: temps('dry', 24, 26),
    fan: {low: code('fan low'), high: code('fan high')}
});
const sentName = command => {
    const {control, key1} = JSON.parse(command);
    expect(control).toBe('send_ir');
    expect(key1[0]).toBe('1');
    return Buffer.from(key1.slice(1), 'base64').toString();
};

// ---------------------------------------------------------------------------
// The code table
// ---------------------------------------------------------------------------
describe('IrCodeTable', () => {
    test('reads modes, fan speeds (in listed order) and the temperature range', () => {
        const table = new IrCodeTable(TABLE());
        expect(table.modes).toEqual(['auto', 'cool', 'heat', 'dry', 'fan']);
        expect(table.fanSpeeds).toEqual(['low', 'high']);
        expect([table.minTemp, table.maxTemp]).toEqual([17, 30]);
    });

    test('picks the code for a state, off whenever the power is off', () => {
        const table = new IrCodeTable(TABLE());
        expect(Buffer.from(table.code({power: true, mode: 'cool', fan: 'high', temp: 25}), 'base64').toString()).toBe('cool high 25');
        expect(Buffer.from(table.code({power: false, mode: 'cool', fan: 'high', temp: 25}), 'base64').toString()).toBe('off');
    });

    test('levels the remote ignores can be left out', () => {
        const table = new IrCodeTable(TABLE());
        const name = state => Buffer.from(table.code({power: true, ...state}), 'base64').toString();
        expect(name({mode: 'dry', fan: 'high', temp: 25})).toBe('dry 25'); // no fan level
        expect(name({mode: 'fan', fan: 'high', temp: 20})).toBe('fan high'); // no temperature level
        expect(new IrCodeTable({off: code('off'), cool: code('just cool')}).code({power: true, mode: 'cool'}))
            .toBe(code('just cool'));
    });

    test('an unlearned speed or temperature falls back to the first speed and the nearest temperature', () => {
        const table = new IrCodeTable(TABLE());
        const name = state => Buffer.from(table.code({power: true, ...state}), 'base64').toString();
        expect(name({mode: 'heat', fan: 'high', temp: 30})).toBe('heat low 28');
        expect(name({mode: 'auto', fan: 'low', temp: 17})).toBe('auto low 22');
        expect(name({mode: 'dry', temp: 30})).toBe('dry 26');
    });

    test('normalizes a state to what the table offers', () => {
        const table = new IrCodeTable({off: code('off'), heat: {'20': code('heat 20')}});
        expect(table.normalizeState({power: 1, mode: 'cool', temp: 40, fan: 'turbo'}))
            .toEqual({power: true, mode: 'heat', temp: 20, fan: undefined});
    });

    test('accepts a SmartIR-style file with the codes under "commands"', () => {
        expect(new IrCodeTable({manufacturer: 'Any', commands: TABLE()}).modes).toContain('cool');
    });

    test('irSendCommand wraps the learned code for the blaster', () => {
        const table = new IrCodeTable(TABLE());
        expect(JSON.parse(table.irSendCommand({power: false}))).toEqual({control: 'send_ir', head: '', key1: '1' + code('off'), type: 0, delay: 300});
    });

    test.each([
        [null, 'must be an object'],
        [{cool: {'24': code('x')}}, 'needs an "off" code'],
        [{off: code('off')}, 'has no modes'],
        [{off: code('off'), cool: {low: {'24': 'not a code!'}}}, 'cool > low > 24 isn\'t a learned code'],
        [{off: code('off'), cool: {low: {high: {'24': code('x')}}}}, 'cool > low in the IR code table must hold temperatures'],
        [{off: code('off'), cool: {}}, 'cool in the IR code table must be a code or an object of codes'],
        [{off: code('off'), cool: {'24': {low: code('x')}}}, 'cool > 24 in the IR code table must be a code']
    ])('rejects a malformed table: %j', (table, message) => {
        expect(() => new IrCodeTable(table)).toThrow(message);
    });
});

// ---------------------------------------------------------------------------
// The accessory
// ---------------------------------------------------------------------------
function makeAc(context = {}, state = {'101': 269, '102': 65}) {
    const result = makeInstance(IRAirConditionerAccessory, state, {type: 'IRAirConditioner', name: 'Bedroom AC', irCodes: TABLE(), ...context});
    result.instance._registerCharacteristics(result.device.state);
    return result;
}
const sent = device => device.update.mock.calls.map(([dps]) => sentName(dps['201']));

describe('IRAirConditionerAccessory', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('starts from a sensible assumed state, persisted on the accessory', () => {
        const {instance, accessory} = makeAc();
        expect(accessory.context.irState).toEqual({power: false, mode: 'cool', temp: 24, fan: 'low'});
        expect(instance._getHvacActive()).toBe(HAP.Characteristic.Active.INACTIVE);
        expect(instance._getCurrentHeaterCoolerState()).toBe(HAP.Characteristic.CurrentHeaterCoolerState.INACTIVE);
    });

    test('restores the assumed state saved before a restart', () => {
        const {instance, accessory} = makeInstance(IRAirConditionerAccessory, {}, {name: 'AC', irCodes: TABLE()});
        accessory.context.irState = {power: true, mode: 'heat', temp: 22, fan: 'high'};
        instance._registerCharacteristics({});
        expect(accessory.context.irState).toEqual({power: true, mode: 'heat', temp: 22, fan: 'high'});
        expect(instance._getTargetHeaterCoolerState()).toBe(HAP.Characteristic.TargetHeaterCoolerState.HEAT);
        expect(instance._getRotationSpeed()).toBe(100);
    });

    test('a burst of HomeKit changes is sent as one code for the whole state', () => {
        const {instance, device} = makeAc();
        instance._set({power: true});
        instance._set({mode: 'cool'});
        instance._set({temp: 26});
        expect(device.update).not.toHaveBeenCalled();
        jest.advanceTimersByTime(250);
        expect(sent(device)).toEqual(['cool low 26']);
    });

    test('repeating the same command still sends it (the blaster echoes ir_send)', () => {
        const {instance, device} = makeAc();
        instance._set({power: false});
        jest.advanceTimersByTime(250);
        device.state['201'] = device.update.mock.calls[0][0]['201'];
        instance._set({power: false});
        jest.advanceTimersByTime(250);
        expect(sent(device)).toEqual(['off', 'off']);
    });

    test('rejects HomeKit changes while the blaster is unreachable', () => {
        const {instance, device} = makeAc();
        device.connected = false;
        expect(() => instance._set({power: true})).toThrow(HAP.HapStatusError);
        jest.advanceTimersByTime(250);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('rotation speed steps map to the learned fan speeds', () => {
        const {instance, accessory, device} = makeAc();
        expect(instance._getRotationSpeed()).toBe(50);
        accessory.context.irState.fan = 'high';
        expect(instance._getRotationSpeed()).toBe(100);
        const characteristic = accessory._mockService._mockChar;
        expect(characteristic.setProps).toHaveBeenCalledWith({minValue: 0, maxValue: 100, minStep: 50});
        instance._set({power: true, fan: 'low', mode: 'cool', temp: 20});
        jest.advanceTimersByTime(250);
        expect(sent(device)).toEqual(['cool low 20']);
    });

    test('a table without fan speeds has no rotation speed', () => {
        const {instance} = makeAc({irCodes: {off: code('off'), cool: temps('cool', 18, 30)}});
        const spy = jest.spyOn(instance, '_removeCharacteristic');
        instance._registerCharacteristics({});
        expect(spy).toHaveBeenCalledWith(expect.anything(), HAP.Characteristic.RotationSpeed);
    });

    test('temperature and humidity come from the blaster sensor DPs', () => {
        const {instance, device} = makeAc();
        expect(instance._getCurrentTemperature(device.state)).toBe(26.9);
        expect(instance._getHumidity(device.state)).toBe(65);
        expect(instance._getCurrentTemperature({})).toBe(24); // falls back to the setpoint
        const custom = makeAc({dpCurrentTemperature: 1, currentTemperatureDivisor: 1, dpCurrentHumidity: 2}, {'1': 23, '2': 40}).instance;
        expect(custom._getCurrentTemperature({'1': 23})).toBe(23);
        expect(custom._getHumidity({'2': 40})).toBe(40);
    });

    test('the temperature range is the learned one, narrowed by the config', () => {
        expect([makeAc().instance.minTemp, makeAc().instance.maxTemp]).toEqual([17, 30]);
        const {instance} = makeAc({minTemperature: 20, maxTemperature: 28});
        expect([instance.minTemp, instance.maxTemp]).toEqual([20, 28]);
        const invalid = makeAc({minTemperature: 28, maxTemperature: 20}).instance;
        expect([invalid.minTemp, invalid.maxTemp]).toEqual([17, 30]);
    });

    test('heater/cooler modes are the learned ones, minus noAuto and noHeat', () => {
        const {AUTO, HEAT, COOL} = HAP.Characteristic.TargetHeaterCoolerState;
        // The first validValues set is the heater/cooler's target state.
        const targets = ac => ac.accessory._mockService._mockChar.setProps.mock.calls.map(([props]) => props.validValues).filter(Boolean)[0];
        expect(targets(makeAc())).toEqual([AUTO, HEAT, COOL]);
        expect(targets(makeAc({noHeat: true, noAuto: true}))).toEqual([COOL]);
        expect(targets(makeAc({irCodes: {off: code('off'), heat: temps('heat', 18, 28)}}))).toEqual([HEAT]);
    });

    test('no codes, unreadable codes or no heater/cooler mode disable the accessory with an error', () => {
        expect(makeAc({irCodes: undefined}).platform.log.error)
            .toHaveBeenCalledWith('Bedroom AC: set irCodes or irCodesFile to the codes learned from the remote; the air conditioner is disabled.');
        expect(makeAc({irCodes: {cool: {}}}).platform.log.error).toHaveBeenCalledWith(expect.stringContaining('needs an "off" code'));
        expect(makeAc({irCodes: undefined, irCodesFile: '/nonexistent/codes.json'}).platform.log.error)
            .toHaveBeenCalledWith(expect.stringContaining('can\'t read the IR codes in /nonexistent/codes.json (ENOENT)'));
        const fanOnly = makeAc({irCodes: {off: code('off'), fan: {low: code('fan low')}}});
        expect(fanOnly.platform.log.error).toHaveBeenCalledWith(expect.stringContaining('at least one of cool, heat or auto'));
        expect(fanOnly.instance.hvacModes).toEqual([]);
    });

    test('irCodesFile is read relative to the Homebridge storage directory, comments allowed', () => {
        const fs = require('fs');
        const os = require('os');
        const path = require('path');
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ir-codes-'));
        fs.writeFileSync(path.join(dir, 'bedroom.json'), '// learned 2026-12-25\n' + JSON.stringify(TABLE()));
        const {instance, platform} = makeInstance(IRAirConditionerAccessory, {}, {name: 'AC', irCodesFile: 'bedroom.json'});
        platform.api.user = {storagePath: () => dir};
        instance._registerCharacteristics({});
        expect(platform.log.error).not.toHaveBeenCalled();
        expect(instance.codes.modes).toContain('cool');
        fs.rmSync(dir, {recursive: true});
    });
});

describe('IRAirConditionerAccessory — fan-only and dry modes', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());
    const {Active} = HAP.Characteristic;

    test('switching the fan on runs fan-only; the heater/cooler shows inactive', () => {
        const {instance, accessory, device} = makeAc();
        instance._setModeActive('fan', true);
        expect(accessory.context.irState).toMatchObject({power: true, mode: 'fan'});
        expect(instance._isMode('fan')).toBe(true);
        expect(instance._getHvacActive()).toBe(Active.INACTIVE);
        jest.advanceTimersByTime(250);
        expect(sent(device)).toEqual(['fan low']);
    });

    test('turning off another tile leaves the running mode alone', () => {
        const {instance, accessory, device} = makeAc();
        instance._setModeActive('dry', true);
        jest.advanceTimersByTime(250);
        instance._setModeActive('cool', false); // HomeKit switching the heater/cooler tile off
        instance._setModeActive('fan', false);
        jest.advanceTimersByTime(250);
        expect(accessory.context.irState).toMatchObject({power: true, mode: 'dry'});
        expect(sent(device)).toEqual(['dry 24']);
    });

    test('an off while the AC is believed off is still sent (it may have been turned on by the remote)', () => {
        const {instance, device} = makeAc();
        instance._setModeActive('cool', false);
        instance._setModeActive('fan', false);
        instance._setModeActive('dry', false);
        jest.advanceTimersByTime(250);
        expect(sent(device)).toEqual(['off']);
    });

    test('turning off the active mode powers the AC off', () => {
        const {instance, accessory} = makeAc();
        instance._setModeActive('dry', true);
        instance._setModeActive('dry', false);
        expect(accessory.context.irState.power).toBe(false);
    });

    test('the heater/cooler comes back in the last auto/heat/cool mode', () => {
        const {instance, accessory} = makeAc();
        instance._setHvacMode('heat');
        expect(accessory.context.irState.power).toBe(false); // remembered, nothing sent while off
        instance._setModeActive('fan', true);
        instance._setModeActive(accessory.context.irHvacMode, true);
        expect(accessory.context.irState).toMatchObject({power: true, mode: 'heat'});
        expect(instance._getTargetHeaterCoolerState()).toBe(HAP.Characteristic.TargetHeaterCoolerState.HEAT);
    });

    test('changing auto/heat/cool while running applies it immediately', () => {
        const {instance, accessory, device} = makeAc();
        instance._setModeActive('cool', true);
        instance._setHvacMode('auto');
        jest.advanceTimersByTime(250);
        expect(accessory.context.irState.mode).toBe('auto');
        expect(sent(device)).toEqual(['auto low 24']);
    });

    test('fan and dry tiles exist only for learned modes', () => {
        const coolOnly = makeInstance(IRAirConditionerAccessory, {}, {name: 'AC', irCodes: {off: code('off'), cool: temps('cool', 18, 30)}});
        coolOnly.accessory.getService.mockImplementation(type => (type === HAP.Service.HeaterCooler ? coolOnly.accessory._mockService : undefined));
        coolOnly.instance._registerCharacteristics({});
        expect(coolOnly.accessory.addService).not.toHaveBeenCalledWith(HAP.Service.Fan, expect.anything());
        expect(coolOnly.accessory.addService).not.toHaveBeenCalledWith(HAP.Service.HumidifierDehumidifier, expect.anything());
        expect(coolOnly.accessory.addService).toHaveBeenCalledWith(HAP.Service.HumiditySensor, 'AC Humidity');
    });

    test('the humidity sensor service is only added when dry mode is hidden', () => {
        const withDry = makeAc();
        expect(withDry.accessory.addService).not.toHaveBeenCalledWith(HAP.Service.HumiditySensor, expect.anything());
        const noDry = makeInstance(IRAirConditionerAccessory, {}, {name: 'AC', irCodes: TABLE(), noDryMode: true});
        noDry.accessory.getService.mockImplementation(type => (type === HAP.Service.HeaterCooler ? noDry.accessory._mockService : undefined));
        noDry.instance._registerCharacteristics({});
        expect(noDry.accessory.addService).toHaveBeenCalledWith(HAP.Service.HumiditySensor, 'AC Humidity');
        expect(noDry.accessory.addService).toHaveBeenCalledWith(HAP.Service.Fan, 'AC Fan');
        expect(noDry.accessory.addService).not.toHaveBeenCalledWith(HAP.Service.HumidifierDehumidifier, expect.anything());
    });
});
