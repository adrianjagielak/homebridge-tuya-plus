'use strict';

// A valve whose "off" gets lost keeps the water running. These tests run the valve
// accessories on the real transport classes. Only the socket and the cloud API are
// replaced, by a line to simulated valves that can fail in the ways a real one does.

const EventEmitter = require('events');
const IrrigationSystemAccessory = require('../lib/IrrigationSystemAccessory');
const TuyaAccessory = require('../lib/TuyaAccessory');
const TuyaDevice = require('../lib/TuyaDevice');
const ValveAccessory = require('../lib/ValveAccessory');
const { HAP } = require('./support/mocks');

const { Service, Characteristic } = HAP;
const { Active, InUse, RemainingDuration, SetDuration } = Characteristic;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LATENCY = 20;

const wait = ms => jest.advanceTimersByTimeAsync(ms);

// Behaves like a HAP characteristic: 'change' fires only for a different value.
class FakeCharacteristic extends EventEmitter {
    constructor() {
        super();
        this.value = null;
        this.history = [];
    }
    updateValue(value) {
        const newValue = typeof value === 'boolean' ? Number(value) : value;
        const oldValue = this.value;
        this.value = newValue;
        if (newValue !== oldValue) {
            this.history.push(newValue);
            this.emit('change', { oldValue, newValue });
        }
        return this;
    }
    setValue(value) { return this.updateValue(value); }
    setProps() { return this; }
    onGet(fn) { this.get = fn; return this; }
    onSet(fn) { this.set = fn; return this; }
    // HAP takes over what a read returns, and tells listeners if it's different.
    async read() {
        return this.updateValue(await this.get()).value;
    }
    // What Homebridge does with a write from HomeKit.
    async write(value) {
        await this.set(value);
        this.updateValue(value);
    }
}

function fakeAccessory(types) {
    const services = [];
    const addService = (type, displayName, subtype) => {
        const characteristics = new Map();
        const service = {
            UUID: type.UUID, displayName, subtype,
            setPrimaryService() {},
            addLinkedService() {},
            getCharacteristic(c) {
                if (!characteristics.has(c)) characteristics.set(c, new FakeCharacteristic());
                return characteristics.get(c);
            }
        };
        services.push(service);
        return service;
    };
    types.forEach(type => addService(type, 'Garden'));
    return {
        context: {}, services, addService,
        on() {},
        getService: type => services.find(s => s.UUID === type.UUID),
        getServiceById: (type, subtype) => services.find(s => s.UUID === type.UUID && s.subtype === subtype),
        removeService() {}
    };
}

// Switches are data points 1-16 and their countdowns 17-32, as on the real timers.
const codeOf = dp => dp < 17 ? `switch_${dp}` : `countdown_${dp - 16}`;
const dpOf = code => String(code.startsWith('switch_') ? Number(code.slice(7)) : Number(code.slice(10)) + 16);

// The device itself. It has the data points in `state` and no others.
//
// A `line` is what connects it to one transport. Its `fault`:
//   'rejects'   commands are refused
//   'swallows'  commands and queries disappear, as on a connection whose other end is gone
//   'mute'      commands arrive, but nothing comes back
class FakeValves {
    constructor(state) {
        this.state = { ...state };
        this.lines = [];
    }
    addLine(receive) {
        const line = { receive, fault: null, connected: true, commands: [], delay: LATENCY, leavesOut: [] };
        this.lines.push(line);
        return line;
    }
    // Something happens at the device: a command, its button, its own countdown.
    // Switches are reported as booleans, whatever was sent.
    change(dps) {
        const changed = {};
        Object.keys(dps).filter(dp => dp in this.state).forEach(dp => { changed[dp] = dp < 17 ? !!dps[dp] : dps[dp]; });
        Object.assign(this.state, changed);
        this.lines.forEach(line => { if (line.connected && !line.fault) line.receive(changed); });
    }
    // The answer to a query.
    read(line) {
        return Object.fromEntries(Object.entries(this.state).filter(([dp]) => !line.leavesOut.includes(dp)));
    }
}

