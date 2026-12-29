'use strict';

const EventEmitter = require('events');
const TuyaDevice = require('../lib/TuyaDevice');
const ContactSensorAccessory = require('../lib/ContactSensorAccessory');
const SmokeSensorAccessory = require('../lib/SmokeSensorAccessory');
const LeakSensorAccessory = require('../lib/LeakSensorAccessory');
const {HAP, makeMockPlatform, makeMockAccessory, mockServicesByType} = require('./support/mocks');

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
        await expect(device.update({switch: true})).resolves.toBe(false);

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

    test('changes nothing without a realtime stream', async () => {
        const {device, api} = await makeDevice({messaging: null});
        await jest.advanceTimersByTimeAsync(3600000);
        expect(device.connected).toBe(true);
        expect(api.getStatus).toHaveBeenCalledTimes(1);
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
        await settle();
        expect(device.connected).toBe(true);
        await jest.advanceTimersByTimeAsync(60000);
        expect(device.connected).toBe(false);

        api.getStatus.mockResolvedValue(status(true));
        await jest.advanceTimersByTimeAsync(90000);
        expect(device.connected).toBe(true);
        expect(device.state.switch).toBe(true);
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

        api.getDeviceInfo.mockResolvedValue({online: true});
        await jest.advanceTimersByTimeAsync(FIRST_RETRY);
        expect(device.connected).toBe(true);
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
