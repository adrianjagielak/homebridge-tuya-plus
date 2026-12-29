'use strict';

const ValveAccessory = require('../lib/ValveAccessory');
const { HAP } = require('./support/mocks');

const { Service, Characteristic } = HAP;

// Distinct characteristics per type (support/mocks.js shares one), so the
// Active / InUse / SetDuration / RemainingDuration interplay can be asserted.
function makeChar(uuid) {
    return {
        UUID: uuid,
        value: null,
        props: { perms: [] },
        _handlers: {},
        updateValue(v) { this.value = v; return this; },
        setValue(v) { this.value = v; return this; },
        setProps(p) { Object.assign(this.props, p); return this; },
        onGet(fn) { this._handlers.get = fn; return this; },
        onSet(fn) { this._handlers.set = fn; return this; },
        on(ev, fn) { this._handlers[ev] = fn; return this; },
        triggerSet(v) { return this._handlers.set(v); },
        triggerGet() { return this._handlers.get(); },
    };
}

function makeHarness(state = {}, context = {}, accessoryContext = {}) {
    const chars = {};
    const service = {
        UUID: Service.Valve.UUID,
        displayName: 'Boiler',
        characteristics: [],
        getCharacteristic(type) {
            if (!chars[type.UUID]) {
                chars[type.UUID] = makeChar(type.UUID);
                this.characteristics.push(chars[type.UUID]);
            }
            return chars[type.UUID];
        },
        setCharacteristic() { return this; },
    };
    const accessory = {
        context: accessoryContext,
        services: [service],
        on() {},
        getService: () => service,
        addService: () => service,
    };
    const log = Object.assign(jest.fn(), { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() });
    const platform = { log, api: { hap: HAP, versionGreaterOrEqual: () => false }, registerPlatformAccessories: jest.fn() };
    const handlers = { report: [], change: [] };
    const device = {
        connected: true,
        state: { ...state },
        context: { name: 'Boiler', id: '12345678abcdef', type: 'watervalve', version: '3.5', ...context },
        update: jest.fn(function (dps) { return true; }),
        on: jest.fn((ev, fn) => { if (handlers[ev]) handlers[ev].push(fn); }),
        once: jest.fn(),
        _connect: jest.fn(),
        emitChange(changes) {
            handlers.report.forEach(h => h(changes));
            Object.assign(this.state, changes);
            handlers.change.forEach(h => h(changes, this.state));
        },
    };
    const instance = new ValveAccessory(platform, accessory, device, false);
    instance._registerCharacteristics(device.state);
    const char = type => service.getCharacteristic(type);
    return { instance, device, accessory, char };
}

const NATIVE = { dpCountdown: 7, defaultDuration: 3000, maxDuration: 7200 };

