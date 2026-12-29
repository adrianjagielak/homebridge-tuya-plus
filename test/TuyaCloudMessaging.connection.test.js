'use strict';

const mockClients = [];
jest.mock('mqtt', () => ({
    connect: jest.fn(() => {
        const EventEmitter = require('events');
        const client = new EventEmitter();
        client.subscribe = jest.fn((topic, callback) => callback(client.subscribeError || null));
        client.end = jest.fn();
        mockClients.push(client);
        return client;
    })
}));

const TuyaCloudMessaging = require('../lib/TuyaCloudMessaging');

const CONFIG = {url: 'mqtts://broker', client_id: 'c', username: 'u', password: 'p', source_topic: {device: 'topic'}, expire_time: 7200};
const RENEWAL = 7140 * 1000; // a minute before the credentials expire

const settle = () => jest.advanceTimersByTimeAsync(0);
const latest = () => mockClients[mockClients.length - 1];

beforeEach(() => {
    jest.useFakeTimers();
    mockClients.length = 0;
});
afterEach(() => jest.useRealTimers());

async function startMessaging() {
    const log = {info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()};
    const api = {getMqttConfig: jest.fn().mockResolvedValue(CONFIG)};
    const messaging = new TuyaCloudMessaging({api, log});
    const events = [];
    messaging.on('online', () => events.push('online'));
    messaging.on('offline', () => events.push('offline'));
    messaging.subscribeDevice('dev1', () => {});
    await settle();
    return {messaging, api, log, events};
}

async function startOnline() {
    const fixture = await startMessaging();
    latest().emit('connect');
    expect(fixture.events).toEqual(['online']);
    fixture.events.length = 0;
    return fixture;
}

describe('TuyaCloudMessaging — drops', () => {
    test('a drop mqtt.js recovers from in a few seconds is not an outage', async () => {
        const {messaging, events} = await startOnline();

        latest().emit('close');
        await jest.advanceTimersByTimeAsync(3000);
        latest().emit('connect');
        await jest.advanceTimersByTimeAsync(60000);

        expect(events).toEqual(['online']); // so devices still catch up
        expect(messaging.lost).toBe(false);
    });

    test('a longer drop is announced once, until the stream is back', async () => {
        const {messaging, events} = await startOnline();

        latest().emit('close');
        await jest.advanceTimersByTimeAsync(5000);
        latest().emit('close'); // every failed reconnect attempt closes again
        expect(events).toEqual([]);
        await jest.advanceTimersByTimeAsync(5000);
        expect(events).toEqual(['offline']);
        expect(messaging.lost).toBe(true);

        latest().emit('close');
        await jest.advanceTimersByTimeAsync(20000);
        expect(events).toEqual(['offline']);

        latest().emit('connect');
        expect(events).toEqual(['offline', 'online']);
        expect(messaging.lost).toBe(false);
    });

    test('a stream that never came up is not lost', async () => {
        const {messaging, events} = await startMessaging();
        latest().emit('close');
        await jest.advanceTimersByTimeAsync(600000);
        expect(events).toEqual([]);
        expect(messaging.lost).toBe(false);
    });

    test('a connection that could not subscribe is not online, because nothing arrives on it', async () => {
        const {messaging, events} = await startMessaging();
        latest().subscribeError = new Error('Subscribe error');
        latest().emit('connect');
        expect(events).toEqual([]);
        expect(messaging.connected).toBe(false);
    });

    test('a report that overtakes the answer to the subscription is not lost', async () => {
        const {messaging, events} = await startOnline();
        const wasLost = [];
        messaging.subscribeDevice('dev1', () => wasLost.push(messaging.lost));
        latest().emit('close');
        await jest.advanceTimersByTimeAsync(10000);

        let acknowledge;
        latest().subscribe.mockImplementationOnce((topic, callback) => { acknowledge = callback; });
        latest().connected = true;
        latest().emit('connect');
        jest.spyOn(messaging, '_decrypt').mockReturnValue(JSON.stringify({devId: 'dev1', status: [{code: 'smoke_sensor_status', value: 'alarm'}]}));
        latest().emit('message', 'topic', Buffer.from(JSON.stringify({protocol: 4, data: 'x'})));
        expect(wasLost).toEqual([false]);
        acknowledge(null);
        expect(events).toEqual(['offline', 'online']);
    });

    test('a report that is still being processed after the connection closed does not end the outage', async () => {
        const {messaging, events} = await startOnline();
        latest().connected = false;
        latest().emit('close');
        latest().emit('message', 'topic', Buffer.from('{}'));
        expect(messaging.connected).toBe(false);
        await jest.advanceTimersByTimeAsync(10000);
        expect(events).toEqual(['offline']);
    });

    test('new credentials are requested during an outage, less and less often', async () => {
        const {api} = await startOnline();
        api.getMqttConfig.mockClear();

        latest().emit('close');
        await jest.advanceTimersByTimeAsync(10000 + 60000);
        expect(api.getMqttConfig).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60000);
        expect(api.getMqttConfig).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60000);
        expect(api.getMqttConfig).toHaveBeenCalledTimes(2);

        latest().emit('connect');
        api.getMqttConfig.mockClear();
        await jest.advanceTimersByTimeAsync(RENEWAL - 1000);
        expect(api.getMqttConfig).not.toHaveBeenCalled();
    });

    test('only the start and the end of an outage are logged above debug', async () => {
        const {log} = await startOnline();
        expect(log.info).toHaveBeenCalledTimes(1);
        log.info.mockClear();

        latest().emit('close');
        latest().emit('connect');
        await jest.advanceTimersByTimeAsync(RENEWAL);
        latest().emit('connect');
        expect(log.info).not.toHaveBeenCalled();

        latest().emit('close');
        await jest.advanceTimersByTimeAsync(3600000);
        latest().emit('connect');
        expect(log.info).toHaveBeenCalledTimes(2);
        expect(log.warn).not.toHaveBeenCalled();
        expect(log.error).not.toHaveBeenCalled();
    });
});

