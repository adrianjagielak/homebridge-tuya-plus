'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const IRAirConditionerAccessory = require('../lib/IRAirConditionerAccessory');
const IrCodeTable = require('../lib/IrCodeTable');
const { makeInstance, mockServicesByType, HAP } = require('./support/mocks');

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
        [{off: code('off'), cool: {'24': {low: code('x')}}}, 'cool > 24 in the IR code table must be a code'],
        [{off: code('off'), cool: {'24': code('x'), low: {'24': code('x')}}}, 'cool in the IR code table mixes temperatures and fan speeds']
    ])('rejects a malformed table: %j', (table, message) => {
        expect(() => new IrCodeTable(table)).toThrow(message);
    });
});

// ---------------------------------------------------------------------------
// The accessory
// ---------------------------------------------------------------------------
const {Service, Characteristic} = HAP;
const {Active, TargetHeaterCoolerState} = Characteristic;

let storage;
beforeAll(() => { storage = fs.mkdtempSync(path.join(os.tmpdir(), 'ir-codes-')); });
afterAll(() => fs.rmSync(storage, {recursive: true}));

// `saved` is the accessory context left by an earlier run.
function makeAc({codes = TABLE(), state = {'101': 269, '102': 65}, saved = {}, ...context} = {}) {
    fs.writeFileSync(path.join(storage, 'codes.json'), JSON.stringify(codes));
    const made = makeInstance(IRAirConditionerAccessory, state, {type: 'IRAirConditioner', name: 'Bedroom AC', irCodesFile: 'codes.json', ...context});
    made.platform.api.user = {storagePath: () => storage};
    Object.assign(made.accessory.context, saved);
    const characteristic = mockServicesByType(made.accessory, [Service.HeaterCooler]);
    const setUp = () => made.instance._registerCharacteristics(made.device.state);
    const sent = () => made.device.update.mock.calls.map(([dps]) => sentName(dps['201']));
    const settle = () => jest.advanceTimersByTime(250);
    return {...made, characteristic, setUp, sent, settle, assumed: () => made.accessory.context.irState};
}
function startAc(options) {
    const ac = makeAc(options);
    ac.setUp();
    return ac;
}

