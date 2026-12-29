'use strict';

const EventEmitter = require('events');
const TuyaDevice = require('../lib/TuyaDevice');
const ContactSensorAccessory = require('../lib/ContactSensorAccessory');
const SmokeSensorAccessory = require('../lib/SmokeSensorAccessory');
const LeakSensorAccessory = require('../lib/LeakSensorAccessory');
const SwitchAccessory = require('../lib/SwitchAccessory');
const IrrigationSystemAccessory = require('../lib/IrrigationSystemAccessory');
const {HAP, makeInstance, makeMockPlatform, makeMockAccessory, mockServicesByType} = require('./support/mocks');

// Retries are spread out randomly by up to half of their delay.
const FIRST_RETRY = 7500;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const settle = () => jest.advanceTimersByTimeAsync(0);

function makeMessaging() {
    const messaging = Object.assign(new EventEmitter(), {lost: false, subscribeDevice: jest.fn()});
    messaging.report = status => messaging.subscribeDevice.mock.calls[0][1](status);
    messaging.lose = () => { messaging.lost = true; messaging.emit('offline'); };
    messaging.restore = () => { messaging.lost = false; messaging.emit('online'); };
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

    test('commands are still sent, even one that matches the last known state', async () => {
        const {device, api, messaging} = await makeDevice();
        const {instance} = makeInstance(SwitchAccessory);
        instance.device = device;
        messaging.lose();

        await instance.setStateAsync('switch', false);
        expect(api.sendCommands).toHaveBeenCalledWith('dev1', [{code: 'switch', value: false}]);

        instance.setPower('switch', true);
        await jest.advanceTimersByTimeAsync(500);
        expect(api.sendCommands).toHaveBeenLastCalledWith('dev1', [{code: 'switch', value: true}]);
        expect(() => instance.getStateAsync('switch')).toThrow(HAP.HapStatusError);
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

    test('an irrigation zone is still switched off when its time is up', async () => {
        const {device, api, messaging} = await makeDevice({api: makeApi([{code: 'switch_1', value: true}])});
        const {instance} = makeInstance(IrrigationSystemAccessory);
        instance.device = device;
        instance._debounce = 100;
        instance._pendingWrite = null;
        messaging.lose();
        instance._queueWrite('switch_1', false);
        await jest.advanceTimersByTimeAsync(100);
        expect(api.sendCommands).toHaveBeenCalledWith('dev1', [{code: 'switch_1', value: false}]);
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

    test('a device that is set up during an outage waits for the stream', async () => {
        const messaging = makeMessaging();
        messaging.lost = true;
        const {device} = await makeDevice({messaging});
        const change = jest.fn();
        device.on('change', change);
        expect(device.connected).toBe(false);

        messaging.restore();
        await settle();
        expect(device.connected).toBe(true);
        expect(change).toHaveBeenCalledTimes(1);
        expect(messaging.subscribeDevice).toHaveBeenCalledTimes(1);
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

    test('a stream that keeps dropping neither hides failed reads nor floods the API', async () => {
        const {device, api, messaging} = await makeDevice();
        api.getStatus.mockClear();
        api.getStatus.mockRejectedValue(new Error('too many requests'));
        for (let seconds = 0; seconds < 120; seconds += 2) {
            messaging.emit('online');
            await jest.advanceTimersByTimeAsync(2000);
        }
        expect(device.connected).toBe(false);
        expect(api.getStatus.mock.calls.length).toBeLessThan(5);

        api.getStatus.mockResolvedValue(status(true));
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.connected).toBe(true);
    });

    test.each([
        ['nothing', []],
        ['only other values', [{code: 'battery_percentage', value: 80}]]
    ])('a reply with %s does not confirm the old state', async (_, reply) => {
        const {device, api, messaging} = await makeDevice();
        messaging.lose();
        api.getStatus.mockResolvedValue(reply);
        messaging.restore();
        await settle();
        expect(device.connected).toBe(false);

        api.getStatus.mockResolvedValue(status(true));
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.connected).toBe(true);
        expect(device.state.switch).toBe(true);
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
        await jest.advanceTimersByTimeAsync(24 * 3600000);
        expect(api.getDeviceInfo.mock.calls.length).toBeLessThan(60);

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
    test('shows No Response during a cloud outage and the current state after it', async () => {
        const report = value => [{code: Sensor.sensor.codes[0], value}];
        const {device, api, messaging} = await makeDevice({api: makeApi(report(safe)), connect: false});
        const accessory = makeMockAccessory();
        const find = mockServicesByType(accessory, [HAP.Service[Sensor.sensor.service]]);
        new Sensor(makeMockPlatform(), accessory, device, false);
        await settle();
        const read = () => find(HAP.Service[Sensor.sensor.service], HAP.Characteristic[Sensor.sensor.characteristic]).get();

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
