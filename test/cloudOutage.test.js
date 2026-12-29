'use strict';

const EventEmitter = require('events');
const TuyaDevice = require('../lib/TuyaDevice');
const ContactSensorAccessory = require('../lib/ContactSensorAccessory');
const SmokeSensorAccessory = require('../lib/SmokeSensorAccessory');
const LeakSensorAccessory = require('../lib/LeakSensorAccessory');
const SwitchAccessory = require('../lib/SwitchAccessory');
const SimpleGarageDoorAccessory = require('../lib/SimpleGarageDoorAccessory');
const GarageDoorAccessory = require('../lib/GarageDoorAccessory');
const {HAP, makeInstance, makeMockPlatform, makeMockAccessory, mockServicesByType} = require('./support/mocks');

// Retries are spread out randomly by up to half of their delay.
const FIRST_RETRY = 7500;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const settle = () => jest.advanceTimersByTimeAsync(0);

function makeMessaging() {
    const messaging = Object.assign(new EventEmitter(), {lost: false, connected: true, subscribeDevice: jest.fn()});
    messaging.report = status => messaging.subscribeDevice.mock.calls[0][1](status);
    messaging.lose = () => { messaging.connected = false; messaging.lost = true; messaging.emit('offline'); };
    messaging.restore = () => { messaging.connected = true; messaging.lost = false; messaging.emit('online'); };
    return messaging;
}

function makeApi(status) {
    return {
        isConfigured: () => true,
        getStatus: jest.fn().mockResolvedValue(status),
        getDeviceInfo: jest.fn().mockResolvedValue({online: true}),
        sendCommands: jest.fn().mockResolvedValue(true)
    };
}

const status = value => [{code: 'switch', value}];

async function makeDevice({messaging = makeMessaging(), api = makeApi(status(false)), ...props} = {}) {
    const log = {info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()};
    const device = new TuyaDevice({id: 'dev1', name: 'Door', type: 'contactsensor', cloudApi: api, messaging, log, ...props});
    await settle();
    return {device, api, messaging, log};
}

function attachLan(device, state) {
    const lan = Object.assign(new EventEmitter(), {connected: true, state, update: jest.fn(() => true), _connect() {}});
    device.attachSubDevice(lan);
    lan.emit('change');
    return lan;
}

