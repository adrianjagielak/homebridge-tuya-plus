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
        const { log, ring } = register();

        ring('https://example.com/image.jpg');

        expect(() => request.emit('error', new Error('getaddrinfo ENOTFOUND example.com'))).not.toThrow();
        expect(log.error).toHaveBeenCalledWith('Doorbell image fetch error:', 'getaddrinfo ENOTFOUND example.com');
    });

    test('logs an image URL that can not be requested instead of crashing', () => {
        const { log, ring } = register();
        expect(() => ring('ftp://example.com/image.jpg')).not.toThrow();
        expect(log.error).toHaveBeenCalledTimes(1);
    });
});

describe('DoorbellAccessory live video', () => {
    test('is refused right away, not left for HomeKit to time out', () => {
        const callback = jest.fn();
        register().delegate.prepareStream({}, callback);
        expect(callback).toHaveBeenCalledWith(expect.any(Error));
    });
});
