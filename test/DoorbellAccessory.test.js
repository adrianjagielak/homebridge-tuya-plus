'use strict';

const EventEmitter = require('events');
const https = require('https');
const DoorbellAccessory = require('../lib/DoorbellAccessory');
const { HAP, makeInstance } = require('./support/mocks');

// Registers the doorbell and returns its camera delegate plus a way to ring it.
function register() {
    const { instance, accessory, device, platform } = makeInstance(DoorbellAccessory, {}, { type: 'doorbell' });
    instance.hap = {
        ...HAP,
        CameraController: class {},
        SRTPCryptoSuites: {},
        H264Profile: {},
        H264Level: {},
        AudioStreamingCodecType: {},
        AudioStreamingSamplerate: {},
    };
    instance._registerCharacteristics({});
    const onChange = device.on.mock.calls.find(([event]) => event === 'change')[1];
    return {
        delegate: instance.streamingDelegate,
        log: platform.log,
        ring: imageUrl => onChange({ '154': Buffer.from(imageUrl).toString('base64') }),
        rings: accessory._mockService.updateCharacteristic,
    };
}

afterEach(() => jest.restoreAllMocks());

describe('DoorbellAccessory image fetch', () => {
    test('stores the image and rings', () => {
        const response = Object.assign(new EventEmitter(), { statusCode: 200 });
        jest.spyOn(https, 'get').mockImplementation((_, onResponse) => {
            onResponse(response);
            return new EventEmitter();
        });
        const { delegate, ring, rings } = register();

        ring('https://example.com/image.jpg');
        response.emit('data', Buffer.from('jpeg'));
        response.emit('end');

        expect(delegate.cameraImage.toString()).toBe('jpeg');
        expect(rings).toHaveBeenCalledTimes(1);
    });

    // An 'error' event nobody listens for is thrown, which took the bridge down.
    test('logs an unreachable image server instead of crashing', () => {
        const request = new EventEmitter();
        jest.spyOn(https, 'get').mockReturnValue(request);
        const { log, ring, rings } = register();

        ring('https://example.com/image.jpg');

        expect(() => request.emit('error', new Error('getaddrinfo ENOTFOUND example.com'))).not.toThrow();
        expect(rings).toHaveBeenCalledTimes(1);
        expect(log.error).toHaveBeenCalledWith('Doorbell image fetch error:', 'getaddrinfo ENOTFOUND example.com');
    });

    test('logs an image URL that can not be requested instead of crashing', () => {
        const { log, ring, rings } = register();
        expect(() => ring('ftp://example.com/image.jpg')).not.toThrow();
        expect(log.error).toHaveBeenCalledTimes(1);
        expect(rings).toHaveBeenCalledTimes(1);
    });

    // Whoever has the URL can see the visitor, and url.parse() quotes it.
    test('keeps an invalid image URL out of the log', () => {
        const { log, ring, rings } = register();
        ring('https://example.com:port/image.jpg?signature=abc');
        expect(log.error).toHaveBeenCalledWith('Doorbell image fetch error:', 'Invalid URL');
        expect(rings).toHaveBeenCalledTimes(1);
    });

    test('rings without a picture when the server answers with an error', () => {
        const response = Object.assign(new EventEmitter(), { statusCode: 403, resume: jest.fn() });
        jest.spyOn(https, 'get').mockImplementation((_, onResponse) => {
            onResponse(response);
            return new EventEmitter();
        });
        const { log, ring, rings } = register();
        ring('https://example.com/image.jpg');
        expect(log.error).toHaveBeenCalledWith('Doorbell image fetch error:', 'HTTP 403');
        expect(rings).toHaveBeenCalledTimes(1);
    });

    test('gives up on a server that never answers, and rings once', () => {
        const request = new EventEmitter();
        request.destroy = jest.fn(err => { request.emit('error', err); request.emit('error', err); });
        const get = jest.spyOn(https, 'get').mockReturnValue(request);
        const { ring, rings } = register();
        ring('https://example.com/image.jpg');
        expect(get.mock.calls[0][0].timeout).toBeGreaterThan(0);
        expect(rings).not.toHaveBeenCalled();
        request.emit('timeout');
        expect(rings).toHaveBeenCalledTimes(1);
    });

    test('never shows the previous visitor for a ring without a picture', () => {
        const request = new EventEmitter();
        jest.spyOn(https, 'get').mockReturnValue(request);
        const { delegate, ring } = register();
        delegate.setCameraImage(Buffer.from('previous visitor'));
        ring('https://example.com/image.jpg');
        request.emit('error', new Error('offline'));

        const callback = jest.fn();
        delegate.handleSnapshotRequest({}, callback);
        expect(callback).toHaveBeenCalledWith(expect.any(Error));
    });
});

describe('DoorbellAccessory live video', () => {
    test('is refused right away, not left for HomeKit to time out', () => {
        const callback = jest.fn();
        register().delegate.prepareStream({}, callback);
        expect(callback).toHaveBeenCalledWith(expect.any(Error));
    });
});