function setUp(Accessory, { state, context, cloud: hasCloud = false, lan: hasLan = true, hide = [] }) {
    const log = Object.assign(jest.fn(), { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() });
    const valves = new FakeValves(state);
    const lines = {};

    const cloudProps = {};
    if (hasCloud) {
        let onStatus = () => {};
        const cloud = lines.cloud = valves.addLine(dps => {
            if (!cloud.isStreamDown) onStatus(Object.keys(dps).map(dp => ({ code: codeOf(dp), value: dps[dp] })));
        });
        const messaging = cloudProps.messaging = Object.assign(new EventEmitter(), {
            connected: true,
            lost: false,
            subscribeDevice: (id, fn) => { onStatus = fn; }
        });
        // As TuyaCloudMessaging does: nothing arrives anymore, and it's noticed later.
        cloud.loseStream = async () => {
            cloud.isStreamDown = true;
            await wait(10 * SECOND);
            Object.assign(messaging, { connected: false, lost: true });
            messaging.emit('offline');
        };
        cloud.restoreStream = () => {
            cloud.isStreamDown = false;
            Object.assign(messaging, { connected: true, lost: false });
            messaging.emit('online');
        };
        cloud.online = true;
        cloudProps.cloudApi = cloud.api = {
            isConfigured: () => true,
            getDeviceInfo: async () => ({ online: cloud.online }),
            getShadowProperties: async () => {
                if (cloud.fault) throw new Error('no answer');
                const state = { ...valves.read(cloud), ...cloud.shadow }; // `shadow` is what Tuya still has wrong
                if (cloud.readDelay) await new Promise(resolve => setTimeout(resolve, cloud.readDelay));
                return Object.keys(state).map(dp => ({ code: codeOf(dp), dp_id: Number(dp), value: state[dp] }));
            },
            sendCommands: async (id, commands) => {
                const dps = Object.fromEntries(commands.map(({ code, value }) => [dpOf(code), value]));
                cloud.commands.push(dps);
                await new Promise(resolve => setTimeout(resolve, cloud.delay));
                if (cloud.fault === 'rejects' || !cloud.connected) throw new Error('device is offline (code 2001)');
                if (Object.keys(dps).some(dp => !(dp in valves.state))) throw new Error('command or value not support (code 2008)');
                valves.change(dps);
                return true;
            }
        };
        const setReachable = value => ['connected', 'acceptsCommands'].forEach(property => {
            Object.defineProperty(device.cloud, property, { value, configurable: true });
        });
        cloud.disconnect = () => {
            cloud.connected = false;
            setReachable(false);
        };
        cloud.reconnect = () => {
            Object.assign(cloud, { connected: true, fault: null });
            setReachable(true);
        };
    }

    const device = new TuyaDevice({ id: 'dev1', key: '0123456789abcdef', name: 'Garden', version: '3.3', log, connect: false, ...cloudProps, ...context });

    const accessory = fakeAccessory(Accessory === ValveAccessory ? [Service.Valve] : []);
    const platform = { log, api: { hap: HAP }, registerPlatformAccessories() {}, reportSetupFailure(_, ex) { throw ex; } };

    if (hasLan) {
        const lan = lines.lan = valves.addLine(dps => device.lan._handleDps({ dps }));
        lan.leavesOut = hide;
        jest.spyOn(TuyaAccessory.prototype, '_connect').mockImplementation(function() {
            this.connected = true;
            this.emit('connect');
            this.update();
        });
        jest.spyOn(TuyaAccessory.prototype, '_send').mockImplementation(({ cmd, data }) => {
            if (!lan.connected) return false;
            if (cmd === 7) lan.commands.push(data.dps);
            if (lan.fault === 'swallows') return true;
            setTimeout(() => {
                if (cmd === 7 && lan.fault !== 'rejects') valves.change(data.dps);
                if (cmd === 10 && !lan.fault && lan.connected) lan.receive(valves.read(lan));
            }, lan.delay);
            return lan.fault !== 'rejects';
        });
        lan.disconnect = () => { lan.connected = device.lan.connected = false; };
        lan.reconnect = () => {
            Object.assign(lan, { connected: true, fault: null });
            device.lan._connect();
        };
    }

    new Accessory(platform, accessory, device, false);
    if (hasLan) device.attachLan({ ip: '192.0.2.1' });
    return { log, valves, device, accessory, ...lines };
}

