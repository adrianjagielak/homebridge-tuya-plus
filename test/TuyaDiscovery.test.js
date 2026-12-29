'use strict';

const crypto = require('crypto');
const TuyaDiscovery = require('../lib/TuyaDiscovery');

const UDP_KEY = Buffer.from('6c1ec8e2bb9bb59ab50b0daf649b410a', 'hex');
const SENDER = {address: '192.168.1.99'};

const makeLog = () => Object.assign(jest.fn(), {
    debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn()
});

// A 0x55aa … 0xaa55 datagram of exactly `length` bytes, zero-filled in between.
const framedDatagram = length => {
    const datagram = Buffer.alloc(length);
    datagram.writeUInt32BE(0x000055aa, 0);
    datagram.writeUInt32BE(0x0000aa55, length - 4);
    return datagram;
};

const encryptedBroadcast = payload => {
    const cipher = crypto.createCipheriv('aes-128-ecb', UDP_KEY, '');
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
    const datagram = framedDatagram(28 + encrypted.length);
    datagram.writeUInt32BE(datagram.length - 16, 12);
    encrypted.copy(datagram, 20);
    return datagram;
};

describe('datagrams too short to be a Tuya frame', () => {
    let found;

    beforeEach(() => {
        found = [];
        TuyaDiscovery.log = makeLog();
        TuyaDiscovery.on('discover', device => found.push(device));
    });

    afterEach(() => {
        TuyaDiscovery.removeAllListeners();
        TuyaDiscovery.discovered.clear();
    });

    // These run in a socket's 'message' handler, where a throw is uncaught and
    // ends the process.
    test.each([6666, 6667, 7000])('are ignored on port %i', port => {
        for (let length = 0; length < 16; length++) {
            expect(() => TuyaDiscovery._onDgramMessage(port, Buffer.alloc(length), SENDER)).not.toThrow();
        }
        for (let length = 8; length < 16; length++) {
            expect(() => TuyaDiscovery._onDgramMessage(port, framedDatagram(length), SENDER)).not.toThrow();
        }

        expect(found).toEqual([]);
        ['info', 'warn', 'error'].forEach(level => expect(TuyaDiscovery.log[level]).not.toHaveBeenCalled());
    });

    test('do not stop a later broadcast from being discovered', () => {
        TuyaDiscovery._onDgramMessage(6667, Buffer.alloc(0), SENDER);
        TuyaDiscovery._onDgramMessage(6667, encryptedBroadcast({gwId: 'bf1234567890abcdef12', ip: '192.168.1.99', version: '3.4'}), SENDER);

        expect(found).toEqual([{id: 'bf1234567890abcdef12', ip: '192.168.1.99', version: '3.4'}]);
    });
});
