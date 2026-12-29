'use strict';

const IrrigationSystemAccessory = require('../lib/IrrigationSystemAccessory');
const { HAP } = require('./support/mocks');

const { Service, Characteristic } = HAP;

/* ------------------------------------------------------------------ *
 *  A richer mock harness than support/mocks.js — it models distinct
 *  characteristics per type and real add/get/getById service handling
 *  so we can exercise the full irrigation flow (timers, batching,
 *  cascade, aggregation, device-change reflection).
 * ------------------------------------------------------------------ */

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
        // Test helpers
        triggerSet(v) { return this._handlers.set && this._handlers.set(v); },
        triggerGet() { return this._handlers.get && this._handlers.get(); },
    };
}

function makeService(uuid, displayName, subtype) {
    return {
        UUID: uuid,
        displayName: displayName || 'Service',
        subtype: subtype || null,
        characteristics: [],
        isPrimary: false,
        linked: [],
        _chars: {},
        getCharacteristic(type) {
            const key = type.UUID;
            if (!this._chars[key]) {
                const c = makeChar(type.UUID);
                this._chars[key] = c;
                this.characteristics.push(c);
            }
            return this._chars[key];
        },
        addCharacteristic(type) { return this.getCharacteristic(type); },
        setCharacteristic(type, value) { this.getCharacteristic(type).updateValue(value); return this; },
        updateCharacteristic(type, value) { this.getCharacteristic(type).updateValue(value); return this; },
        removeCharacteristic() {},
        setPrimaryService(v = true) { this.isPrimary = v; },
        addLinkedService(s) { if (!this.linked.includes(s)) this.linked.push(s); },
        removeLinkedService(s) { this.linked = this.linked.filter(x => x !== s); },
    };
}

function makeAccessory(context = {}) {
    const services = [];
    return {
        services,
        context,
        on() {},
        getService(type) {
            const uuid = type.UUID || type;
            return services.find(s => s.UUID === uuid && !s.subtype) || services.find(s => s.UUID === uuid);
        },
        getServiceById(type, subtype) {
            const uuid = type.UUID || type;
            return services.find(s => s.UUID === uuid && s.subtype === subtype);
        },
        addService(type, displayName, subtype) {
            const s = makeService(type.UUID, displayName, subtype);
            services.push(s);
            return s;
        },
        removeService(s) {
            const i = services.indexOf(s);
            if (i >= 0) services.splice(i, 1);
        },
        configureController() {},
    };
}

function makeHarness(state = {}, context = {}) {
    const log = Object.assign(jest.fn(), { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() });
    const platform = {
        log,
        api: { hap: HAP, versionGreaterOrEqual: () => false },
        registerPlatformAccessories: jest.fn(),
    };
    const changeHandlers = [];
    const reportHandlers = [];
    const device = {
        connected: true,
        state: { ...state },
        context: { name: 'Sprinklers', id: '12345678abcdef', type: 'irrigationsystem', version: '3.3', ...context },
        update: jest.fn(function (dps) { Object.assign(this.state, dps); return true; }),
        on: jest.fn((ev, fn) => {
            if (ev === 'change') changeHandlers.push(fn);
            if (ev === 'report') reportHandlers.push(fn);
        }),
        once: jest.fn(),
        _connect: jest.fn(),
        emitChange(changes) {
            reportHandlers.forEach(h => h(changes));
            Object.assign(this.state, changes);
            changeHandlers.forEach(h => h(changes, this.state));
        },
    };
    const accessory = makeAccessory({});
    const instance = new IrrigationSystemAccessory(platform, accessory, device, false);
    // Drive the lifecycle (isNew=false skips it in the constructor).
    instance._registerCharacteristics(device.state);
    return { instance, platform, device, accessory };
}

const valve = (accessory, dp) => accessory.getServiceById(Service.Valve, 'valve-' + dp);
const irrigation = (accessory) => accessory.getService(Service.IrrigationSystem);

/* ============================== Tests ============================== */

describe('IrrigationSystemAccessory — category', () => {
    test('resolves to SPRINKLER', () => {
        expect(IrrigationSystemAccessory.getCategory(HAP.Categories)).toBe(HAP.Categories.SPRINKLER);
    });
});