describe('ValveAccessory — native countdown (dpCountdown)', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-12-13T20:00:00Z'));
    });
    afterEach(() => jest.useRealTimers());

    test('turning on from HomeKit sends power and the countdown in one command', async () => {
        const { device, char } = makeHarness({ '1': false, '7': 0 }, NATIVE);

        await char(Characteristic.Active).triggerSet(1);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '7': 3000 });
        expect(char(Characteristic.InUse).value).toBe(1);
        expect(char(Characteristic.RemainingDuration).value).toBe(3000);
    });

    test('a countdown set from the Tuya app or the device is mirrored into RemainingDuration', () => {
        const { char, device } = makeHarness({ '1': false, '7': 0 }, NATIVE);

        device.emitChange({ '1': true, '7': 1080 });
        expect(char(Characteristic.Active).value).toBe(1);
        expect(char(Characteristic.RemainingDuration).value).toBe(1080);

        jest.advanceTimersByTime(80 * 1000);
        expect(char(Characteristic.RemainingDuration).triggerGet()).toBe(1000);
    });

    test('a later countdown change while running replaces the remaining time', () => {
        const { char, device } = makeHarness({ '1': true, '7': 600 }, NATIVE);

        device.emitChange({ '7': 1800 });

        expect(char(Characteristic.RemainingDuration).value).toBe(1800);
    });

    test('never starts a software timer: turning off is left to the device', async () => {
        const { device, char } = makeHarness({ '1': false, '7': 0 }, NATIVE);
        await char(Characteristic.Active).triggerSet(1);
        device.update.mockClear();

        jest.advanceTimersByTime(3600 * 1000);

        expect(device.update).not.toHaveBeenCalled();
    });

    test('the device turning off clears the run', () => {
        const { char, device } = makeHarness({ '1': true, '7': 600 }, NATIVE);

        device.emitChange({ '1': false, '7': 0 });

        expect(char(Characteristic.Active).value).toBe(0);
        expect(char(Characteristic.InUse).value).toBe(0);
        expect(char(Characteristic.RemainingDuration).value).toBe(0);
    });

    test('on without a countdown (e.g. the physical button) runs indefinitely', () => {
        const { char, device } = makeHarness({ '1': false, '7': 0 }, NATIVE);

        device.emitChange({ '1': true });

        expect(char(Characteristic.InUse).value).toBe(1);
        expect(char(Characteristic.RemainingDuration).value).toBe(0);
    });

    test('picks up a run already in progress at startup', () => {
        const { char } = makeHarness({ '1': true, '7': 1080 }, NATIVE);

        expect(char(Characteristic.InUse).value).toBe(1);
        expect(char(Characteristic.RemainingDuration).value).toBe(1080);
    });

    test('changing the duration mid-run rewrites the device countdown and persists it', async () => {
        const { device, char, accessory } = makeHarness({ '1': true, '7': 600 }, NATIVE);

        await char(Characteristic.SetDuration).triggerSet(1800);

        expect(device.update).toHaveBeenCalledWith({ '7': 1800 });
        expect(accessory.context.setDuration).toBe(1800);
        expect(char(Characteristic.RemainingDuration).value).toBe(1800);
    });

    test('changing the duration while off only stores it for the next run', async () => {
        const { device, char } = makeHarness({ '1': false, '7': 0 }, NATIVE);

        await char(Characteristic.SetDuration).triggerSet(1200);
        expect(device.update).not.toHaveBeenCalled();

        await char(Characteristic.Active).triggerSet(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '7': 1200 });
    });

    test('a duration chosen in HomeKit survives a restart', () => {
        const { char } = makeHarness({ '1': false }, NATIVE, { setDuration: 900 });

        expect(char(Characteristic.SetDuration).triggerGet()).toBe(900);
    });

    test('a zero duration turns on without a countdown', async () => {
        const { device, char } = makeHarness({ '1': false, '7': 0 }, { ...NATIVE, defaultDuration: 0 });

        await char(Characteristic.Active).triggerSet(1);

        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('advertises maxDuration and clamps longer device countdowns to it', () => {
        const { char, device } = makeHarness({ '1': false }, { ...NATIVE, maxDuration: 3600 });

        expect(char(Characteristic.SetDuration).props.maxValue).toBe(3600);
        expect(char(Characteristic.RemainingDuration).props.maxValue).toBe(3600);

        device.emitChange({ '1': true, '7': 7200 });
        expect(char(Characteristic.RemainingDuration).value).toBe(3600);
    });

    test('turning off from HomeKit only writes power', async () => {
        const { device, char } = makeHarness({ '1': true, '7': 600 }, NATIVE);

        await char(Characteristic.Active).triggerSet(0);

        expect(device.update).toHaveBeenCalledWith({ '1': false });
        expect(char(Characteristic.RemainingDuration).value).toBe(0);
    });

    test('a failed write surfaces as No Response and leaves the state alone', async () => {
        const { device, char } = makeHarness({ '1': false, '7': 0 }, NATIVE);
        device.update.mockReturnValue(false);

        await expect(char(Characteristic.Active).triggerSet(1)).rejects.toBeInstanceOf(HAP.HapStatusError);
        expect(char(Characteristic.InUse).value).toBe(0);
    });
});

describe('ValveAccessory — software timer (no dpCountdown)', () => {
    afterEach(() => jest.useRealTimers());

    test('keeps the Homebridge timer and never writes a countdown', async () => {
        jest.useFakeTimers();
        const { device, char } = makeHarness({ '1': false }, { defaultDuration: 60 });

        device.emitChange({ '1': true });
        expect(char(Characteristic.InUse).value).toBe(1);
        await jest.advanceTimersByTimeAsync(60 * 1000);

        expect(device.update).toHaveBeenCalledWith({ '1': false });
        expect(device.update.mock.calls.some(([dps]) => '7' in dps)).toBe(false);
    });
});