describe('a lost cloud connection', () => {
    test('makes a cloud-only device unreachable until its state was read again', async () => {
        const {device, api, messaging} = await makeDevice();
        expect(device.connected).toBe(true);

        messaging.lose();
        expect(device.connected).toBe(false);

        messaging.restore();
        expect(device.connected).toBe(false); // nothing was read yet
        await settle();
        expect(device.connected).toBe(true);  // even though nothing changed
        expect(device.state.switch).toBe(false);
        expect(api.getStatus).toHaveBeenCalledTimes(2);
    });

    test('a change during the outage arrives with the reconnect', async () => {
        const {device, api, messaging} = await makeDevice();
        const changes = [];
        device.on('change', change => changes.push(change));

        messaging.lose();
        api.getStatus.mockResolvedValue(status(true));
        messaging.restore();
        await settle();

        expect(device.state.switch).toBe(true);
        expect(changes).toEqual([{switch: true}]);
    });

    test('is announced to those who show single values', async () => {
        const {device, messaging} = await makeDevice();
        const wasReadable = [];
        device.on('readable', () => wasReadable.push(device.canRead('switch')));
        messaging.lose();
        expect(wasReadable).toEqual([false]);
    });

    test('is announced as over even if nothing changed', async () => {
        const {device, messaging} = await makeDevice();
        const onConnect = jest.fn();
        device.cloud.on('connect', onConnect);
        messaging.lose();
        messaging.restore();
        expect(onConnect).not.toHaveBeenCalled();
        await settle();
        expect(onConnect).toHaveBeenCalledTimes(1);
    });

    test('also affects a device whose state Tuya only sends as reports', async () => {
        const {device, messaging} = await makeDevice({api: makeApi([])});
        messaging.report(status(true));
        expect(device.connected).toBe(true);
        messaging.lose();
        expect(device.connected).toBe(false);
    });

    test('leaves a device alone that is reachable over the LAN', async () => {
        const {device, messaging} = await makeDevice({key: '0123456789abcdef'});
        const lan = attachLan(device, {'1': true});

        messaging.lose();
        expect(device.connected).toBe(true);
        expect(device.state['1']).toBe(true);
        await expect(device.update({'1': false})).resolves.toBe(true);
        expect(lan.update).toHaveBeenCalledWith({'1': false});

        lan.connected = false;
        expect(device.connected).toBe(false);
    });

    test.each([true, false])('changes nothing without a realtime stream (device online: %p)', async online => {
        const api = makeApi(status(false));
        api.getDeviceInfo.mockResolvedValue({online});
        const {device} = await makeDevice({messaging: null, api});
        await jest.advanceTimersByTimeAsync(3600000);
        expect(device.connected).toBe(online);
        expect(api.getStatus).toHaveBeenCalledTimes(1);
        expect(api.getDeviceInfo).toHaveBeenCalledTimes(1);
    });

    test('commands are still sent', async () => {
        const {device, api, messaging} = await makeDevice();
        const {instance} = makeInstance(SwitchAccessory);
        instance.device = device;
        messaging.lose();

        await instance.setStateAsync('switch', true);
        expect(api.sendCommands).toHaveBeenCalledWith('dev1', [{code: 'switch', value: true}]);

        instance.setPower('switch', true);
        await jest.advanceTimersByTimeAsync(500);
        expect(api.sendCommands).toHaveBeenLastCalledWith('dev1', [{code: 'switch', value: true}]);
        expect(() => instance.getStateAsync('switch')).toThrow(HAP.HapStatusError);
    });

    // On a door with a pulse relay, every command that is sent moves it.
    test('a command that is skipped with a connection is skipped without one too', async () => {
        const {device, api, messaging} = await makeDevice({api: makeApi(status(true))});
        const {instance} = makeInstance(GarageDoorAccessory);
        instance.device = device;
        messaging.lose();
        await instance.setStateAsync('switch', true);
        expect(api.sendCommands).not.toHaveBeenCalled();
    });

    test.each([false, true])('a command is judged by what the API says meanwhile (reports over MQTT otherwise: %p)', async hasReported => {
        const {device, api, messaging} = await makeDevice();
        if (hasReported) messaging.report(status(false));
        const {instance} = makeInstance(SwitchAccessory);
        instance.device = device;
        api.sendCommands.mockImplementation(async (id, [{value}]) => { api.getStatus.mockResolvedValue(status(value)); });
        messaging.lose();
        await instance.setStateAsync('switch', true);
        await jest.advanceTimersByTimeAsync(10000);
        expect(() => instance.getStateAsync('switch')).toThrow(HAP.HapStatusError);
        await instance.setStateAsync('switch', false);
        expect(api.sendCommands.mock.calls.map(([, [{value}]]) => value)).toEqual([true, false]);
    });

    test('a gate that is being opened part-way is still stopped', async () => {
        const {device, api, messaging} = await makeDevice();
        const {instance} = makeInstance(SimpleGarageDoorAccessory);
        Object.assign(instance, {device, stateMapping: {}, dpStop: 'stop', partialGeneration: 1});
        instance._setStoppedPartWay = instance._applyMappedState = jest.fn();
        messaging.lose();
        instance._sendPartialStop(1, 1);
        await jest.advanceTimersByTimeAsync(1000);
        expect(api.sendCommands).toHaveBeenCalledTimes(3);
        expect(api.sendCommands).toHaveBeenCalledWith('dev1', [{code: 'stop', value: true}]);
    });

    test('a report from before the outage is not confirmed by a read during it', async () => {
        const api = makeApi([]);
        api.getShadowProperties = jest.fn().mockResolvedValue([{code: 'switch', dp_id: 1, value: false}]);
        const {device, messaging} = await makeDevice({api});
        messaging.report(status(false));
        messaging.lose();
        await device.update({switch: true});
        await jest.advanceTimersByTimeAsync(10000); // the reads after a command
        messaging.restore();
        expect(device.canRead('switch')).toBe(false);
        expect(device.canRead('1')).toBe(false);
        await settle();
        expect(device.canRead('switch')).toBe(true);
    });

    test('a value that was first read during the outage is unknown until it was read again', async () => {
        const battery = [{code: 'battery_percentage', value: 80}];
        const {device, api, messaging} = await makeDevice({api: makeApi(battery)});
        messaging.lose();
        api.getStatus.mockResolvedValue([...status(false), ...battery]);
        await device.update({battery_percentage: 80});
        await jest.advanceTimersByTimeAsync(10000); // the reads after a command
        api.getStatus.mockResolvedValue(battery);
        messaging.restore();
        await settle();
        expect(device.canRead('battery_percentage')).toBe(true);
        expect(device.canRead('switch')).toBe(false);
    });

    test.each(['dpState', 'dpLimitClosed'])('a gate whose position only comes as a report (%s) shows No Response until the next one', async option => {
        const {device, messaging} = await makeDevice();
        const {instance} = makeInstance(SimpleGarageDoorAccessory);
        Object.assign(instance, {device, dpState: 'switch', dpLimitOpen: false, dpLimitClosed: false, [option]: 'position'});
        messaging.report([{code: 'position', value: 12}]);
        expect(instance._reportDoorState(1)).toBe(1);
        messaging.lose();
        messaging.restore();
        await settle();
        expect(device.connected).toBe(true);
        expect(() => instance._reportDoorState(1)).toThrow(HAP.HapStatusError);
        messaging.report([{code: 'position', value: 12}]);
        expect(instance._reportDoorState(1)).toBe(1);
    });

    test('a command that fails is an error in HomeKit, but not another line in the log', async () => {
        const {device, api, messaging, log} = await makeDevice();
        const {instance} = makeInstance(SwitchAccessory);
        instance.device = device;
        api.sendCommands.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
        messaging.lose();
        await expect(instance.setStateAsync('switch', true)).rejects.toMatchObject({hapStatus: -70402});
        expect(log.error).not.toHaveBeenCalled();
    });

    test('no command is sent to a device that Tuya lists as offline', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getDeviceInfo.mockResolvedValue({online: false});
        messaging.emit('online');
        await settle();
        await expect(device.update({switch: true})).resolves.toBe(false);
        expect(api.sendCommands).not.toHaveBeenCalled();
    });

    test('logs nothing per device above debug', async () => {
        const {api, messaging, log} = await makeDevice();
        log.info.mockClear();
        messaging.lose();
        api.getDeviceInfo.mockResolvedValue({online: false});
        messaging.restore();
        await settle();
        api.getDeviceInfo.mockResolvedValue({online: true});
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        ['info', 'warn', 'error'].forEach(level => expect(log[level]).not.toHaveBeenCalled());
    });

    test('a device that is set up during an outage is known to HomeKit, but unreachable until the stream is back', async () => {
        const messaging = makeMessaging();
        messaging.lost = true;
        const {device} = await makeDevice({messaging, connect: false});
        const change = jest.fn();
        device.on('change', change);
        device._connect();
        await settle();
        expect(change).toHaveBeenCalledWith({switch: false}, {switch: false});
        expect(device.connected).toBe(false);

        messaging.restore();
        expect(device.connected).toBe(false);
        await settle();
        expect(device.connected).toBe(true);
    });

    test('a stream that never came up causes no polling for an offline device', async () => {
        const messaging = Object.assign(makeMessaging(), {connected: false});
        const api = makeApi(status(false));
        api.getDeviceInfo.mockResolvedValue({online: false});
        await makeDevice({messaging, api});
        await jest.advanceTimersByTimeAsync(24 * 3600000);
        expect(api.getDeviceInfo).toHaveBeenCalledTimes(1);
    });

    test('a device that is set up during an outage can use cloud codes over the LAN', async () => {
        const messaging = makeMessaging();
        messaging.lost = true;
        const api = makeApi([]);
        api.getShadowProperties = jest.fn().mockResolvedValue([{code: 'switch', dp_id: 1, value: false}]);
        const {device} = await makeDevice({messaging, api, key: '0123456789abcdef', connect: false});
        attachLan(device, {'1': true});
        device._connect();
        await settle();
        expect(device.connected).toBe(true);
        expect(device.state.switch).toBe(true);
    });
});

