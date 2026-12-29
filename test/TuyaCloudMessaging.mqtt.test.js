'use strict';

// The real mqtt.js client on an in-memory connection, because the outage detection
// depends on when it reports a subscription as done.

const {Duplex} = require('stream');

const mockConnections = [];
let mockSubackCode = 0;

// Just enough of a broker: accepts every CONNECT and answers every SUBSCRIBE.
class MockBroker extends Duplex {
    constructor() {
        super();
        this.received = Buffer.alloc(0);
        mockConnections.push(this);
    }
    _read() {}
    _write(chunk, encoding, callback) {
        this.received = Buffer.concat([this.received, chunk]);
        // Every packet here is shorter than 128 bytes: type, length, content.
        while (this.received.length >= 2 && this.received.length >= 2 + this.received[1]) {
            const type = this.received[0] >> 4;
            const content = this.received.subarray(2, 2 + this.received[1]);
            this.received = this.received.subarray(2 + this.received[1]);
            if (type === 1) this.push(Buffer.from([0x20, 2, 0, 0]));
            if (type === 8) this.push(Buffer.from([0x90, 3, content[0], content[1], mockSubackCode]));
        }
        callback();
    }
}

jest.mock('mqtt', () => {
    const {MqttClient} = jest.requireActual('mqtt');
    return {connect: (url, options) => new MqttClient(() => new MockBroker(), {...options, reconnectPeriod: 10})};
});

const TuyaCloudMessaging = require('../lib/TuyaCloudMessaging');

const log = {info: () => {}, warn: () => {}, error: () => {}, debug: jest.fn()};
const nextEvent = (emitter, event) => new Promise(resolve => emitter.once(event, resolve));

test('after a drop, the stream is only online again once the broker accepted the subscription', async () => {
    const api = {getMqttConfig: async () => ({url: 'mqtt://broker', client_id: 'c', username: 'u', password: 'p', source_topic: {device: 'topic'}})};
    const messaging = new TuyaCloudMessaging({api, log});
    try {
        messaging.start();
        await nextEvent(messaging, 'online');

        const onOnline = jest.fn();
        messaging.on('online', onOnline);
        mockSubackCode = 0x80; // refused
        const refused = new Promise(resolve => log.debug.mockImplementation(line => { if (line.includes('subscribe error')) resolve(); }));
        mockConnections[0].destroy();
        await refused;
        expect(mockConnections).toHaveLength(2);
        expect(messaging.connected).toBe(false);
        expect(onOnline).not.toHaveBeenCalled();

        mockSubackCode = 0;
        mockConnections[1].destroy();
        await nextEvent(messaging, 'online');
        expect(messaging.connected).toBe(true);
    } finally {
        messaging.stop();
    }
});