describe('IrrigationSystemAccessory — service topology', () => {
    test('builds an IrrigationSystem (primary) + 4 linked valves + battery by default', () => {
        const { accessory } = makeHarness({ '1': false, '2': false, '3': false, '4': false, '46': 80 });

        const irr = irrigation(accessory);
        expect(irr).toBeDefined();
        expect(irr.isPrimary).toBe(true);

        const valves = accessory.services.filter(s => s.UUID === Service.Valve.UUID);
        expect(valves).toHaveLength(4);

        // All four valves are linked to the irrigation system.
        expect(irr.linked).toHaveLength(4);

        // Battery present; no rain/leak sensor is ever created.
        expect(accessory.getService(Service.Battery)).toBeDefined();
        expect(accessory.getService(Service.ContactSensor)).toBeUndefined();
        expect(accessory.getService(Service.LeakSensor)).toBeUndefined();
    });

    test('valves carry IRRIGATION type, CONFIGURED, and sequential ServiceLabelIndex', () => {
        const { accessory } = makeHarness({ '1': false, '2': false, '3': false, '4': false });
        [1, 2, 3, 4].forEach(dp => {
            const v = valve(accessory, dp);
            expect(v.getCharacteristic(Characteristic.ValveType).value).toBe(Characteristic.ValveType.IRRIGATION);
            expect(v.getCharacteristic(Characteristic.IsConfigured).value).toBe(Characteristic.IsConfigured.CONFIGURED);
            expect(v.getCharacteristic(Characteristic.ServiceLabelIndex).value).toBe(dp);
        });
    });

    test('adds a ServiceLabel (ARABIC_NUMERALS) so the multi-valve zones group under the system', () => {
        const { accessory } = makeHarness({ '1': false, '2': false, '3': false, '4': false });
        const label = accessory.getService(Service.ServiceLabel);
        expect(label).toBeDefined();
        expect(label.getCharacteristic(Characteristic.ServiceLabelNamespace).value)
            .toBe(Characteristic.ServiceLabelNamespace.ARABIC_NUMERALS);
    });

    test('a single-valve system omits the ServiceLabel (no collection to label)', () => {
        const { accessory } = makeHarness({ '1': false }, { valveCount: 1 });
        expect(accessory.getService(Service.ServiceLabel)).toBeUndefined();
    });

    test('IrrigationSystem advertises the required characteristics', () => {
        const { accessory } = makeHarness({ '1': false });
        const irr = irrigation(accessory);
        expect(irr.getCharacteristic(Characteristic.ProgramMode).value).toBe(Characteristic.ProgramMode.NO_PROGRAM_SCHEDULED);
        expect(irr.getCharacteristic(Characteristic.Active).value).toBe(Characteristic.Active.INACTIVE);
        expect(irr.getCharacteristic(Characteristic.InUse).value).toBe(Characteristic.InUse.NOT_IN_USE);
    });

    test('noBattery omits the battery service', () => {
        const { accessory } = makeHarness({ '1': false }, { noBattery: true });
        expect(accessory.getService(Service.Battery)).toBeUndefined();
    });

    test('removes a stale rain sensor service left over from an older version', () => {
        const { instance, accessory } = makeHarness({ '1': false });
        // An accessory cached by an older plugin version may still carry the
        // ContactSensor/LeakSensor; reconciliation must drop it so the sprinkler
        // stays a clean, single-category tile.
        accessory.addService(Service.ContactSensor, 'Old Rain');
        accessory.addService(Service.LeakSensor, 'Old Leak');

        instance._verifyCachedPlatformAccessory();

        expect(accessory.getService(Service.ContactSensor)).toBeUndefined();
        expect(accessory.getService(Service.LeakSensor)).toBeUndefined();
    });
});