test('the data-point map is known before the slower online lookup', async () => {
    const api = makeApi([]);
    api.getShadowProperties = jest.fn().mockResolvedValue([{code: 'switch', dp_id: 1, value: false}]);
    api.getDeviceInfo.mockReturnValue(new Promise(() => {}));
    const {device} = await makeDevice({api, key: '0123456789abcdef'});
    attachLan(device, {'1': true});
    expect(device.state).toEqual({'1': true, switch: true});
});

test('a data-point map that was not available at first is learned after an outage', async () => {
    const api = makeApi([{code: 'smoke_sensor_status', value: 'normal'}]);
    api.getShadowProperties = jest.fn().mockResolvedValueOnce(null);
    const {device, messaging} = await makeDevice({api});
    messaging.lose();
    api.getShadowProperties.mockResolvedValue([{code: 'smoke_sensor_status', dp_id: 1, value: 'normal'}]);
    messaging.restore();
    await settle();
    messaging.report([{'1': 'alarm'}]);
    expect(device.state).toMatchObject({'1': 'alarm', smoke_sensor_status: 'alarm'});
});

describe.each([
    ['code', undefined, {'1': 'alarm'}],
    ['number', '1', {code: 'smoke_sensor_status', value: 'alarm'}]
])('a sensor that is configured by %s and gets reports the other way', (_, dpSmoke, alarmReport) => {
    const properties = value => [{code: 'smoke_sensor_status', dp_id: 1, value}];

    // The number of the code only turns up in a read that runs into another gap.
    async function setUp({reportsBeforeGap}) {
        const api = makeApi([{code: 'smoke_sensor_status', value: 'normal'}]);
        api.getShadowProperties = jest.fn().mockResolvedValueOnce(null);
        const {device, messaging} = await makeDevice({api, connect: false, ...(dpSmoke && {dpSmoke})});
        const accessory = makeMockAccessory();
        const find = mockServicesByType(accessory, [HAP.Service.SmokeSensor]);
        new SmokeSensorAccessory(makeMockPlatform(), accessory, device, false);
        await settle();
        messaging.lose();
        let finishRead;
        api.getShadowProperties.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        api.getShadowProperties.mockReturnValue(new Promise(() => {}));
        messaging.restore();
        await settle();
        if (reportsBeforeGap) messaging.report([alarmReport]);
        messaging.emit('online');
        if (!reportsBeforeGap) messaging.report([alarmReport]);
        finishRead(properties('normal'));
        await settle();
        return find(HAP.Service.SmokeSensor, HAP.Characteristic.SmokeDetected);
    }

    test('shows an alarm that was reported since the last gap', async () => {
        const smoke = await setUp({reportsBeforeGap: false});
        expect(smoke.updateValue).toHaveBeenLastCalledWith(1);
        await expect(smoke.get()).resolves.toBe(1);
    });

    test('does not trust an alarm that was reported before it', async () => {
        const smoke = await setUp({reportsBeforeGap: true});
        await expect(smoke.get()).rejects.toMatchObject({hapStatus: -70402});
    });
});