describe('IRAirConditionerAccessory', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('starts from a sensible assumed state, persisted on the accessory', () => {
        const {characteristic, assumed} = startAc();
        expect(assumed()).toEqual({power: false, mode: 'cool', temp: 24, fan: 'low'});
        expect(characteristic(Service.HeaterCooler, Active).value).toBe(Active.INACTIVE);
        expect(characteristic(Service.HeaterCooler, Characteristic.CurrentHeaterCoolerState).value).toBe(Characteristic.CurrentHeaterCoolerState.INACTIVE);
    });

    test('restores the assumed state saved before a restart', () => {
        const irState = {power: true, mode: 'heat', temp: 22, fan: 'high'};
        const {characteristic, assumed} = startAc({saved: {irState}});
        expect(assumed()).toEqual(irState);
        expect(characteristic(Service.HeaterCooler, Active).value).toBe(Active.ACTIVE);
        expect(characteristic(Service.HeaterCooler, TargetHeaterCoolerState).value).toBe(TargetHeaterCoolerState.HEAT);
        expect(characteristic(Service.HeaterCooler, Characteristic.RotationSpeed).value).toBe(100);
    });

    test('fits a restored state to a narrower temperature range', () => {
        const {characteristic} = startAc({maxTemperature: 26, saved: {irState: {power: true, mode: 'cool', temp: 29, fan: 'low'}}});
        expect(characteristic(Service.HeaterCooler, Characteristic.CoolingThresholdTemperature).value).toBe(26);
    });

    test.each([
        ['heat', {noHeat: true}],
        ['fan', {noFanMode: true}],
        ['dry', {noDryMode: true}]
    ])('an AC left running in %s can still be switched off once that mode is hidden', (mode, context) => {
        const {characteristic, settle, sent} = startAc({...context, saved: {irState: {power: true, mode, temp: 24, fan: 'low'}, irHvacMode: 'heat'}});
        characteristic(Service.HeaterCooler, Active).set(Active.INACTIVE);
        settle();
        expect(sent()).toEqual(['off']);
    });

    test('a burst of HomeKit changes is sent as one code for the whole state', () => {
        const {characteristic, device, settle, sent} = startAc();
        characteristic(Service.HeaterCooler, Characteristic.CoolingThresholdTemperature).set(26);
        characteristic(Service.HeaterCooler, Active).set(Active.ACTIVE);
        characteristic(Service.HeaterCooler, TargetHeaterCoolerState).set(TargetHeaterCoolerState.COOL);
        expect(device.update).not.toHaveBeenCalled();
        settle();
        expect(sent()).toEqual(['cool low 26']);
    });

    test('repeating the same command still sends it (the blaster echoes ir_send)', () => {
        const {characteristic, device, settle, sent} = startAc();
        characteristic(Service.HeaterCooler, Active).set(Active.INACTIVE);
        settle();
        device.state['201'] = device.update.mock.calls[0][0]['201'];
        characteristic(Service.HeaterCooler, Active).set(Active.INACTIVE);
        settle();
        expect(sent()).toEqual(['off', 'off']);
    });

    test('a temperature or fan speed set while the AC is off is kept, and sent once it is switched on', () => {
        const {characteristic, assumed, settle, sent} = startAc();
        characteristic(Service.HeaterCooler, Characteristic.CoolingThresholdTemperature).set(21);
        characteristic(Service.HeaterCooler, Characteristic.RotationSpeed).set(100);
        settle();
        expect(sent()).toEqual([]); // the off code would stop an AC started with its remote
        expect(assumed()).toMatchObject({power: false, temp: 21, fan: 'high'});
        characteristic(Service.HeaterCooler, Active).set(Active.ACTIVE);
        settle();
        expect(sent()).toEqual(['cool high 21']);
    });

    test('switching off still sends when a temperature change follows right behind', () => {
        const {characteristic, settle, sent} = startAc({saved: {irState: {power: true, mode: 'cool', temp: 24, fan: 'low'}}});
        characteristic(Service.HeaterCooler, Active).set(Active.INACTIVE);
        characteristic(Service.HeaterCooler, Characteristic.CoolingThresholdTemperature).set(21);
        settle();
        expect(sent()).toEqual(['off']);
    });

    test('answers "No Response" to reads and writes while the blaster is unreachable', () => {
        const {characteristic, device, assumed, settle} = startAc();
        const before = assumed();
        device.connected = false;
        for (const [service, type] of [
            [Service.HeaterCooler, Active], [Service.HeaterCooler, Characteristic.CurrentHeaterCoolerState],
            [Service.HeaterCooler, TargetHeaterCoolerState], [Service.HeaterCooler, Characteristic.CurrentTemperature],
            [Service.HeaterCooler, Characteristic.CoolingThresholdTemperature], [Service.HeaterCooler, Characteristic.RotationSpeed],
            [Service.Fan, Characteristic.On], [Service.HumidifierDehumidifier, Active],
            [Service.HumidifierDehumidifier, Characteristic.CurrentRelativeHumidity]
        ]) expect(() => characteristic(service, type).get()).toThrow(HAP.HapStatusError);
        expect(() => characteristic(Service.HeaterCooler, Active).set(Active.ACTIVE)).toThrow(HAP.HapStatusError);
        expect(() => characteristic(Service.HeaterCooler, TargetHeaterCoolerState).set(TargetHeaterCoolerState.HEAT)).toThrow(HAP.HapStatusError);
        settle();
        expect(device.update).not.toHaveBeenCalled();
        expect(assumed()).toEqual(before);
        device.connected = true;
        expect(characteristic(Service.HeaterCooler, TargetHeaterCoolerState).get()).toBe(TargetHeaterCoolerState.COOL);
    });

    test('still sends while only the state of the blaster is unknown', () => {
        const {characteristic, device, settle, sent} = startAc({saved: {irState: {power: true, mode: 'cool', temp: 24, fan: 'low'}}});
        Object.assign(device, {connected: false, acceptsCommands: true});
        characteristic(Service.HeaterCooler, Active).set(Active.INACTIVE);
        settle();
        expect(sent()).toEqual(['off']);
    });

    test('rotation speed steps map to the learned fan speeds', () => {
        const {characteristic, assumed} = startAc();
        const speed = characteristic(Service.HeaterCooler, Characteristic.RotationSpeed);
        expect(speed.setProps).toHaveBeenCalledWith({minValue: 0, maxValue: 100, minStep: 50});
        expect(speed.value).toBe(50);
        speed.set(100);
        expect(assumed().fan).toBe('high');
        speed.set(0); // sent along with switching off
        expect(assumed().fan).toBe('high');
    });

    test('a table without fan speeds has no rotation speed', () => {
        const ac = makeAc({codes: {off: code('off'), cool: temps('cool', 18, 30)}});
        const spy = jest.spyOn(ac.instance, '_removeCharacteristic');
        ac.setUp();
        expect(spy).toHaveBeenCalledWith(expect.anything(), Characteristic.RotationSpeed);
    });

    test('temperature and humidity come from the blaster, and are never made up', () => {
        const {characteristic} = startAc();
        expect(characteristic(Service.HeaterCooler, Characteristic.CurrentTemperature).get()).toBe(26.9);
        expect(characteristic(Service.HumidifierDehumidifier, Characteristic.CurrentRelativeHumidity).get()).toBe(65);

        const silent = startAc({state: {}}).characteristic;
        expect(() => silent(Service.HeaterCooler, Characteristic.CurrentTemperature).get()).toThrow(HAP.HapStatusError);
        expect(() => silent(Service.HumidifierDehumidifier, Characteristic.CurrentRelativeHumidity).get()).toThrow(HAP.HapStatusError);

        const custom = startAc({dpCurrentTemperature: 1, currentTemperatureDivisor: 1, dpCurrentHumidity: 2, state: {'1': 23, '2': 40}}).characteristic;
        expect(custom(Service.HeaterCooler, Characteristic.CurrentTemperature).value).toBe(23);
        expect(custom(Service.HumidifierDehumidifier, Characteristic.CurrentRelativeHumidity).value).toBe(40);
    });

    test('the temperature range is the learned one, narrowed by the config', () => {
        const range = context => { const {instance} = startAc(context); return [instance.minTemp, instance.maxTemp]; };
        expect(range()).toEqual([17, 30]);
        expect(range({minTemperature: 20, maxTemperature: 28})).toEqual([20, 28]);
        expect(range({minTemperature: 28, maxTemperature: 20})).toEqual([17, 30]);
    });

    test('heater/cooler modes are the learned ones, minus noAuto and noHeat', () => {
        const {AUTO, HEAT, COOL} = TargetHeaterCoolerState;
        const targets = context => startAc(context).characteristic(Service.HeaterCooler, TargetHeaterCoolerState).setProps.mock.calls[0][0].validValues;
        expect(targets()).toEqual([AUTO, HEAT, COOL]);
        expect(targets({noHeat: true, noAuto: true})).toEqual([COOL]);
        expect(targets({codes: {off: code('off'), heat: temps('heat', 18, 28)}})).toEqual([HEAT]);
    });

    test.each([
        ['no codes file', {irCodesFile: ''}, 'irCodesFile isn\'t set'],
        ['a missing codes file', {irCodesFile: '/nonexistent/codes.json'}, 'can\'t read the IR codes in /nonexistent/codes.json (ENOENT)'],
        ['a malformed table', {codes: {cool: {}}}, 'needs an "off" code'],
        ['no heater/cooler mode', {codes: {off: code('off'), fan: {low: code('fan low')}}}, 'at least one of cool, heat or auto']
    ])('can\'t be set up with %s', (_, options, message) => {
        expect(makeAc(options).setUp).toThrow(message);
    });

    test('the codes file may have comments', () => {
        fs.writeFileSync(path.join(storage, 'commented.json'), '// learned 2026-12-25\n' + JSON.stringify(TABLE()));
        expect(startAc({irCodesFile: 'commented.json'}).instance.codes.modes).toContain('cool');
    });
});