describe('IrrigationSystemAccessory — valve configuration', () => {
    test('defaults to four zones A–D on DP 1–4', () => {
        const { instance } = makeHarness();
        const cfgs = instance._getValveConfigs();
        expect(cfgs).toHaveLength(4);
        expect(cfgs.map(c => c.dp)).toEqual(['1', '2', '3', '4']);
        expect(cfgs.map(c => c.name)).toEqual(['Valve A', 'Valve B', 'Valve C', 'Valve D']);
    });

    test('valveCount controls the number of zones', () => {
        const { instance } = makeHarness({}, { valveCount: 2 });
        expect(instance._getValveConfigs().map(c => c.dp)).toEqual(['1', '2']);
    });

    test('a custom valves array maps names + data-points', () => {
        const { instance } = makeHarness({}, {
            valves: [{ name: 'Lawn', dp: 5 }, { name: 'Beds', dp: 7, defaultDuration: 1200 }],
        });
        const cfgs = instance._getValveConfigs();
        expect(cfgs).toHaveLength(2);
        expect(cfgs[0]).toMatchObject({ dp: '5', name: 'Lawn', index: 1 });
        expect(cfgs[1]).toMatchObject({ dp: '7', name: 'Beds', index: 2, duration: 1200 });
    });
});

describe('IrrigationSystemAccessory — valve activation & timer', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

    test('turning a zone on writes the DP (debounced) and starts the countdown', async () => {
        const { accessory, device } = makeHarness({ '1': false }, { defaultDuration: 600 });
        const v = valve(accessory, 1);

        v.getCharacteristic(Characteristic.Active).triggerSet(1);

        // Optimistic UI updates immediately…
        expect(v.getCharacteristic(Characteristic.Active).value).toBe(1);
        expect(v.getCharacteristic(Characteristic.InUse).value).toBe(1);
        expect(v.getCharacteristic(Characteristic.RemainingDuration).value).toBe(600);
        // …but the device write is debounced.
        expect(device.update).not.toHaveBeenCalled();

        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('the zone auto-shuts-off when the timer expires', () => {
        const { accessory, device } = makeHarness({ '1': false }, { defaultDuration: 60 });
        const v = valve(accessory, 1);
        v.getCharacteristic(Characteristic.Active).triggerSet(1);

        jest.advanceTimersByTime(500);     // flush the on-write
        expect(device.update).toHaveBeenLastCalledWith({ '1': true });

        device.emitChange({ '1': true });

        jest.advanceTimersByTime(60 * 1000); // duration elapses
        expect(v.getCharacteristic(Characteristic.RemainingDuration).value).toBe(0);
        jest.advanceTimersByTime(500);     // flush the off-write
        expect(device.update).toHaveBeenLastCalledWith({ '1': false });

        // It's only shown as closed once the device says so.
        expect(v.getCharacteristic(Characteristic.InUse).value).toBe(1);
        device.emitChange({ '1': false });
        expect(v.getCharacteristic(Characteristic.Active).value).toBe(0);
        expect(v.getCharacteristic(Characteristic.InUse).value).toBe(0);
    });

    test('RemainingDuration counts down from the stored end time', () => {
        const { accessory } = makeHarness({ '1': false }, { defaultDuration: 600 });
        const v = valve(accessory, 1);
        v.getCharacteristic(Characteristic.Active).triggerSet(1);

        jest.advanceTimersByTime(120 * 1000);
        const remaining = v.getCharacteristic(Characteristic.RemainingDuration).triggerGet();
        expect(remaining).toBeGreaterThanOrEqual(479);
        expect(remaining).toBeLessThanOrEqual(480);
    });

    test('a duration of 0 runs indefinitely — no timer, no countdown', () => {
        const { accessory, device } = makeHarness({ '1': false }, { defaultDuration: 0 });
        const v = valve(accessory, 1);
        v.getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledWith({ '1': true });

        // Far in the future, the zone is still running and never auto-closed.
        jest.advanceTimersByTime(24 * 3600 * 1000);
        expect(v.getCharacteristic(Characteristic.InUse).value).toBe(1);
        expect(v.getCharacteristic(Characteristic.RemainingDuration).value).toBe(0);
        expect(device.update).toHaveBeenCalledTimes(1); // never wrote an "off"
    });

    test('turning a running zone off clears the timer and writes false', () => {
        const { accessory, device } = makeHarness({ '1': false }, { defaultDuration: 600 });
        const v = valve(accessory, 1);
        v.getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);

        v.getCharacteristic(Characteristic.Active).triggerSet(0);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenLastCalledWith({ '1': false });
        expect(v.getCharacteristic(Characteristic.RemainingDuration).value).toBe(0);

        // The original auto-off timer must not fire later.
        const calls = device.update.mock.calls.length;
        jest.advanceTimersByTime(600 * 1000);
        expect(device.update.mock.calls.length).toBe(calls);
    });

    test('valve Active onGet reports the optimistic value, not the lagging device state (no flicker)', () => {
        // Cloud devices don't advance device.state until the realtime stream
        // echoes the write back. Emulate that (update is a no-op on state) and
        // confirm a freshly-pressed valve keeps reading ON instead of briefly
        // reverting to the pre-press value.
        const { accessory, device } = makeHarness({ '1': false }, { defaultDuration: 0 });
        device.update.mockImplementation(() => true);
        const v = valve(accessory, 1);

        v.getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);

        expect(device.state['1']).toBe(false); // not echoed yet
        expect(v.getCharacteristic(Characteristic.Active).triggerGet()).toBe(Characteristic.Active.ACTIVE);
    });

    test('system Active onGet reports the cached aggregate, not the lagging device state', () => {
        const { accessory, device } = makeHarness({ '1': false, '2': false }, { defaultDuration: 0 });
        device.update.mockImplementation(() => true);
        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);

        expect(irrigation(accessory).getCharacteristic(Characteristic.Active).triggerGet())
            .toBe(Characteristic.Active.ACTIVE);
    });

    test('Active onGet still throws while disconnected (HomeKit shows "No Response")', () => {
        const { accessory, device } = makeHarness({ '1': false });
        device.connected = false;
        expect(() => valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerGet()).toThrow();
    });
});