test('a smoke sensor shows the alarm of its second code while the first one is unknown', async () => {
    const codes = (first, second) => [{code: 'smoke_sensor_status', value: first}, {code: 'smoke_sensor_state', value: second}];
    const {device, api, messaging} = await makeDevice({api: makeApi(codes('normal', 'normal')), connect: false});
    const accessory = makeMockAccessory();
    const find = mockServicesByType(accessory, [HAP.Service.SmokeSensor]);
    new SmokeSensorAccessory(makeMockPlatform(), accessory, device, false);
    await settle();
    const smoke = find(HAP.Service.SmokeSensor, HAP.Characteristic.SmokeDetected);
    messaging.lose();
    api.getStatus.mockRejectedValue(new Error('timeout'));
    messaging.restore();
    await settle();

    messaging.report([{code: 'smoke_sensor_state', value: 'normal'}]);
    await expect(smoke.get()).rejects.toMatchObject({hapStatus: -70402});
    messaging.report([{code: 'smoke_sensor_state', value: 'alarm'}]);
    expect(smoke.updateValue).toHaveBeenLastCalledWith(1);
    await expect(smoke.get()).resolves.toBe(1);

    messaging.report([{code: 'smoke_sensor_status', value: 'normal'}]); // known again, so it decides
    await expect(smoke.get()).resolves.toBe(0);
});

test('the alarm of a second smoke code is pushed once the first code counts as unknown', async () => {
    const {device, api, messaging} = await makeDevice({api: makeApi([{code: 'smoke_sensor_status', value: 'normal'}, {code: 'smoke_sensor_state', value: 'normal'}]), connect: false});
    const accessory = makeMockAccessory();
    const find = mockServicesByType(accessory, [HAP.Service.SmokeSensor]);
    new SmokeSensorAccessory(makeMockPlatform(), accessory, device, false);
    await settle();
    const smoke = find(HAP.Service.SmokeSensor, HAP.Characteristic.SmokeDetected);
    api.getStatus.mockResolvedValue([{code: 'smoke_sensor_state', value: 'alarm'}]);
    messaging.emit('online');
    await jest.advanceTimersByTimeAsync(29000);
    expect(smoke.updateValue).not.toHaveBeenCalledWith(1);
    await jest.advanceTimersByTimeAsync(1000);
    expect(smoke.updateValue).toHaveBeenLastCalledWith(1);
});

test('a leak sensor does not report "no leak" while one of its readings is unknown', async () => {
    const water = [{code: 'watersensor_state', value: 'normal'}];
    const {device, api, messaging} = await makeDevice({api: makeApi([{code: 'gas_sensor_status', value: 'normal'}, ...water]), connect: false});
    const accessory = makeMockAccessory();
    const find = mockServicesByType(accessory, [HAP.Service.LeakSensor]);
    new LeakSensorAccessory(makeMockPlatform(), accessory, device, false);
    await settle();
    const read = () => find(HAP.Service.LeakSensor, HAP.Characteristic.LeakDetected).get();
    await expect(read()).resolves.toBe(0);

    messaging.lose();
    api.getStatus.mockResolvedValue(water);
    messaging.restore();
    await settle();
    await expect(read()).rejects.toMatchObject({hapStatus: -70402});
    messaging.report([{code: 'watersensor_state', value: 'alarm'}]);
    await expect(read()).resolves.toBe(1);
});