describe('IRAirConditionerAccessory — fan-only and dry modes', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('switching the fan on runs fan-only; the heater/cooler shows inactive', () => {
        const {characteristic, settle, sent} = startAc();
        characteristic(Service.Fan, Characteristic.On).set(true);
        expect(characteristic(Service.Fan, Characteristic.On).value).toBe(true);
        expect(characteristic(Service.HeaterCooler, Active).value).toBe(Active.INACTIVE);
        settle();
        expect(sent()).toEqual(['fan low']);
    });

    test('turning off another tile leaves the running mode alone', () => {
        const {characteristic, assumed, settle, sent} = startAc();
        characteristic(Service.HumidifierDehumidifier, Active).set(Active.ACTIVE);
        settle();
        characteristic(Service.HeaterCooler, Active).set(Active.INACTIVE);
        characteristic(Service.Fan, Characteristic.On).set(false);
        settle();
        expect(assumed()).toMatchObject({power: true, mode: 'dry'});
        expect(sent()).toEqual(['dry 24']);
    });

    test('an off while the AC is believed off is still sent (it may have been turned on by the remote)', () => {
        const {characteristic, settle, sent} = startAc();
        characteristic(Service.HeaterCooler, Active).set(Active.INACTIVE);
        characteristic(Service.Fan, Characteristic.On).set(false);
        characteristic(Service.HumidifierDehumidifier, Active).set(Active.INACTIVE);
        settle();
        expect(sent()).toEqual(['off']);
    });

    test('turning off the active mode powers the AC off', () => {
        const {characteristic, settle, sent} = startAc();
        characteristic(Service.HumidifierDehumidifier, Active).set(Active.ACTIVE);
        settle();
        characteristic(Service.HumidifierDehumidifier, Active).set(Active.INACTIVE);
        settle();
        expect(sent()).toEqual(['dry 24', 'off']);
    });

    test('the heater/cooler comes back in the last auto/heat/cool mode', () => {
        const {characteristic, assumed, settle, sent} = startAc();
        characteristic(Service.HeaterCooler, TargetHeaterCoolerState).set(TargetHeaterCoolerState.HEAT);
        settle();
        expect(sent()).toEqual([]); // remembered, nothing sent while off
        characteristic(Service.Fan, Characteristic.On).set(true);
        characteristic(Service.HeaterCooler, Active).set(Active.ACTIVE);
        expect(assumed()).toMatchObject({power: true, mode: 'heat'});
        expect(characteristic(Service.Fan, Characteristic.On).value).toBe(false);
    });

    test('changing auto/heat/cool while running applies it immediately', () => {
        const {characteristic, settle, sent} = startAc({saved: {irState: {power: true, mode: 'cool', temp: 24, fan: 'low'}}});
        characteristic(Service.HeaterCooler, TargetHeaterCoolerState).set(TargetHeaterCoolerState.AUTO);
        settle();
        expect(sent()).toEqual(['auto low 24']);
    });

    test('fan and dry tiles exist only for learned modes, and humidity gets its own sensor without dry', () => {
        const added = context => startAc(context).accessory.addService.mock.calls.map(([type, name]) => [type, name]);
        expect(added()).toEqual([[Service.Fan, 'Bedroom AC Fan'], [Service.HumidifierDehumidifier, 'Bedroom AC Dry']]);
        expect(added({noDryMode: true})).toEqual([[Service.Fan, 'Bedroom AC Fan'], [Service.HumiditySensor, 'Bedroom AC Humidity']]);
        expect(added({codes: {off: code('off'), cool: temps('cool', 18, 30)}})).toEqual([[Service.HumiditySensor, 'Bedroom AC Humidity']]);
        expect(added({codes: {off: code('off'), cool: temps('cool', 18, 30)}, noHumidity: true})).toEqual([]);
    });
});