describe('IrrigationSystemAccessory — write batching (one Tuya command)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

    test('two zones toggled within the window collapse into a single device.update', () => {
        const { accessory, device } = makeHarness({ '1': false, '2': false }, { defaultDuration: 0 });
        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        valve(accessory, 2).getCharacteristic(Characteristic.Active).triggerSet(1);

        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '2': true });
    });

    test('writes are dropped when the device goes offline before they are sent', () => {
        const { accessory, device } = makeHarness({ '1': false }, { defaultDuration: 0 });
        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        device.connected = false;
        jest.advanceTimersByTime(500);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('a zone is switched off on time while only the cloud\'s realtime connection is lost', () => {
        const { device } = makeHarness({ '1': true }, { defaultDuration: 60 });
        jest.advanceTimersByTime(59 * 1000);
        device.update.mockClear();

        device.connected = false;
        device.acceptsCommands = true;
        jest.advanceTimersByTime(2000);
        expect(device.update).toHaveBeenCalledWith({ '1': false });
    });
});

describe('IrrigationSystemAccessory — master (whole-system) toggle', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

    test('system OFF closes every open zone in one command', () => {
        const { accessory, device } = makeHarness({ '1': true, '2': true, '3': false, '4': false }, { defaultDuration: 0 });
        irrigation(accessory).getCharacteristic(Characteristic.Active).triggerSet(0);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': false, '2': false });
    });

    test('system ON opens every closed zone in one command', () => {
        const { accessory, device } = makeHarness({ '1': false, '2': false, '3': false, '4': false }, { defaultDuration: 0 });
        irrigation(accessory).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '2': true, '3': true, '4': true });
    });

    test('masterTurnsOnAllZones=false makes ON a passive enable (no writes)', () => {
        const { accessory, device } = makeHarness({ '1': false, '2': false }, { masterTurnsOnAllZones: false });
        irrigation(accessory).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).not.toHaveBeenCalled();
    });
});

describe('IrrigationSystemAccessory — aggregation', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

    test('the system reports IN_USE/ACTIVE whenever a zone runs', () => {
        const { accessory } = makeHarness({ '1': false }, { defaultDuration: 600 });
        const irr = irrigation(accessory);
        expect(irr.getCharacteristic(Characteristic.InUse).value).toBe(Characteristic.InUse.NOT_IN_USE);

        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        expect(irr.getCharacteristic(Characteristic.InUse).value).toBe(Characteristic.InUse.IN_USE);
        expect(irr.getCharacteristic(Characteristic.Active).value).toBe(Characteristic.Active.ACTIVE);
    });
});