describe('catching up after a gap in the stream', () => {
    test('a failed read is retried, and the device stays unreachable until one works', async () => {
        const {device, api, messaging} = await makeDevice();
        messaging.lose();
        api.getStatus.mockRejectedValueOnce(new Error('too many requests'));
        messaging.restore();
        await settle();
        expect(device.connected).toBe(false);

        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.connected).toBe(true);
    });

    test('after a short gap a single failed read is tolerated, but not repeated ones', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getStatus.mockRejectedValue(new Error('request timed out'));
        messaging.emit('online'); // a renewal or a short drop
        await jest.advanceTimersByTimeAsync(29000);
        expect(device.connected).toBe(true);
        await jest.advanceTimersByTimeAsync(1000);
        expect(device.connected).toBe(false);

        api.getStatus.mockResolvedValue(status(true));
        await jest.advanceTimersByTimeAsync(60000);
        expect(device.connected).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test.each([
        // drops every ... seconds, a read fails after ... seconds
        [2, 0], [2, 20], [8, 0], [8, 20]
    ])('a stream that drops every %i s neither hides reads that fail after %i s nor floods the API', async (interval, latency) => {
        const {device, api, messaging} = await makeDevice();
        api.getStatus.mockClear();
        api.getStatus.mockImplementation(() => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), latency * 1000)));
        for (let seconds = 0; seconds < 120; seconds += interval) {
            messaging.emit('online');
            await jest.advanceTimersByTimeAsync(interval * 1000);
        }
        expect(device.connected).toBe(false);
        expect(api.getStatus.mock.calls.length).toBeLessThan(8);

        api.getStatus.mockResolvedValue(status(true));
        await jest.advanceTimersByTimeAsync(120000);
        expect(device.connected).toBe(true);
    });

    test('a stream that keeps dropping does not hold up the retry of a failed read', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getStatus.mockRejectedValueOnce(new Error('timeout'));
        for (let seconds = 0; seconds < 120; seconds += 4) {
            messaging.emit('online');
            await jest.advanceTimersByTimeAsync(4000);
        }
        expect(device.connected).toBe(true);
    });

    test('a device is back soon after the API is, even if that took an hour', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getStatus.mockRejectedValue(new Error('service unavailable'));
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(3600000);
        expect(device.connected).toBe(false);
        api.getStatus.mockResolvedValue(status(false));
        await jest.advanceTimersByTimeAsync(15 * 60000);
        expect(device.connected).toBe(true);
    });

    test('an empty reply confirms nothing, so the state is read again', async () => {
        const {device, api, messaging} = await makeDevice();
        messaging.lose();
        api.getStatus.mockResolvedValue([]);
        messaging.restore();
        await settle();
        expect(device.connected).toBe(false);

        api.getStatus.mockResolvedValue(status(true));
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.connected).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test('a value that is missing from the reply stays unknown until it is read again', async () => {
        const battery = {code: 'battery_percentage', value: 80};
        const {device, api, messaging} = await makeDevice({api: makeApi([...status(false), battery])});
        const {instance} = makeInstance(SwitchAccessory);
        instance.device = device;
        messaging.lose();
        api.getStatus.mockResolvedValue([battery]);
        messaging.restore();
        await settle();
        expect(instance.getStateAsync('battery_percentage')).toBe(80);
        expect(() => instance.getStateAsync('switch')).toThrow(HAP.HapStatusError);
        expect(device.connected).toBe(false); // for the accessories that show a value they derived
        const callback = jest.fn();
        instance.getState('switch', callback);
        expect(callback).toHaveBeenCalledWith(expect.any(HAP.HapStatusError));
        instance.getState('battery_percentage', callback);
        await settle();
        expect(callback).toHaveBeenLastCalledWith(null, 80);

        api.getStatus.mockResolvedValue([...status(false), battery]);
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(instance.getStateAsync('switch')).toBe(false);
        expect(device.connected).toBe(true);
    });

    test('after a short gap a value that stays missing becomes unknown as well', async () => {
        const battery = {code: 'battery_percentage', value: 80};
        const {device, api, messaging} = await makeDevice({api: makeApi([...status(false), battery])});
        api.getStatus.mockResolvedValue([battery]);
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(29000);
        expect(device.canRead('switch')).toBe(true);
        await jest.advanceTimersByTimeAsync(1000);
        expect(device.canRead('switch')).toBe(false);
        expect(device.canRead('battery_percentage')).toBe(true);
    });

    test('a second gap gives a value that was confirmed after the first one its own time', async () => {
        const battery = {code: 'battery_percentage', value: 80};
        const {device, api, messaging} = await makeDevice({api: makeApi([...status(false), battery])});
        api.getStatus.mockResolvedValue(status(false)); // without the battery level
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(29500);
        api.getStatus.mockRejectedValue(new Error('timeout'));
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(1000);
        expect(device.canRead('battery_percentage')).toBe(false);
        expect(device.canRead('switch')).toBe(true);
        await jest.advanceTimersByTimeAsync(29000);
        expect(device.canRead('switch')).toBe(false);
    });

    test('a renewal does not affect a value that Tuya only sends as a report', async () => {
        const {device, messaging} = await makeDevice();
        messaging.report([{code: 'charging', value: true}]);
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(3600000);
        expect(device.canRead('charging')).toBe(true);
        expect(device.connected).toBe(true);
    });

    test('over the LAN only the values that the LAN does not report become unknown', async () => {
        const api = makeApi([]);
        api.getShadowProperties = jest.fn().mockResolvedValue([{code: 'switch', dp_id: 1, value: false}, {code: 'relay_status', value: 'last'}]);
        const {device, messaging} = await makeDevice({api, key: '0123456789abcdef'});
        attachLan(device, {'1': true});
        const readable = () => ['1', 'switch', 'relay_status', 'never_reported'].map(dp => device.canRead(dp));
        messaging.lose();
        expect(readable()).toEqual([true, true, false, true]);
        messaging.restore();
        await settle();
        expect(readable()).toEqual([true, true, true, true]);
    });

    test('a report is older than a read that starts after it', async () => {
        const {device, api, messaging} = await makeDevice();
        let finishLookup;
        api.getDeviceInfo.mockReturnValueOnce(new Promise(resolve => { finishLookup = resolve; }));
        api.getStatus.mockResolvedValue(status(true));
        messaging.emit('online');
        messaging.report(status(false));
        finishLookup({online: true});
        await settle();
        expect(device.state.switch).toBe(true);
    });

    test('a device stays offline when the state could not be read either', async () => {
        const {device, api, messaging} = await makeDevice();
        messaging.lose();
        api.getDeviceInfo.mockResolvedValueOnce({online: false});
        api.getStatus.mockRejectedValueOnce(new Error('too many requests'));
        messaging.restore();
        await settle();
        expect(device.acceptsCommands).toBe(false);

        api.getDeviceInfo.mockRejectedValueOnce(new Error('too many requests'));
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.connected).toBe(false);
    });

    test.each([
        ['all of its state', []],
        ['only a part of its state', [{code: 'battery_percentage', value: 80}]]
    ])('what was read while a device was offline is there once it is back: %s', async (_, missing) => {
        const {device, api, messaging} = await makeDevice({api: makeApi([...status(false), ...missing])});
        messaging.lose();
        api.getDeviceInfo.mockResolvedValue({online: false});
        api.getStatus.mockResolvedValue(status(true));
        messaging.restore();
        await settle();
        expect(device.canRead('switch')).toBe(false);

        api.getDeviceInfo.mockResolvedValue({online: true});
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.canRead('switch')).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test('an online lookup from before the outage does not count after it', async () => {
        const {device, api, messaging} = await makeDevice();
        let finishLookup;
        api.getDeviceInfo.mockReturnValueOnce(new Promise(resolve => { finishLookup = resolve; }));
        messaging.emit('online');
        messaging.lose();
        messaging.restore();
        await settle();
        finishLookup({online: false});
        await settle();
        expect(device.connected).toBe(true);
    });

    test('a report during the online lookup outweighs its answer', async () => {
        const {device, api, messaging} = await makeDevice();
        let finishLookup;
        api.getDeviceInfo.mockReturnValueOnce(new Promise(resolve => { finishLookup = resolve; }));
        messaging.emit('online');
        messaging.report(status(true));
        finishLookup({online: false});
        await settle();
        expect(device.connected).toBe(true);
    });

    test('a long wait for a device that is offline ends soon after the stream reconnected', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getDeviceInfo.mockResolvedValue({online: false});
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(12 * 3600000);
        api.getDeviceInfo.mockResolvedValue({online: true});
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(30000);
        expect(device.connected).toBe(true);
    });

    test('a value that was read during the outage may have changed since', async () => {
        const battery = {code: 'battery_percentage', value: 80};
        const {device, api, messaging} = await makeDevice({api: makeApi([...status(false), battery])});
        messaging.lose();
        await device.update({switch: true});
        await jest.advanceTimersByTimeAsync(10000); // the reads after a command
        expect(api.getStatus).toHaveBeenCalledTimes(3);
        api.getStatus.mockResolvedValue([battery]);
        messaging.restore();
        await settle();
        expect(device.canRead('switch')).toBe(false);
        expect(device.canRead('battery_percentage')).toBe(true);
    });

    test('a device that reports after a long time offline is read again soon, every time', async () => {
        const battery = [{code: 'battery_percentage', value: 80}];
        const {device, api, messaging} = await makeDevice({api: makeApi([...status(false), ...battery])});
        for (const value of [true, false]) {
            api.getDeviceInfo.mockResolvedValue({online: false});
            messaging.emit('online');
            await jest.advanceTimersByTimeAsync(12 * 3600000);

            api.getDeviceInfo.mockResolvedValue({online: true});
            api.getStatus.mockResolvedValue([...status(value), ...battery]);
            messaging.report(battery);
            expect(device.canRead('battery_percentage')).toBe(true);
            expect(device.canRead('switch')).toBe(false);
            api.getDeviceInfo.mockImplementationOnce(async () => {
                messaging.report(battery); // another one during the lookup
                return {online: true};
            });
            await jest.advanceTimersByTimeAsync(FIRST_RETRY);
            expect(device.connected).toBe(true);
            expect(device.state.switch).toBe(value);
        }
    });

    test('a device that reports although Tuya lists it as offline is not asked about after every report', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getDeviceInfo.mockResolvedValue({online: false});
        messaging.emit('online');
        await settle();
        api.getDeviceInfo.mockClear();
        for (let minutes = 0; minutes < 360; minutes++) {
            messaging.report(status(minutes % 2 === 0));
            expect(device.canRead('switch')).toBe(true);
            await jest.advanceTimersByTimeAsync(60000);
        }
        expect(api.getDeviceInfo.mock.calls.length).toBeLessThan(25);
    });

    test.each([
        ['a report', messaging => messaging.report([{code: 'battery_percentage', value: 70}])],
        ['the online lookup', () => {}]
    ])('state from before a device was offline becomes unknown if it cannot be read once %s shows that it is back', async (_, report) => {
        const {device, api, messaging} = await makeDevice({
            api: Object.assign(makeApi([...status(false), {code: 'battery_percentage', value: 80}]), {getDeviceInfo: jest.fn().mockResolvedValue({online: false})})
        });
        api.getDeviceInfo.mockResolvedValue({online: true});
        api.getStatus.mockRejectedValue(new Error('timeout'));
        report(messaging);
        await jest.advanceTimersByTimeAsync(FIRST_RETRY + 30000);
        expect(device.canRead('switch')).toBe(false);

        api.getStatus.mockResolvedValue(status(true));
        await jest.advanceTimersByTimeAsync(60000);
        expect(device.canRead('switch')).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test('a gap during the first read that works again does not cost another long wait', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getStatus.mockRejectedValue(new Error('service unavailable'));
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(2 * 3600000);
        api.getStatus.mockClear();
        api.getStatus.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(status(false)), 1000)));
        while (!api.getStatus.mock.calls.length) await jest.advanceTimersByTimeAsync(500);
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(2000 + FIRST_RETRY);
        expect(device.connected).toBe(true);
    });

    test('a command that got through just before the device went offline shows once it is back', async () => {
        const {device, api, messaging} = await makeDevice({api: makeApi([...status(false), {code: 'battery_percentage', value: 80}])});
        await device.update({switch: true});
        api.getStatus.mockResolvedValue(status(true)); // without the battery level
        api.getDeviceInfo.mockResolvedValue({online: false});
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(40000); // includes the reads after a command
        api.getDeviceInfo.mockResolvedValue({online: true});
        await jest.advanceTimersByTimeAsync(60000);
        expect(device.canRead('switch')).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test('an empty report does not prove that a device is online', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getDeviceInfo.mockResolvedValue({online: false});
        messaging.emit('online');
        await settle();
        messaging.report([]);
        expect(device.connected).toBe(false);
    });

    test('a read that followed a command does not undo a newer one', async () => {
        const {device, api, messaging} = await makeDevice();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        await device.update({switch: true});
        await jest.advanceTimersByTimeAsync(2000); // the read after a command starts
        messaging.lose();
        api.getStatus.mockResolvedValue(status(true));
        messaging.restore();
        await settle();
        finishRead(status(false));
        await settle();
        expect(device.state.switch).toBe(true);
    });

    test('a slow catch-up read neither holds up nor undoes the one that follows a command', async () => {
        const {device, api, messaging} = await makeDevice();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.emit('online');
        await settle();
        api.getStatus.mockResolvedValue(status(true));
        await device.update({switch: true});
        await jest.advanceTimersByTimeAsync(2000);
        expect(device.state.switch).toBe(true);
        finishRead(status(false));
        await settle();
        expect(device.state.switch).toBe(true);
    });

    test('a read that started before a gap does not confirm the state after it', async () => {
        const {device, api, messaging} = await makeDevice();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.emit('online');
        await settle();
        messaging.emit('online');
        api.getStatus.mockResolvedValue(status(true));
        finishRead(status(false));
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.state.switch).toBe(true);
    });

    test('the cloud stays available as a fallback when a read fails while the LAN works', async () => {
        const {device, api, messaging} = await makeDevice({key: '0123456789abcdef'});
        const lan = attachLan(device, {'1': true});
        messaging.lose();
        api.getStatus.mockRejectedValueOnce(new Error('too many requests'));
        messaging.restore();
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        lan.connected = false;
        expect(device.connected).toBe(true);
    });

    test('a read that was running when the stream was lost does not count', async () => {
        const {device, api, messaging} = await makeDevice();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.emit('online');
        await settle();
        messaging.lose();
        finishRead(status(true));
        await settle();
        expect(device.connected).toBe(false);
    });

    test('a report that arrives during the read is newer than the read', async () => {
        const {device, api, messaging} = await makeDevice();
        messaging.lose();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.restore();
        await settle();
        messaging.report(status(true));
        finishRead(status(false));
        await settle();
        expect(device.connected).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test.each([
        ['new', () => {}],
        ['known from a report', messaging => messaging.report(status(false))]
    ])('a value that is %s and first read across a gap is read again', async (_, prepare) => {
        const battery = [{code: 'battery_percentage', value: 80}];
        const {device, api, messaging} = await makeDevice({api: makeApi(battery)});
        prepare(messaging);
        messaging.lose();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.restore();
        await settle();
        messaging.emit('online');
        messaging.report(battery);
        api.getStatus.mockRejectedValueOnce(new Error('timeout'));
        api.getStatus.mockResolvedValueOnce(battery); // without the new value again
        api.getStatus.mockResolvedValue([...status(true), ...battery]);
        finishRead([...status(false), ...battery]);
        await settle();
        expect(device.canRead('switch')).toBe(false);
        await jest.advanceTimersByTimeAsync(FIRST_RETRY * 7);
        expect(device.canRead('switch')).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test('a report since the last gap is not doubted by an interrupted read that knows the value first', async () => {
        const battery = [{code: 'battery_percentage', value: 80}];
        const {device, api, messaging} = await makeDevice({api: makeApi(battery)});
        messaging.lose();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.restore();
        await settle();
        messaging.emit('online');
        messaging.report(status(true));
        finishRead([...status(false), ...battery]);
        await jest.advanceTimersByTimeAsync(3600000);
        expect(device.canRead('switch')).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test('a value from an interrupted read becomes unknown in time even if the read was slow', async () => {
        const battery = [{code: 'battery_percentage', value: 80}];
        const {device, api, messaging} = await makeDevice({api: makeApi(battery)});
        messaging.report(status(false));
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.emit('online');
        await settle();
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(31000);
        finishRead([...status(false), ...battery]);
        await jest.advanceTimersByTimeAsync(31000);
        expect(device.canRead('switch')).toBe(false);
    });

    test('a failed read is retried even if the API has returned nothing so far', async () => {
        const {device, api, messaging} = await makeDevice({api: makeApi([])});
        api.getStatus.mockRejectedValueOnce(new Error('timeout'));
        api.getStatus.mockResolvedValue(status(true));
        messaging.emit('online');
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.state.switch).toBe(true);
    });

    test('a device that needs longer to get back online is asked about again', async () => {
        const {device, api, messaging} = await makeDevice();
        messaging.lose();
        api.getDeviceInfo.mockResolvedValue({online: false});
        messaging.restore();
        await settle();
        expect(device.connected).toBe(false);

        api.getDeviceInfo.mockRejectedValueOnce(new Error('too many requests')); // proves nothing
        api.getDeviceInfo.mockResolvedValue({online: true});
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.connected).toBe(false);
        await jest.advanceTimersByTimeAsync(FIRST_RETRY * 2);
        expect(device.connected).toBe(true);
    });

    test('a report outweighs an older answer that the device is offline', async () => {
        const {device, api, messaging} = await makeDevice();
        messaging.lose();
        let finishRead;
        api.getDeviceInfo.mockResolvedValue({online: false});
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.restore();
        await settle();
        messaging.report(status(true));
        finishRead(status(false));
        await settle();
        expect(device.connected).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test('a device Tuya lists as offline is reachable again as soon as it reports', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getDeviceInfo.mockResolvedValue({online: false});
        messaging.emit('online');
        await settle();
        expect(device.connected).toBe(false);

        messaging.report(status(true));
        expect(device.connected).toBe(true);
        expect(device.state.switch).toBe(true);
    });

    test('an offline device is asked about less and less often, and not at all while the LAN works', async () => {
        const api = makeApi(status(false));
        api.getDeviceInfo.mockResolvedValue({online: false});
        const {device} = await makeDevice({api, key: '0123456789abcdef'});
        api.getDeviceInfo.mockClear();
        api.getStatus.mockClear();
        await jest.advanceTimersByTimeAsync(24 * 3600000);
        expect(api.getDeviceInfo.mock.calls.length).toBeLessThan(60);
        expect(api.getStatus).not.toHaveBeenCalled();

        const lan = attachLan(device, {'1': true});
        api.getDeviceInfo.mockClear();
        await jest.advanceTimersByTimeAsync(24 * 3600000);
        expect(api.getDeviceInfo).not.toHaveBeenCalled();

        lan.connected = false;
        api.getDeviceInfo.mockResolvedValue({online: true});
        await jest.advanceTimersByTimeAsync(3600000);
        expect(device.connected).toBe(true);
    });
});

describe.each([
    [ContactSensorAccessory, false, true],
    [SmokeSensorAccessory, 'normal', 'alarm'],
    [LeakSensorAccessory, 'normal', 'alarm']
])('%p', (Sensor, safe, alarm) => {
    const report = value => [{code: Sensor.sensor.codes[0], value}];
    const battery = [{code: 'battery_percentage', value: 80}];

    async function setUp(initialStatus) {
        const {device, api, messaging} = await makeDevice({api: makeApi(initialStatus), connect: false});
        const accessory = makeMockAccessory();
        const find = mockServicesByType(accessory, [HAP.Service[Sensor.sensor.service]]);
        new Sensor(makeMockPlatform(), accessory, device, false);
        await settle();
        const main = find(HAP.Service[Sensor.sensor.service], HAP.Characteristic[Sensor.sensor.characteristic]);
        return {
            api, messaging, main,
            read: () => main.get(),
            readBattery: () => find(HAP.Service.Battery, HAP.Characteristic.BatteryLevel).get()
        };
    }

    test('an alarm is shown after an outage even if the battery level is unknown', async () => {
        const {api, messaging, read, readBattery} = await setUp([...report(safe), ...battery]);
        messaging.lose();
        api.getStatus.mockResolvedValue(report(alarm));
        messaging.restore();
        await settle();
        await expect(read()).resolves.toBe(1);
        await expect(readBattery()).rejects.toMatchObject({hapStatus: -70402});
    });

    test('an alarm that is reported while the state cannot be read is shown right away', async () => {
        const {api, messaging, main, read, readBattery} = await setUp([...report(safe), ...battery]);
        messaging.lose();
        api.getStatus.mockRejectedValue(new Error('too many requests'));
        messaging.restore();
        await settle();
        await expect(read()).rejects.toMatchObject({hapStatus: -70402});

        messaging.report(report(alarm));
        expect(main.updateValue).toHaveBeenLastCalledWith(1);
        await jest.advanceTimersByTimeAsync(3600000);
        await expect(read()).resolves.toBe(1);
        await expect(readBattery()).rejects.toMatchObject({hapStatus: -70402});
    });

    test('an alarm is pushed to HomeKit when it is confirmed, not only when it is new', async () => {
        const {api, messaging, main} = await setUp([...report(safe), ...battery]); // which stays unknown
        messaging.lose();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.restore();
        await settle();
        messaging.emit('online'); // another gap during the read, so that it proves nothing
        api.getStatus.mockResolvedValue(report(alarm));
        finishRead(report(alarm));
        await settle();
        expect(main.updateValue).not.toHaveBeenCalledWith(1);
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(main.updateValue).toHaveBeenLastCalledWith(1);
    });

    test('an alarm that was confirmed while Tuya listed the sensor as offline is pushed once it is back', async () => {
        const {api, messaging, main} = await setUp(report(safe));
        messaging.lose();
        let finishRead;
        api.getStatus.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
        messaging.restore();
        await settle();
        messaging.emit('online');
        api.getStatus.mockResolvedValue(report(alarm));
        api.getDeviceInfo.mockResolvedValue({online: false});
        finishRead(report(alarm));
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(main.updateValue).not.toHaveBeenCalledWith(1);
        api.getDeviceInfo.mockResolvedValue({online: true});
        await jest.advanceTimersByTimeAsync(FIRST_RETRY * 2);
        expect(main.updateValue).toHaveBeenLastCalledWith(1);
    });

    test('a reading that Tuya only sends as a report is unknown after an outage until the next one', async () => {
        const {messaging, read, readBattery} = await setUp(battery);
        messaging.report(report(safe));
        await expect(read()).resolves.toBe(0);
        messaging.lose();
        messaging.restore();
        await settle();
        await expect(readBattery()).resolves.toBe(80);
        await expect(read()).rejects.toMatchObject({hapStatus: -70402});
        messaging.report(report(safe));
        await expect(read()).resolves.toBe(0);
    });

    test('shows No Response during a cloud outage and the current state after it', async () => {
        const {api, messaging, read} = await setUp(report(safe));

        await expect(read()).resolves.toBe(0);
        messaging.lose();
        await expect(read()).rejects.toMatchObject({hapStatus: -70402});
        messaging.restore();
        await settle();
        await expect(read()).resolves.toBe(0);

        messaging.lose();
        api.getStatus.mockResolvedValue(report(alarm));
        messaging.restore();
        await settle();
        await expect(read()).resolves.toBe(1);
    });
});
