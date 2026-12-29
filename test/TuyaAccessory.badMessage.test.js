'use strict';

const TuyaAccessory = require('../lib/TuyaAccessory');

const makeLog = () => Object.assign(jest.fn(), {
    debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn()
});
const makeDevice = (version = '3.4') => new TuyaAccessory({
    id: 'bf1234567890abcdef12', key: '0123456789abcdef', ip: '192.168.1.50',
    name: 'Blaster', version, connect: false, log: makeLog()
});

// Shaped like the frame a 3.4 IR blaster sent when it dropped the session:
// command 3, return code 1, four payload bytes and an HMAC made with neither
// the local key nor the session key.
const rejectedSessionFrame = () => {
    const frame = Buffer.alloc(60);
    frame.writeUInt32BE(0x000055aa, 0);
    frame.writeUInt32BE(0x27b2, 4);
    frame.writeUInt32BE(3, 8);
    frame.writeUInt32BE(44, 12);
    frame.writeUInt32BE(1, 16);
    frame.writeUInt32BE(0x2c774cd7, 20);
    frame.fill(0xab, 24, 56);
    frame.writeUInt32BE(0x0000aa55, 56);
    return frame;
};

describe('a message that fails its integrity check', () => {
    test('still makes the 3.4 handler throw on its own', () => {
        const device = makeDevice();
        expect(() => device._msgHandler_3_4({msg: rejectedSessionFrame()}, jest.fn())).toThrow(/HMAC mismatch/);
    });

    test('reconnects the device instead of crashing the process', () => {
        const device = makeDevice();
        device._socket = {destroyed: false, emit: jest.fn()};
        const callback = jest.fn();

        expect(() => device._handleMessageSafely(device._msgHandler_3_4.bind(device), {msg: rejectedSessionFrame()}, callback)).not.toThrow();

        expect(callback).toHaveBeenCalledTimes(1);
        expect(device._socket.emit).toHaveBeenCalledWith('error', expect.objectContaining({message: expect.stringMatching(/HMAC mismatch/)}));
        expect(device.log.debug).toHaveBeenCalledWith(expect.stringMatching(/^Dropping the session with Blaster/));
    });

    test('keeps the queue moving for the next message', done => {
        const device = makeDevice();
        device._socket = {destroyed: false, emit: jest.fn()};
        const next = jest.fn();
        device._msgHandler_3_4 = jest.fn((task, callback) => {
            if (task.bad) throw new Error('HMAC mismatch');
            next();
            callback();
        });
        const handler = device._msgHandler_3_4;
        const queue = require('async').queue((task, callback) => device._handleMessageSafely(handler, task, callback), 1);

        queue.push({bad: true});
        queue.push({bad: false});
        queue.drain(() => {
            expect(next).toHaveBeenCalledTimes(1);
            done();
        });
    });

    test('does not reconnect a socket that is already gone', () => {
        const device = makeDevice();
        device._socket = {destroyed: true, emit: jest.fn()};
        device._handleMessageSafely(() => { throw new Error('bad'); }, {}, jest.fn());
        expect(device._socket.emit).not.toHaveBeenCalled();
    });

    test('passes a well-formed message straight through, calling back once', () => {
        const device = makeDevice('3.3');
        const callback = jest.fn();
        device._handleMessageSafely((task, cb) => { cb(); cb(); }, {}, callback);
        expect(callback).toHaveBeenCalledTimes(1);
    });
});