describe('IrrigationSystemAccessory — device-side change reflection', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

    test('a physical switch toggle is mirrored into HomeKit and arms the timer', () => {
        const { accessory, device } = makeHarness({ '1': false }, { defaultDuration: 600 });
        const v = valve(accessory, 1);

        device.emitChange({ '1': true });
        expect(v.getCharacteristic(Characteristic.Active).value).toBe(1);
        expect(v.getCharacteristic(Characteristic.InUse).value).toBe(1);
        expect(v.getCharacteristic(Characteristic.RemainingDuration).value).toBe(600);
    });

    test('battery telemetry updates the corresponding characteristics', () => {
        const { accessory, device } = makeHarness({ '46': 80 });
        device.emitChange({ '46': 10 });

        const battery = accessory.getService(Service.Battery);
        expect(battery.getCharacteristic(Characteristic.BatteryLevel).value).toBe(10);
        expect(battery.getCharacteristic(Characteristic.StatusLowBattery).value).toBe(Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW);
    });
});

describe('IrrigationSystemAccessory — native (hardware) countdown', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

    /* --- data-point resolution --- */

    test('derives each zone\'s countdown data-point as its switch dp + 16 by default', () => {
        const { instance } = makeHarness();
        expect(instance._getValveConfigs().map(c => c.dpCountdown)).toEqual(['17', '18', '19', '20']);
    });

    test('a custom zone may map an explicit countdown data-point', () => {
        const { instance } = makeHarness({}, { valves: [{ name: 'Lawn', dp: 'switch_1', dpCountdown: 'countdown_1' }] });
        const cfg = instance._getValveConfigs()[0];
        expect(cfg.dpCountdown).toBe('countdown_1');
        expect(cfg.countdownConfigured).toBe(true);
    });

    test('a code-addressed zone gets no default countdown dp (must be set explicitly)', () => {
        const { instance } = makeHarness({}, { valves: [{ name: 'Lawn', dp: 'switch_1' }] });
        expect(instance._getValveConfigs()[0].dpCountdown).toBe('');
    });

    /* --- seconds <-> minutes conversion --- */

    test('converts SetDuration seconds to whole countdown minutes, never 0 for a real run', () => {
        const { instance } = makeHarness({ '1': false, '17': 10 });
        expect(instance._durationToCountdownMinutes(0)).toBe(0);        // indefinite stays indefinite
        expect(instance._durationToCountdownMinutes(30)).toBe(1);       // sub-minute rounds up to 1, not 0
        expect(instance._durationToCountdownMinutes(600)).toBe(10);
        expect(instance._durationToCountdownMinutes(5400)).toBe(90);
        expect(instance._durationToCountdownMinutes(999999)).toBe(120); // capped at the 120-min hardware max
    });

    /* --- THE pool-flood regression: writing a countdown opens the zone, so it
     *     must never be written while a zone is off or on connect --- */

    test('on connect, zones sitting at countdown 0 are NEVER written to (must not open them)', () => {
        const { device } = makeHarness(
            { '1': false, '2': false, '3': false, '4': false, '17': 0, '18': 0, '19': 0, '20': 0 },
            { defaultDuration: 600 }
        );
        jest.advanceTimersByTime(2000);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('editing the Duration while a zone is OFF does not write to the device', () => {
        const { accessory, device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 600 });
        valve(accessory, 1).getCharacteristic(Characteristic.SetDuration).triggerSet(1800);
        jest.advanceTimersByTime(2000);
        expect(device.update).not.toHaveBeenCalled();
        // The new duration is remembered (read back via the getter) for the next switch-on.
        expect(valve(accessory, 1).getCharacteristic(Characteristic.SetDuration).triggerGet()).toBe(1800);
    });

    /* --- turning a zone on hands the device its own timer (the offline safety net) --- */

    test('turning a zone on sends the hardware countdown alongside the switch (one command)', () => {
        const { accessory, device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 600 });
        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(1);
        // The countdown rides along so the device closes the valve itself even if
        // Homebridge/the network drops while it's running.
        expect(device.update).toHaveBeenCalledWith({ '1': true, '17': 10 });
    });

    test('master ON hands every zone its hardware countdown in one command', () => {
        const { accessory, device } = makeHarness(
            { '1': false, '2': false, '3': false, '4': false, '17': 0, '18': 0, '19': 0, '20': 0 },
            { defaultDuration: 600 }
        );
        irrigation(accessory).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '2': true, '3': true, '4': true, '17': 10, '18': 10, '19': 10, '20': 10 });
    });

    test('an indefinite duration turns the zone on with an unbounded (0) countdown', () => {
        const { accessory, device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 0 });
        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '17': 0 });
    });

    test('a sub-minute duration turns the zone on with a 1-min countdown, never 0', () => {
        const { accessory, device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 30 });
        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '17': 1 });
    });

    test('changing the Duration while a zone is RUNNING re-bases the hardware countdown', () => {
        const { accessory, device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 600 });
        const v = valve(accessory, 1);
        v.getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        device.update.mockClear();
        v.getCharacteristic(Characteristic.SetDuration).triggerSet(1200);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledWith({ '17': 20 });
    });

    test('the software timer still closes the zone after the duration, even with a hardware countdown set', () => {
        // Belt-and-suspenders: if the hardware countdown is unreliable (e.g. the
        // device clears it mid-run), Homebridge itself still switches the zone off
        // once the duration elapses — independent of the hardware countdown.
        const { accessory, device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 60 });
        const v = valve(accessory, 1);
        v.getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledWith({ '1': true, '17': 1 }); // on + 1-min hardware countdown
        device.update.mockClear();

        jest.advanceTimersByTime(60 * 1000);   // the HomeKit duration elapses
        expect(v.getCharacteristic(Characteristic.RemainingDuration).value).toBe(0);
        jest.advanceTimersByTime(500);         // flush the off-write
        expect(device.update).toHaveBeenCalledWith({ '1': false });
    });

    /* --- zones turned on at the device (physical button / Tuya app) --- */

    test('a zone switched on at the device with no countdown is given one so it still auto-closes', () => {
        const { device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 600 });
        device.update.mockClear();
        device.emitChange({ '1': true });               // external on; device countdown still 0
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledWith({ '17': 10 });
    });

    test('a zone switched on at the device with a valid countdown is left as the device set it', () => {
        const { device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 600 });
        device.update.mockClear();
        device.emitChange({ '1': true, '17': 5 });      // external on with its own 5-min run
        jest.advanceTimersByTime(500);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('an externally-started zone is left alone when its HomeKit duration is indefinite', () => {
        const { device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 0 });
        device.update.mockClear();
        device.emitChange({ '1': true });
        jest.advanceTimersByTime(500);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('a zone already running at startup with no countdown is given one (offline-safe)', () => {
        const { device } = makeHarness({ '1': true, '17': 0 }, { defaultDuration: 600 });
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledWith({ '17': 10 });
    });

    /* --- opt-out & unsupported devices --- */

    test('nativeCountdown:false never touches the countdown data-point', () => {
        const { accessory, device } = makeHarness({ '1': false, '17': 0 }, { defaultDuration: 600, nativeCountdown: false });
        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('a device that reports no countdown data-point is unaffected (software timer only)', () => {
        const { accessory, device } = makeHarness({ '1': false }, { defaultDuration: 600 });
        valve(accessory, 1).getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });
});

describe('IrrigationSystemAccessory — battery mapping', () => {
    test('clamps the level into 0–100', () => {
        const { instance } = makeHarness();
        expect(instance._batteryLevel(150)).toBe(100);
        expect(instance._batteryLevel(-5)).toBe(0);
        expect(instance._batteryLevel('42')).toBe(42);
        expect(instance._batteryLevel(undefined)).toBe(0);
    });

    test('low-battery threshold (default 20%) is inclusive', () => {
        const { instance } = makeHarness();
        expect(instance._lowBattery(21)).toBe(Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL);
        expect(instance._lowBattery(20)).toBe(Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW);
        expect(instance._lowBattery(5)).toBe(Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW);
    });

    test('the low-battery threshold is configurable', () => {
        const { instance } = makeHarness({}, { lowBatteryThreshold: 10 });
        expect(instance._lowBattery(15)).toBe(Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL);
        expect(instance._lowBattery(10)).toBe(Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW);
    });
});

describe('IrrigationSystemAccessory — charging state', () => {
    test('maps the charging data-point: true → CHARGING, false → NOT_CHARGING', () => {
        const { instance } = makeHarness();
        expect(instance._chargingState(true)).toBe(Characteristic.ChargingState.CHARGING);
        expect(instance._chargingState(false)).toBe(Characteristic.ChargingState.NOT_CHARGING);
    });

    test('falls back to NOT_CHARGEABLE when the device reports no charging data-point', () => {
        const { instance } = makeHarness();
        expect(instance._chargingState(undefined)).toBe(Characteristic.ChargingState.NOT_CHARGEABLE);
    });

    test('reflects the initial charging data-point onto the Battery service', () => {
        const { accessory } = makeHarness({ '46': 80, '101': true });
        const battery = accessory.getService(Service.Battery);
        expect(battery.getCharacteristic(Characteristic.ChargingState).value).toBe(Characteristic.ChargingState.CHARGING);
    });

    test('updates ChargingState when the device reports a charging change', () => {
        const { accessory, device } = makeHarness({ '46': 80, '101': false });
        const battery = accessory.getService(Service.Battery);
        expect(battery.getCharacteristic(Characteristic.ChargingState).value).toBe(Characteristic.ChargingState.NOT_CHARGING);

        device.emitChange({ '101': true });
        expect(battery.getCharacteristic(Characteristic.ChargingState).value).toBe(Characteristic.ChargingState.CHARGING);
    });
});

describe('IrrigationSystemAccessory — rain sensor (LeakDetected)', () => {
    test('exposes LeakDetected on the IrrigationSystem service itself (no separate sensor service)', () => {
        const { accessory } = makeHarness({ '1': false, '49': 'no_rain' });
        const irr = irrigation(accessory);
        expect(irr.getCharacteristic(Characteristic.LeakDetected).value)
            .toBe(Characteristic.LeakDetected.LEAK_NOT_DETECTED);
        // A standalone sensor service would fragment the sprinkler tile — it must
        // never be created; the state rides on the system service instead.
        expect(accessory.getService(Service.LeakSensor)).toBeUndefined();
        expect(accessory.getService(Service.ContactSensor)).toBeUndefined();
    });

    test('reports a leak while the device reports "rain"', () => {
        const { accessory } = makeHarness({ '1': false, '49': 'rain' });
        expect(irrigation(accessory).getCharacteristic(Characteristic.LeakDetected).value)
            .toBe(Characteristic.LeakDetected.LEAK_DETECTED);
    });

    test('defaults to "no leak" when the device never reports the rain sensor', () => {
        const { accessory } = makeHarness({ '1': false });
        expect(irrigation(accessory).getCharacteristic(Characteristic.LeakDetected).value)
            .toBe(Characteristic.LeakDetected.LEAK_NOT_DETECTED);
    });

    test('a device-side rain change is mirrored onto LeakDetected', () => {
        const { accessory, device } = makeHarness({ '1': false, '49': 'no_rain' });
        const leak = irrigation(accessory).getCharacteristic(Characteristic.LeakDetected);

        device.emitChange({ '49': 'rain' });
        expect(leak.value).toBe(Characteristic.LeakDetected.LEAK_DETECTED);

        device.emitChange({ '49': 'no_rain' });
        expect(leak.value).toBe(Characteristic.LeakDetected.LEAK_NOT_DETECTED);
    });

    test('onGet reflects the live device state', () => {
        const { accessory, device } = makeHarness({ '1': false, '49': 'no_rain' });
        const leak = irrigation(accessory).getCharacteristic(Characteristic.LeakDetected);
        device.state['49'] = 'rain';
        expect(leak.triggerGet()).toBe(Characteristic.LeakDetected.LEAK_DETECTED);
    });

    test('onGet throws while disconnected (HomeKit shows "No Response")', () => {
        const { accessory, device } = makeHarness({ '1': false, '49': 'no_rain' });
        device.connected = false;
        expect(() => irrigation(accessory).getCharacteristic(Characteristic.LeakDetected).triggerGet()).toThrow();
    });

    test('_leakDetected maps only "rain" (case/space-insensitive) to a leak', () => {
        const { instance } = makeHarness({ '1': false });
        expect(instance._leakDetected('rain')).toBe(Characteristic.LeakDetected.LEAK_DETECTED);
        expect(instance._leakDetected(' RAIN ')).toBe(Characteristic.LeakDetected.LEAK_DETECTED);
        expect(instance._leakDetected('no_rain')).toBe(Characteristic.LeakDetected.LEAK_NOT_DETECTED);
        expect(instance._leakDetected(undefined)).toBe(Characteristic.LeakDetected.LEAK_NOT_DETECTED);
        expect(instance._leakDetected(null)).toBe(Characteristic.LeakDetected.LEAK_NOT_DETECTED);
    });

    test('a custom dpRainState data-point (e.g. a Tuya code) is honoured', () => {
        const { accessory, device } = makeHarness(
            { '1': false, rain_sensor_state: 'rain' },
            { dpRainState: 'rain_sensor_state' }
        );
        const leak = irrigation(accessory).getCharacteristic(Characteristic.LeakDetected);
        expect(leak.value).toBe(Characteristic.LeakDetected.LEAK_DETECTED);

        device.emitChange({ rain_sensor_state: 'no_rain' });
        expect(leak.value).toBe(Characteristic.LeakDetected.LEAK_NOT_DETECTED);
    });
});

describe('IrrigationSystemAccessory — data-points addressed by code', () => {
    // The accessory is transport-agnostic: a data-point may be a numeric id or a
    // Tuya "code". The LAN+cloud TuyaDevice keeps state dual-keyed and translates
    // writes, so irrigation has no cloud-specific logic — it just uses the dp
    // strings it's given. A device reached over the cloud commonly addresses its
    // zones as switch_1.. and battery as battery_percentage.
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

    test('an explicit valve list may use string codes', () => {
        const { accessory, device } = makeHarness(
            { zone_a: false, zone_b: false, battery_percentage: 50 },
            { valves: [{ name: 'A', dp: 'zone_a' }, { name: 'B', dp: 'zone_b' }], dpBattery: 'battery_percentage' }
        );
        expect(valve(accessory, 'zone_a')).toBeTruthy();
        valve(accessory, 'zone_b').getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledWith({ zone_b: true });
    });

    test('battery can be read from a code data-point', () => {
        const { accessory } = makeHarness(
            { zone_a: false, battery_percentage: 99 },
            { valves: [{ name: 'A', dp: 'zone_a' }], dpBattery: 'battery_percentage' }
        );
        expect(accessory.getService(Service.Battery).getCharacteristic(Characteristic.BatteryLevel).value).toBe(99);
    });

    test('a device-side change keyed by code is reflected in HomeKit', () => {
        const { accessory, device } = makeHarness(
            { zone_a: false, zone_b: false },
            { valves: [{ name: 'A', dp: 'zone_a' }, { name: 'B', dp: 'zone_b' }], noBattery: true }
        );
        device.emitChange({ zone_b: true });
        expect(valve(accessory, 'zone_b').getCharacteristic(Characteristic.Active).value).toBe(Characteristic.Active.ACTIVE);
    });

    test('turning a zone off still writes false when the device never echoed the "on"', () => {
        // A device (notably over the cloud) may not optimistically advance `state`;
        // it only moves when the device confirms. A follow-up "off" must STILL be
        // sent — otherwise the valve stays open while HomeKit shows it closed (the
        // exact "can turn on but not off" report).
        const { accessory, device } = makeHarness(
            { zone_a: false },
            { valves: [{ name: 'A', dp: 'zone_a' }], noBattery: true, defaultDuration: 0 }
        );
        device.update.mockImplementation(() => true); // writes never touch state
        const v = valve(accessory, 'zone_a');

        v.getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenLastCalledWith({ zone_a: true });

        v.getCharacteristic(Characteristic.Active).triggerSet(0);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenLastCalledWith({ zone_a: false });
    });

    test('master OFF closes zones the device has not echoed as open', () => {
        const { accessory, device } = makeHarness(
            { zone_a: false, zone_b: false },
            { valves: [{ name: 'A', dp: 'zone_a' }, { name: 'B', dp: 'zone_b' }], noBattery: true, defaultDuration: 0 }
        );
        device.update.mockImplementation(() => true); // writes never touch state

        valve(accessory, 'zone_a').getCharacteristic(Characteristic.Active).triggerSet(1);
        valve(accessory, 'zone_b').getCharacteristic(Characteristic.Active).triggerSet(1);
        jest.advanceTimersByTime(500);

        irrigation(accessory).getCharacteristic(Characteristic.Active).triggerSet(0);
        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenLastCalledWith({ zone_a: false, zone_b: false });
    });
});