describe('TuyaCloudMessaging — credential renewal', () => {
    test('a renewal that works is not an outage', async () => {
        const {events} = await startOnline();
        const old = latest();

        await jest.advanceTimersByTimeAsync(RENEWAL);
        expect(latest()).not.toBe(old);
        expect(old.end).toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(2000);
        latest().emit('connect');
        await jest.advanceTimersByTimeAsync(60000);

        expect(events).toEqual(['online']);
    });

    test('the old connection stays up while the new credentials are on their way', async () => {
        const {messaging, api, events} = await startOnline();
        const old = latest();
        api.getMqttConfig.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(CONFIG), 15000)));

        await jest.advanceTimersByTimeAsync(RENEWAL + 14000);
        expect(old.end).not.toHaveBeenCalled();
        expect(messaging.connected).toBe(true);
        expect(events).toEqual([]);
    });

    test('a renewal that connects nowhere is an outage', async () => {
        const {events} = await startOnline();
        await jest.advanceTimersByTimeAsync(RENEWAL + 10000);
        expect(events).toEqual(['offline']);
    });

    test('a failed renewal is an outage once the old credentials expire', async () => {
        const {api, events} = await startOnline();
        api.getMqttConfig.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));

        await jest.advanceTimersByTimeAsync(RENEWAL + 30000);
        expect(events).toEqual([]);
        await jest.advanceTimersByTimeAsync(60000);
        expect(events).toEqual(['offline']);

        api.getMqttConfig.mockResolvedValue(CONFIG);
        await jest.advanceTimersByTimeAsync(60000);
        latest().emit('connect');
        expect(events).toEqual(['offline', 'online']);
    });

    test('a client replaced while connecting can still time out without crashing Homebridge', async () => {
        const {messaging} = await startMessaging();
        const old = latest();
        await messaging._connect();
        expect(latest()).not.toBe(old);
        expect(() => old.emit('error', new Error('connack timeout'))).not.toThrow();
    });

    test('stopping is not an outage', async () => {
        const {messaging, events} = await startOnline();
        messaging.stop();
        await jest.advanceTimersByTimeAsync(RENEWAL * 2);
        expect(events).toEqual([]);
        expect(mockClients).toHaveLength(1);
    });
});