const messages = fn => fn.mock.calls.map(([line]) => line);
const offs = (line, dp = '1') => line.commands.filter(dps => dps[dp] === false).length;

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('watervalve: "off" at the end of the run timer', () => {
    const valve = async (options = {}) => {
        const setup = setUp(ValveAccessory, { state: { 1: false }, ...options, context: { defaultDuration: 60, ...options.context } });
        await wait(SECOND);
        setup.log.info.mockClear();
        return { ...setup, char: type => setup.accessory.getService(Service.Valve).getCharacteristic(type) };
    };
    // Ends one second into the run.
    const running = async options => {
        const setup = await valve(options);
        const turnedOn = setup.char(Active).write(1);
        await wait(SECOND);
        await turnedOn;
        expect(setup.valves.state[1]).toBe(true);
        expect(setup.char(InUse).value).toBe(1);
        return setup;
    };

    test('is sent once when it gets through', async () => {
        const { lan, valves, char, log } = await running();
        await wait(5 * MINUTE);

        expect(valves.state[1]).toBe(false);
        expect(offs(lan)).toBe(1);
        expect(char(Active).history).toEqual([0, 1, 0]);
        expect(char(InUse).history).toEqual([0, 1, 0]);
        expect(log.warn).not.toHaveBeenCalled();
        expect(log.info).not.toHaveBeenCalled();
    });

    test('is sent when an offline valve is back, although its state did not change', async () => {
        const { lan, valves, char, log } = await running();
        lan.disconnect();
        await wait(60 * MINUTE);

        // HomeKit isn't told that the water stopped.
        expect(char(Active).value).toBe(1);
        expect(char(InUse).value).toBe(1);
        expect(char(RemainingDuration).value).toBe(0);
        expect(messages(log.warn)).toEqual([expect.stringMatching(/^Garden: .*water may still be running/)]);

        lan.reconnect();
        await wait(3 * SECOND);
        expect(valves.state[1]).toBe(false);
        expect(offs(lan)).toBe(1);
        expect(char(Active).value).toBe(0);
        expect(char(InUse).value).toBe(0);
        expect(messages(log.info)).toEqual(['Garden: the valve is closed now.']);
        expect(log.warn).toHaveBeenCalledTimes(1);
    });

    test('is also sent again after a run that was already going at startup', async () => {
        const { lan, valves, char } = await valve({ state: { 1: true } });
        lan.disconnect();
        await wait(2 * MINUTE);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
        expect(char(InUse).value).toBe(0);
    });

    test('is also sent again after a run whose duration was changed', async () => {
        const { lan, valves, char } = await running();
        char(SetDuration).updateValue(300);
        lan.disconnect();
        await wait(6 * MINUTE);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test('a device that only recycles its connection causes no warning', async () => {
        const { lan, valves, log } = await running();
        await wait(57 * SECOND);
        lan.disconnect();
        await wait(6 * SECOND);
        lan.reconnect();
        await wait(MINUTE);

        expect(valves.state[1]).toBe(false);
        expect(log.warn).not.toHaveBeenCalled();
    });

    test('is retried less and less often while the connected device rejects it', async () => {
        const { lan, valves, char, log } = await running();
        lan.fault = 'rejects';
        await wait(60 * MINUTE);
        expect(char(Active).history).toEqual([0, 1]);
        expect(offs(lan)).toBeGreaterThan(20);
        expect(offs(lan)).toBeLessThan(45);
        expect(log.warn).toHaveBeenCalledTimes(1);

        lan.fault = null;
        await wait(2 * MINUTE);
        expect(valves.state[1]).toBe(false);
        expect(char(Active).value).toBe(0);
    });

    test('is sent again when a dying connection took it without delivering it', async () => {
        const { lan, valves, char, log } = await running();
        lan.fault = 'swallows';
        await wait(95 * SECOND);
        expect(offs(lan)).toBe(2);
        expect(char(Active).history).toEqual([0, 1]); // never claims to be closed
        expect(char(InUse).history).toEqual([0, 1]);
        expect(log.warn).toHaveBeenCalledTimes(1);

        lan.disconnect();
        await wait(5 * SECOND);
        lan.reconnect();
        await wait(3 * SECOND);
        expect(valves.state[1]).toBe(false);
        expect(char(Active).value).toBe(0);
    });

    test('is sent again when the connection is replaced before anyone notices it was dead', async () => {
        const { lan, valves } = await running();
        lan.fault = 'swallows';
        await wait(61 * SECOND);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test('a lost report of the closed valve is asked for instead of sending "off" again', async () => {
        const { lan, valves, char, log } = await running();
        lan.fault = 'mute';
        await wait(65 * SECOND);
        expect(valves.state[1]).toBe(false);
        expect(char(InUse).value).toBe(1);
        lan.fault = null;
        await wait(5 * MINUTE);

        expect(offs(lan)).toBe(1);
        expect(char(Active).value).toBe(0);
        expect(char(InUse).value).toBe(0);
        expect(log.warn).not.toHaveBeenCalled();
    });

    test('is dropped when the valve turns out to be closed', async () => {
        const { lan, valves, char } = await running();
        lan.disconnect();
        await wait(2 * MINUTE);
        valves.change({ 1: false });
        lan.reconnect();
        await wait(5 * MINUTE);

        expect(offs(lan)).toBe(0);
        expect(char(Active).value).toBe(0);
        expect(char(InUse).value).toBe(0);
    });

    test('never closes a run started at the device after the valve was closed', async () => {
        const { lan, valves, char } = await running({ context: { defaultDuration: 600 } });
        lan.fault = 'rejects';
        await wait(10 * MINUTE);
        const sent = offs(lan);
        lan.fault = null;
        valves.change({ 1: false });
        valves.change({ 1: true });
        await wait(9 * MINUTE);

        expect(valves.state[1]).toBe(true);
        expect(offs(lan)).toBe(sent);
        expect(char(InUse).value).toBe(1);

        await wait(2 * MINUTE); // it gets a run timer of its own
        expect(valves.state[1]).toBe(false);
    });

    test('never closes a run started from HomeKit, which gets a run timer of its own', async () => {
        const { lan, valves, char } = await running({ context: { defaultDuration: 600 } });
        lan.fault = 'rejects';
        await wait(10 * MINUTE);
        const sent = offs(lan);
        lan.fault = null;
        await char(Active).write(1);
        expect(char(RemainingDuration).value).toBe(600);
        await wait(9 * MINUTE);

        expect(offs(lan)).toBe(sent);
        expect(valves.state[1]).toBe(true);
        expect(char(InUse).value).toBe(1);

        await wait(2 * MINUTE);
        expect(valves.state[1]).toBe(false);
        expect(char(InUse).value).toBe(0);
    });

    test('stays pending when HomeKit fails to start a new run', async () => {
        const { lan, valves, char } = await running();
        lan.disconnect();
        await wait(2 * MINUTE);
        await expect(char(Active).write(1)).rejects.toBeInstanceOf(HAP.HapStatusError);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test('stays pending when only the duration is changed', async () => {
        const { lan, valves, char } = await running();
        lan.disconnect();
        await wait(2 * MINUTE);
        char(SetDuration).updateValue(1800);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test('a run whose start the device never reported is ended too', async () => {
        const { lan, valves, char } = await valve();
        lan.fault = 'mute';
        await char(Active).write(1);
        await wait(30 * SECOND);
        expect(valves.state[1]).toBe(true);
        expect(char(InUse).value).toBe(1);
        lan.fault = null;
        await wait(MINUTE);

        expect(valves.state[1]).toBe(false);
        expect(char(InUse).value).toBe(0);
    });

    test('reading characteristics never stops the timer', async () => {
        const { lan, valves, char } = await valve();
        lan.fault = 'mute';
        await char(Active).write(1);
        await wait(5 * SECOND);
        for (const type of [Active, InUse, RemainingDuration, SetDuration]) await char(type).read();
        expect(char(Active).value).toBe(1);
        expect(char(InUse).value).toBe(1);
        await wait(MINUTE);

        expect(valves.state[1]).toBe(false);
    });

    test('reading the duration for the first time does not make a run longer', async () => {
        const { valves, char } = await valve({ state: { 1: true } });
        await wait(50 * SECOND);
        await char(SetDuration).read();
        await wait(15 * SECOND);
        expect(valves.state[1]).toBe(false);
    });

    test('goes over the cloud when the LAN connection is gone', async () => {
        const { lan, cloud, valves, char } = await running({ cloud: true });
        lan.disconnect();
        cloud.disconnect();
        await wait(2 * MINUTE);
        expect(valves.state[1]).toBe(true);
        cloud.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
        expect(char(Active).value).toBe(0);
    });

    test('goes out during a cloud outage as long as commands get through, and a read confirms it', async () => {
        const { cloud, valves, device, char, log } = await running({ lan: false, cloud: true });
        await cloud.loseStream();
        expect(device.connected).toBe(false);
        await wait(MINUTE);

        expect(valves.state[1]).toBe(false);
        expect(offs(cloud)).toBe(1);
        expect(char(InUse).value).toBe(0);
        expect(log.warn).not.toHaveBeenCalled();
        cloud.restoreStream();
        await wait(MINUTE);
        expect(offs(cloud)).toBe(1);
    });

    test.each([
        ['is noticed before the run ends', 45],
        ["isn't noticed yet when the run ends", 58.5]
    ])('goes out after an internet outage that %s', async (_, start) => {
        const { cloud, valves, char, log } = await running({ lan: false, cloud: true });
        await wait(start * SECOND);
        cloud.fault = 'swallows';
        const fails = async () => { throw new Error('no internet'); };
        const { sendCommands, getDeviceInfo } = cloud.api;
        Object.assign(cloud.api, { sendCommands: fails, getDeviceInfo: fails });
        await cloud.loseStream();
        await wait(30 * MINUTE);
        expect(valves.state[1]).toBe(true);
        expect(char(InUse).history).toEqual([0, 1]);
        expect(messages(log.warn).filter(line => /water/.test(line))).toHaveLength(1);

        cloud.fault = null;
        Object.assign(cloud.api, { sendCommands, getDeviceInfo });
        cloud.restoreStream();
        await wait(5 * SECOND);
        expect(valves.state[1]).toBe(false);
        expect(char(InUse).value).toBe(0);
    });

    test('goes over the LAN as soon as it is back while the cloud rejects it', async () => {
        const { lan, cloud, valves } = await running({ cloud: true });
        lan.disconnect();
        cloud.fault = 'rejects';
        await wait(30 * MINUTE);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(offs(lan)).toBe(1);
        expect(valves.state[1]).toBe(false);
    });

    test.each([['during the run', 10 * SECOND], ['while "off" is pending', 2 * MINUTE]])(
        'an outdated value from the cloud does not count as closed %s', async (_, delay) => {
            const { lan, cloud, valves, device, char } = await valve({ cloud: true });
            cloud.fault = 'rejects'; // it still says the valve is closed, from before the run
            await char(Active).write(1);
            await wait(SECOND);
            lan.disconnect();
            await wait(delay);
            device.cloud._onRealtime([{ code: 'battery_percentage', value: 80 }]);
            await wait(2 * MINUTE);

            expect(valves.state[1]).toBe(true);
            expect(char(InUse).value).toBe(1);
            lan.reconnect();
            await wait(3 * SECOND);
            expect(valves.state[1]).toBe(false);
        });

    test('a cloud read that began before the run does not end it', async () => {
        const { lan, cloud, device, valves, char } = await valve({ cloud: true });
        cloud.readDelay = 5 * SECOND;
        device.cloud._catchupOnce();
        await char(Active).write(1);
        await wait(3 * SECOND);
        lan.disconnect();
        cloud.fault = 'mute'; // the read above is already under way
        await wait(20 * SECOND);
        expect(char(InUse).value).toBe(1);
        await wait(2 * MINUTE);

        expect(valves.state[1]).toBe(false);
    });

    test('what Tuya still has of a device it has lost does not count as closed', async () => {
        const { lan, cloud, valves, device } = await running({ cloud: true });
        lan.disconnect();
        cloud.fault = 'rejects';
        await wait(63 * SECOND);
        cloud.online = false;
        cloud.shadow = { 1: false };
        cloud.fault = null;
        cloud.connected = false;
        await device.cloud._refreshState();
        await wait(MINUTE);
        lan.reconnect();
        await wait(5 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test('a run that starts after the cloud confirmed what it knew already gets a timer', async () => {
        const { lan, cloud, valves, char } = await valve({ cloud: true });
        cloud.fault = 'mute';
        valves.change({ 1: true });
        await wait(SECOND);
        lan.disconnect();
        await wait(MINUTE);
        cloud.fault = null;
        valves.change({ 1: false }); // no change as far as the cloud is concerned
        await wait(SECOND);
        expect(char(InUse).value).toBe(0);
        valves.change({ 1: true });
        await wait(3 * MINUTE);

        expect(valves.state[1]).toBe(false);
    });

    test('an "off" still on its way over the cloud can not end a new run, even if the LAN is back first', async () => {
        const { lan, cloud, valves, char } = await running({ cloud: true, context: { defaultDuration: 600 } });
        lan.disconnect();
        cloud.delay = 5 * SECOND;
        await wait(10 * MINUTE);
        expect(offs(cloud)).toBe(1);
        lan.reconnect();
        await wait(2 * SECOND);
        const turnedOn = char(Active).write(1);
        await wait(MINUTE);
        await turnedOn;

        expect(valves.state[1]).toBe(true);
        expect(char(InUse).value).toBe(1);
        expect(char(RemainingDuration).value).toBe(600);
    });

    test('turning the valve on and off again while an "off" is on its way leaves it closed', async () => {
        const { lan, cloud, valves, char } = await running({ cloud: true });
        lan.disconnect();
        cloud.delay = 5 * SECOND;
        await wait(MINUTE);
        lan.reconnect();
        const writes = [char(Active).write(1), char(Active).write(0)];
        await wait(MINUTE);
        await Promise.all(writes);

        expect(lan.commands.filter(dps => dps[1])).toHaveLength(1); // only the first run
        expect(valves.state[1]).toBe(false);
        expect(char(Active).value).toBe(0);
        expect(char(InUse).value).toBe(0);
    });

    test.each([LATENCY, 3 * SECOND])('turning the valve off in HomeKit is sent once when it gets through (confirmed after %i ms)', async delay => {
        const { lan, valves, char, log } = await running();
        lan.delay = delay;
        await char(Active).write(0);
        await wait(5 * MINUTE);

        expect(lan.commands).toEqual([{ 1: 1 }, { 1: 0 }]);
        expect(valves.state[1]).toBe(false);
        expect(char(Active).history).toEqual([0, 1, 0]);
        expect(char(InUse).history).toEqual([0, 1, 0]);
        expect(log.warn).not.toHaveBeenCalled();
    });

    test('turning the valve off in HomeKit is not forgotten when it gets lost', async () => {
        const { lan, valves, char } = await running({ context: { defaultDuration: 3600 } });
        lan.fault = 'swallows';
        await char(Active).write(0);
        await wait(40 * SECOND);
        lan.disconnect();
        await wait(5 * SECOND);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
        expect(char(InUse).value).toBe(0);
    });

    test('turning the valve off in HomeKit is not forgotten when it fails', async () => {
        const { lan, valves, char } = await running({ context: { defaultDuration: 3600 } });
        lan.disconnect();
        await expect(char(Active).write(0)).rejects.toBeInstanceOf(HAP.HapStatusError);
        await wait(5 * SECOND);
        expect(char(Active).value).toBe(1);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
        expect(char(Active).value).toBe(0);
    });

    test('an "off" that waits behind an "on" in progress does not end the new run', async () => {
        const { cloud, valves, char } = await running({ lan: false, cloud: true, context: { defaultDuration: 600 } });
        cloud.fault = 'rejects';
        await wait(601 * SECOND);
        cloud.fault = null;
        cloud.delay = 10 * SECOND; // long enough for the next try to queue up
        const turnedOn = char(Active).write(1);
        await wait(MINUTE);
        await turnedOn;

        expect(valves.state[1]).toBe(true);
        expect(char(InUse).value).toBe(1);
    });

    test('a valve that is gone before it reports that it opened is closed when it is back', async () => {
        const { lan, valves, char } = await valve();
        lan.fault = 'mute';
        await char(Active).write(1);
        await wait(SECOND);
        expect(valves.state[1]).toBe(true);
        lan.disconnect();
        await wait(5 * MINUTE);
        lan.reconnect();
        await wait(3 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test.each([5 * SECOND, 30 * MINUTE])('setting the system clock back by %i ms does not hide a new run', async step => {
        const { valves, char } = await valve();
        valves.change({ 1: true });
        valves.change({ 1: false });
        await wait(SECOND);
        jest.setSystemTime(Date.now() - step);
        valves.change({ 1: true });
        await wait(SECOND);
        expect(char(InUse).value).toBe(1);
        await wait(MINUTE);

        expect(valves.state[1]).toBe(false);
    });

    test('is sent in the type the device reports', async () => {
        const { lan } = await valve({ state: { 1: true } });
        await wait(61 * SECOND);
        expect(lan.commands).toEqual([{ 1: false }]);
    });

    test('noTimer never switches the valve off', async () => {
        const { lan, valves } = await running({ context: { noTimer: true } });
        lan.disconnect();
        await wait(60 * MINUTE);
        lan.reconnect();
        await wait(60 * MINUTE);
        expect(valves.state[1]).toBe(true);
    });

    test('works for a simulated device', async () => {
        const { char } = await (async () => {
            const setup = setUp(ValveAccessory, { state: {}, lan: false, context: { fake: true, defaultDuration: 60 } });
            jest.restoreAllMocks();
            setup.device.attachLan({ ip: '192.0.2.1' });
            await wait(2 * SECOND);
            return { char: type => setup.accessory.getService(Service.Valve).getCharacteristic(type) };
        })();
        await char(Active).write(1);
        await wait(30 * SECOND);
        expect(char(InUse).value).toBe(1);
        await wait(35 * SECOND);
        expect(char(InUse).value).toBe(0);
    });
});

describe('irrigationsystem: "off" at the end of a zone\'s run', () => {
    const irrigation = async ({ zones = 1, countdown, ...options } = {}) => {
        const state = {};
        for (let zone = 1; zone <= zones; zone++) {
            state[zone] = false;
            if (countdown !== undefined) state[zone + 16] = countdown;
        }
        const setup = setUp(IrrigationSystemAccessory, {
            state, ...options,
            context: { valveCount: zones, noBattery: true, defaultDuration: 60, ...options.context }
        });
        await wait(SECOND);
        setup.log.info.mockClear();
        const char = (type, zone = 1) => setup.accessory.getServiceById(Service.Valve, 'valve-' + zone).getCharacteristic(type);
        return { ...setup, char, system: type => setup.accessory.getService(Service.IrrigationSystem).getCharacteristic(type) };
    };
    // Ends one second into the run.
    const running = async options => {
        const setup = await irrigation(options);
        await setup.system(Active).write(1);
        await wait(SECOND);
        expect(setup.valves.state[1]).toBe(true);
        return setup;
    };

    test('is sent once when it gets through', async () => {
        const { lan, valves, char, system, log } = await running();
        await wait(5 * MINUTE);

        expect(valves.state[1]).toBe(false);
        expect(offs(lan)).toBe(1);
        expect(char(Active).history).toEqual([0, 1, 0]);
        expect(char(InUse).history).toEqual([0, 1, 0]);
        expect(system(InUse).history).toEqual([0, 1, 0]);
        expect(log.warn).not.toHaveBeenCalled();
        expect(log.info).not.toHaveBeenCalled();
    });

    test('is sent when an offline device is back, for all zones in one command', async () => {
        const { lan, valves, char, system, log } = await running({ zones: 3 });
        lan.disconnect();
        await wait(60 * MINUTE);

        expect(char(Active, 2).value).toBe(1);
        expect(char(InUse, 2).value).toBe(1);
        expect(char(RemainingDuration, 2).value).toBe(0);
        expect(system(InUse).value).toBe(1);
        expect(log.warn).toHaveBeenCalledTimes(3); // one per zone

        lan.commands.length = 0;
        lan.reconnect();
        await wait(5 * SECOND);
        expect(lan.commands).toEqual([{ 1: false, 2: false, 3: false }]);
        expect(valves.state).toEqual({ 1: false, 2: false, 3: false });
        expect(char(Active, 2).value).toBe(0);
        expect(system(InUse).value).toBe(0);
        expect(log.warn).toHaveBeenCalledTimes(3);
    });

    test('is also sent again after a run whose duration was changed', async () => {
        const { lan, valves, char } = await running();
        await char(SetDuration).write(300);
        lan.disconnect();
        await wait(6 * MINUTE);
        expect(char(InUse).value).toBe(1);
        lan.reconnect();
        await wait(5 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test('is retried while the cloud rejects it, and HomeKit shows the zone as still open', async () => {
        const { cloud, valves, char, log } = await running({ lan: false, cloud: true });
        cloud.fault = 'rejects';
        await wait(10 * MINUTE);
        expect(char(Active).history).toEqual([0, 1]);
        expect(messages(log.warn).filter(line => /water/.test(line))).toHaveLength(1);

        cloud.fault = null;
        await wait(2 * MINUTE);
        expect(valves.state[1]).toBe(false);
        expect(char(Active).value).toBe(0);
    });

    test('is sent again when a dying connection took it without delivering it', async () => {
        const { lan, valves, char } = await running();
        lan.fault = 'swallows';
        await wait(92 * SECOND);
        expect(char(Active).history).toEqual([0, 1]);
        lan.disconnect();
        await wait(5 * SECOND);
        lan.reconnect();
        await wait(5 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test('is dropped when the zone turns out to be closed', async () => {
        const { lan, valves, char } = await running();
        lan.disconnect();
        await wait(2 * MINUTE);
        valves.change({ 1: false });
        lan.reconnect();
        await wait(5 * MINUTE);

        expect(offs(lan)).toBe(0);
        expect(char(InUse).value).toBe(0);
    });

    test.each(['the zone', 'the whole system'])('never closes a new run after turning on %s in HomeKit', async tile => {
        const { lan, valves, char, system } = await running({ context: { defaultDuration: 600 } });
        lan.fault = 'rejects';
        await wait(602 * SECOND);
        expect(char(Active).value).toBe(1);
        const sent = offs(lan);
        lan.fault = null;
        await (tile === 'the zone' ? char : system)(Active).write(1);
        expect(char(RemainingDuration).value).toBe(600);
        await wait(9 * MINUTE);

        expect(offs(lan)).toBe(sent);
        expect(valves.state[1]).toBe(true);

        await wait(2 * MINUTE);
        expect(valves.state[1]).toBe(false);
    });

    test('never closes a run started at the device after the zone was closed', async () => {
        const { lan, valves, char } = await running({ context: { defaultDuration: 600 } });
        lan.fault = 'rejects';
        await wait(602 * SECOND);
        const sent = offs(lan);
        lan.fault = null;
        valves.change({ 1: false });
        valves.change({ 1: true });
        await wait(9 * MINUTE);

        expect(offs(lan)).toBe(sent);
        expect(valves.state[1]).toBe(true);
        expect(char(InUse).value).toBe(1);
    });

    test('an "off" that was queued but not sent yet does not end a run started since', async () => {
        const { lan, valves, char } = await running({ context: { defaultDuration: 600 } });
        await wait(599.2 * SECOND); // the timer has ended, the debounce hasn't
        expect(char(RemainingDuration).value).toBe(0);
        valves.change({ 1: false });
        valves.change({ 1: true });
        await wait(9 * MINUTE);

        expect(offs(lan)).toBe(0);
        expect(valves.state[1]).toBe(true);
    });

    test('an "off" still on its way over the cloud can not end a new run, even if the LAN is back first', async () => {
        const { lan, cloud, valves, char } = await running({ cloud: true, context: { defaultDuration: 600 } });
        lan.disconnect();
        cloud.delay = 5 * SECOND;
        await wait(601 * SECOND);
        expect(offs(cloud)).toBe(1);
        lan.reconnect();
        await wait(2 * SECOND);
        await char(Active).write(1);
        await wait(MINUTE);

        expect(valves.state[1]).toBe(true);
        expect(char(InUse).value).toBe(1);
    });

    test.each(['the zone', 'the whole system'])('switching %s in HomeKit fails while the device is offline', async tile => {
        const { lan, char, system } = await irrigation();
        lan.disconnect();
        const active = tile === 'the zone' ? char(Active) : system(Active);
        await expect(active.write(1)).rejects.toEqual(expect.any(HAP.HapStatusError));
        await expect(active.write(0)).rejects.toEqual(expect.any(HAP.HapStatusError));

        lan.reconnect();
        await wait(5 * SECOND);
        expect([char(Active).value, char(InUse).value, system(Active).value]).toEqual([0, 0, 0]);
        expect(lan.commands).toEqual([]);
    });

    test('turning an offline zone off in HomeKit is not forgotten either', async () => {
        const { lan, valves, char, system } = await running({ context: { defaultDuration: 0 } });
        lan.disconnect();
        await char(Active).write(0);
        expect(char(InUse).value).toBe(1); // HomeKit: "stopping"
        await wait(2 * MINUTE);
        expect(char(Active).value).toBe(1);
        expect(system(Active).value).toBe(1);
        lan.reconnect();
        await wait(5 * SECOND);

        expect(valves.state[1]).toBe(false);
        expect(char(Active).value).toBe(0);
        expect(system(Active).value).toBe(0);
    });

    test('turning a zone off in HomeKit is not forgotten when its "on" opened it, but was not answered yet', async () => {
        const { cloud, valves, char } = await irrigation({ lan: false, cloud: true, context: { defaultDuration: 0 } });
        cloud.delay = 5 * SECOND;
        await char(Active).write(1);
        await wait(SECOND);
        cloud.disconnect();
        valves.change({ 1: true }); // it got through, but neither the answer nor a report did
        await char(Active).write(0);
        expect(char(InUse).value).toBe(1); // HomeKit: "stopping"
        await wait(8 * SECOND);
        cloud.delay = LATENCY;
        cloud.reconnect();
        await wait(5 * SECOND);
        expect(valves.state[1]).toBe(false);

        await wait(15 * SECOND); // a report so soon after an "on" has to be confirmed
        expect([char(Active).value, char(InUse).value]).toEqual([0, 0]);
    });

    test('turning a zone off in HomeKit cancels an "on" that is still waiting to be sent, even while the device is offline', async () => {
        const { lan, valves, char, log } = await irrigation({ context: { defaultDuration: 0 } });
        await char(Active).write(1);
        lan.disconnect();
        await char(Active).write(0);
        await wait(200);
        lan.reconnect();
        await wait(5 * SECOND);

        expect(lan.commands).not.toContainEqual({ 1: true });
        expect(valves.state[1]).toBe(false);
        expect([char(Active).value, char(InUse).value]).toEqual([0, 0]);
        expect(log.warn).not.toHaveBeenCalled();
    });

    test('a zone that was switched on and off again while nothing was sent is closed, without a warning', async () => {
        const { lan, char, log } = await irrigation({ context: { defaultDuration: 0 } });
        await char(Active).write(1);
        lan.disconnect();
        await char(Active).write(0);
        await wait(MINUTE);

        expect([char(Active).value, char(InUse).value]).toEqual([0, 0]);
        expect(log.warn).not.toHaveBeenCalled();
    });

    test('turning zones off in HomeKit never makes them flash back on', async () => {
        const { valves, char, system } = await running({ zones: 2 });
        await system(Active).write(0);
        await wait(5 * SECOND);

        expect(valves.state).toEqual({ 1: false, 2: false });
        [char(Active, 1), char(Active, 2), char(InUse, 1), char(InUse, 2), system(Active), system(InUse)]
            .forEach(characteristic => expect(characteristic.history).toEqual([0, 1, 0]));
    });

    test.each(['swallows', 'rejects'])('a run whose start was never reported is ended too, when "off" fails first (%s)', async fault => {
        const { lan, valves, char } = await irrigation();
        lan.fault = 'mute';
        await char(Active).write(1);
        await wait(SECOND);
        expect(valves.state[1]).toBe(true);
        lan.fault = fault;
        await wait(65 * SECOND);
        expect(char(InUse).value).toBe(1);
        lan.disconnect();
        await wait(2 * MINUTE);
        lan.reconnect();
        await wait(5 * SECOND);

        expect(valves.state[1]).toBe(false);
        expect(char(InUse).value).toBe(0);
    });

    test('a start that was reported as failed may have opened the zone all the same', async () => {
        const { lan, valves, char } = await irrigation();
        TuyaAccessory.prototype._send.mockImplementationOnce(({ data }) => {
            Object.assign(valves.state, data.dps);
            return false; // backpressure: the command is only delayed
        });
        await char(Active).write(1);
        await wait(SECOND);
        expect(valves.state[1]).toBe(true);
        lan.disconnect();
        await wait(2 * MINUTE);
        lan.reconnect();
        await wait(5 * SECOND);

        expect(valves.state[1]).toBe(false);
    });

    test('the timer of an "on" that was never sent does not end a run started at the device', async () => {
        const { lan, valves, char } = await irrigation({ context: { defaultDuration: 600 } });
        await char(Active).write(1);
        lan.disconnect(); // before it was sent
        await wait(9 * MINUTE);
        valves.change({ 1: true });
        lan.reconnect();
        await wait(9 * MINUTE);
        expect(valves.state[1]).toBe(true);
        await wait(2 * MINUTE);
        expect(valves.state[1]).toBe(false);
    });

    test('a zone that never opened is not worth a warning', async () => {
        const { lan, char, log } = await irrigation();
        await char(Active).write(1);
        lan.disconnect(); // before it was sent
        await wait(60 * MINUTE);

        expect(char(Active).value).toBe(0);
        expect(log.warn).not.toHaveBeenCalled();
        lan.reconnect();
        await wait(5 * SECOND);
        expect(lan.commands).toEqual([]);
    });

    test.each(['lan', 'cloud'])('neither is a configured zone that the device does not have, and it is given up on soon (%s)', async transport => {
        const { char, log } = await (transport === 'lan' ? running : irrigation)({ lan: transport === 'lan', cloud: transport === 'cloud', context: { valveCount: 4 } });
        await char(Active, 3).write(1);
        await wait(2.5 * MINUTE);

        expect(char(Active, 3).value).toBe(0);
        expect(char(InUse, 3).value).toBe(0);
        expect(messages(log.warn).filter(line => /water/.test(line))).toEqual([]);
    });

    test('a zone that is only missing from the first state is not taken for one the device does not have', async () => {
        const { lan, valves, char } = await irrigation({ state: { 1: false, 46: 87 }, hide: ['1'] });
        lan.fault = 'mute';
        await char(Active).write(1);
        await wait(5 * SECOND);
        expect(valves.state[1]).toBe(true);
        lan.leavesOut = [];
        lan.fault = 'swallows';
        await wait(70 * SECOND);
        lan.fault = null;
        await wait(3 * MINUTE);

        expect(valves.state[1]).toBe(false);
    });

    test('a failed start does not make up for the "off" of the run before it', async () => {
        const { lan, valves, char } = await irrigation();
        lan.fault = 'mute';
        await char(Active).write(1);
        await wait(3 * SECOND);
        lan.disconnect();
        await wait(62 * SECOND);
        lan.reconnect();
        await char(Active).write(1);
        lan.disconnect(); // before it was sent
        await wait(90 * SECOND);
        lan.reconnect();
        lan.fault = 'swallows';
        await wait(10 * SECOND);
        lan.fault = null;
        await wait(5 * MINUTE);

        expect(valves.state[1]).toBe(false);
    });

    test('a late report of the last "off" does not count for the next run, even if that is never reported', async () => {
        const { lan, valves, char } = await running();
        lan.fault = 'mute';
        await char(Active).write(0);
        await wait(SECOND);
        expect(valves.state[1]).toBe(false);
        await char(Active).write(1);
        await wait(SECOND);
        expect(valves.state[1]).toBe(true);
        lan.receive({ 1: false });
        lan.fault = null;
        await wait(3 * MINUTE);

        expect(valves.state[1]).toBe(false);
    });

    test('an "off" that is still on its way does not stop the timer of the next run', async () => {
        const { lan, cloud, valves, char } = await running({ cloud: true });
        lan.disconnect();
        cloud.delay = 5 * SECOND;
        await wait(MINUTE);
        lan.reconnect();
        await wait(SECOND);
        await char(Active).write(1); // goes out once the cloud has answered
        await wait(3 * SECOND);
        cloud.fault = 'mute';
        await wait(700);
        lan.fault = 'mute';
        await wait(2 * SECOND);
        expect(valves.state[1]).toBe(true);
        lan.fault = null;
        await wait(2 * MINUTE);

        expect(valves.state[1]).toBe(false);
    });

    describe('with a hardware countdown', () => {
        test('the zone closes by itself: no warning, and a run started at the device meanwhile goes on', async () => {
            const { lan, valves, char, log } = await running({ countdown: 0, context: { defaultDuration: 600 } });
            expect(valves.state[17]).toBe(10);
            lan.disconnect();
            await wait(60 * MINUTE); // closed by its countdown, then reopened with the button
            expect(char(Active).value).toBe(0);
            lan.reconnect();
            await wait(9 * MINUTE);

            expect(offs(lan)).toBe(0);
            expect(valves.state[1]).toBe(true);
            expect(log.warn).not.toHaveBeenCalled();
            expect(char(InUse).value).toBe(1);

            await wait(2 * MINUTE); // still covered by the software timer
            expect(valves.state[1]).toBe(false);
        });

        test('a countdown shorter than the duration counts too', async () => {
            const { lan, valves, char } = await irrigation({ countdown: 0, context: { defaultDuration: 1200 } });
            valves.change({ 1: true, 17: 5 });
            lan.disconnect();
            await wait(60 * MINUTE);
            expect(char(Active).value).toBe(0);
            lan.reconnect();
            await wait(10 * MINUTE);

            expect(offs(lan)).toBe(0);
            expect(char(InUse).value).toBe(1);
        });

        test('a longer countdown than before shows that a new run was started out of reach', async () => {
            const { lan, valves, char } = await running({ countdown: 0 });
            await wait(30 * SECOND);
            lan.disconnect();
            await wait(40 * SECOND);
            Object.assign(valves.state, { 1: true, 17: 10 });
            lan.reconnect();
            await wait(50 * SECOND);

            expect(offs(lan)).toBe(0);
            expect(valves.state[1]).toBe(true);
            expect(char(InUse).value).toBe(1);
        });

        test('a longer countdown also shows it just before the old run would have ended', async () => {
            const { lan, valves } = await running({ countdown: 0, context: { defaultDuration: 600 } });
            lan.disconnect();
            await wait(594 * SECOND);
            Object.assign(valves.state, { 1: true, 17: 25 });
            lan.reconnect();
            await wait(9 * MINUTE);

            expect(offs(lan)).toBe(0);
            expect(valves.state[1]).toBe(true);
        });

        test('an old report of the open zone does not open it again', async () => {
            const { cloud, valves, char } = await running({ lan: false, cloud: true, countdown: 0 });
            cloud.fault = 'rejects';
            await wait(140 * SECOND);
            valves.change({ 1: false, 17: 0 });
            cloud.fault = null;
            cloud.shadow = { 1: true };
            cloud.commands.length = 0;
            await wait(34 * SECOND);
            expect(char(InUse).value).toBe(1);
            cloud.shadow = {};
            await wait(5 * MINUTE);

            expect(cloud.commands.filter(dps => dps[17])).toEqual([]);
            expect(valves.state[1]).toBe(false);
            expect(char(InUse).value).toBe(0);
        });

        test('our own countdown is not taken for a new run when its report comes before the reply', async () => {
            const { cloud, valves, char } = await running({ lan: false, cloud: true, countdown: 0, context: { defaultDuration: 600 } });
            await char(Active).write(0);
            await wait(5 * SECOND);
            valves.change({ 17: 0 }); // the device resets it after a run
            await wait(SECOND);
            cloud.delay = 2 * SECOND;
            await char(Active).write(1);
            await wait(SECOND);
            await char(Active).write(0);
            valves.change({ 1: true, 17: 10 });
            await wait(10 * SECOND);

            expect(valves.state[1]).toBe(false);
            expect(char(InUse).value).toBe(0);
        });

        test('"off" is sent again while the countdown is still running', async () => {
            const { lan, valves, log } = await irrigation({ countdown: 0 });
            valves.change({ 1: true, 17: 120 }); // started in the Tuya app
            lan.disconnect();
            await wait(30 * MINUTE);
            expect(log.warn).toHaveBeenCalledTimes(1); // it won't close by itself any time soon
            lan.reconnect();
            await wait(5 * SECOND);

            expect(valves.state[1]).toBe(false);
        });

        test('a countdown that does not close the zone is backed up as before', async () => {
            const { lan, valves } = await running({ countdown: 0, context: { defaultDuration: 90 } });
            lan.fault = 'rejects';
            await wait(5 * MINUTE);
            lan.fault = null;
            await wait(4 * MINUTE);

            expect(valves.state[1]).toBe(false);
        });

        test('a zone that has closed by itself is never opened again, even if we do not hear about it', async () => {
            const { cloud, valves, char } = await running({ lan: false, cloud: true, countdown: 0, context: { defaultDuration: 600 } });
            cloud.fault = 'rejects';
            await wait(601 * SECOND);
            valves.lines[0].receive({ 17: 0 });
            valves.change({ 1: false, 17: 0 }); // not heard, and asking gets no answer
            cloud.commands.length = 0;
            await wait(20 * MINUTE);
            expect(char(InUse).value).toBe(0);

            cloud.fault = null;
            await wait(5 * MINUTE);
            expect(cloud.commands.filter(dps => dps[17])).toEqual([]);
            expect(valves.state[1]).toBe(false);
        });

        test('a countdown is not written to a zone that only HomeKit takes for running', async () => {
            const { lan, valves, char } = await irrigation({ countdown: 5 });
            await char(Active).write(1);
            lan.disconnect(); // before it was sent
            await wait(5 * SECOND);
            valves.change({ 17: 0 });
            lan.reconnect();
            await wait(5 * SECOND);

            expect(lan.commands).toEqual([]);
        });

        test('a countdown is not written to a zone that was closed while a dead LAN connection went unnoticed', async () => {
            const { lan, cloud, device, valves } = await running({ cloud: true, countdown: 0, context: { defaultDuration: 600 } });
            await wait(MINUTE);
            lan.fault = 'swallows';
            cloud.commands.length = 0;
            valves.change({ 1: false, 17: 0 }); // the cloud says so, but the LAN has the last word
            await wait(5 * SECOND);
            lan.disconnect();
            device.cloud._onRealtime([{ code: 'battery_percentage', value: 80 }]);
            await wait(MINUTE);

            expect(cloud.commands).toEqual([]);
            expect(valves.state[1]).toBe(false);
        });

        test('a countdown is never written to a zone that is closing or has just closed', async () => {
            const { lan, valves } = await running({ countdown: 0 });
            lan.commands.length = 0;
            valves.change({ 17: 0 }); // a zone in use without a countdown gets one…
            valves.change({ 1: false }); // …but this one is just closing
            await wait(2 * SECOND);
            expect(lan.commands).toEqual([]);
        });

        test('switching a zone on and off again quickly does not send its countdown', async () => {
            const { lan, char } = await irrigation({ countdown: 0 });
            await char(Active).write(1);
            await char(Active).write(0);
            await wait(SECOND);
            expect(lan.commands).toEqual([{ 1: false }]);
        });
    });
});
