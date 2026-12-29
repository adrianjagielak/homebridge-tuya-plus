'use strict';

// Runs the plugin with every private value it can meet replaced by a marked one,
// and checks that no log line, at any level, shows any of them.

const crypto = require('crypto');
const EventEmitter = require('events');
const fs = require('fs');
const https = require('https');
const util = require('util');
const { HAP, makeMockAccessory, makeMockCharacteristic, makeMockService } = require('./support/mocks');
const TuyaAccessory = require('../lib/TuyaAccessory');
const TuyaCloudApi = require('../lib/TuyaCloudApi');
const TuyaCloudDevice = require('../lib/TuyaCloudDevice');
const TuyaCloudMessaging = require('../lib/TuyaCloudMessaging');
const TuyaDevice = require('../lib/TuyaDevice');
const TuyaDiscovery = require('../lib/TuyaDiscovery');
const configSchema = require('../config.schema.json');

const DEVICE_ID = 'bfdeviceid0000000001';
const LOCAL_KEY = 'wj3degzdpcf54erf';
const PUBLIC_IP = '203.0.113.77';
const PICTURE_URL = 'https://pics.example.com/visitor.jpg?sig=5dhqd3dqciu4jhvm';
// All of them made up.
const PRIVATE = {
    localKey: LOCAL_KEY,
    publicIp: PUBLIC_IP,
    accessId: 'gnzgedp95w77zvrmrfv9',
    accessKey: 'x6ueh4kxj94cewxy97eft8edv6u2yb7y',
    account: 'residentashley',
    password: 'ACCOUNTPASSWORD1',
    passwordHash: crypto.createHash('md5').update('ACCOUNTPASSWORD1').digest('hex'),
    token: 'kh9dpuir339fk63ti5t4y2qjfmjqqa9m',
    refreshToken: 'suaj4zwid73333g83dnep6khxdgajgzb',
    uid: 'ep2jsyz8hh9788vfjgxs',
    owner: '987654321',
    latitude: '52.229999',
    longitude: '21.012222',
    uuid: '8kbpzjbvfszkyqxq',
    mqttClient: 'cloud_nr3qn9ybbt8sny6yzfqg',
    mqttUser: 'cloud_q8nxp8a8yfh2n8m5xf37',
    mqttPassword: '3fkkibj7j8yjibagi5npbspurws4idy7',
    mqttTopic: 'cloud/token/in/4ijb6majmj8hdw8gdrnt',
    pictureUrl: PICTURE_URL,
    pictureUrlBase64: Buffer.from(PICTURE_URL).toString('base64'),
    doorCode: '4711990815'
};
// The end of a long value counts as well: masking used to leave it readable.
const FRAGMENTS = Object.values(PRIVATE)
    .flatMap(value => value.length >= 16 ? [value, value.slice(-4)] : [value]);
const MARKERS = FRAGMENTS.flatMap(fragment => [fragment, Buffer.from(fragment).toString('hex')]);

function makeLog() {
    const lines = [];
    const log = (...args) => lines.push(util.format(...args));
    ['debug', 'info', 'warn', 'error'].forEach(level => { log[level] = log; });
    return { log, lines };
}

function expectPrivate(lines, moreMarkers = []) {
    expect(lines.length).toBeGreaterThan(0);
    const leaks = [...MARKERS, ...moreMarkers].filter(marker => lines.some(line => line.includes(marker)));
    expect(leaks.map(marker => [marker, lines.find(line => line.includes(marker))])).toEqual([]);
}

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

// An accessory that already has every service, each with its own characteristics.
function makeAccessory() {
    const characteristics = new Map();
    const service = Object.assign(makeMockService(), {
        addLinkedService: jest.fn(),
        getCharacteristic: jest.fn(type => {
            if (!characteristics.has(type)) characteristics.set(type, makeMockCharacteristic(0));
            return characteristics.get(type);
        })
    });
    return Object.assign(makeMockAccessory(), {
        addService: jest.fn(() => service), getService: jest.fn(() => service), getServiceById: jest.fn(() => service)
    });
}

describe('every device type', () => {
    const Characteristic = Object.assign(class {}, HAP.Characteristic);
    const hap = {
        ...HAP, Characteristic, uuid: { generate: s => 'uuid:' + s },
        CameraController: class {}, SRTPCryptoSuites: {}, H264Profile: {}, H264Level: {},
        AudioStreamingCodecType: {}, AudioStreamingSamplerate: {}
    };
    let TuyaLan;
    require('../index')({
        platformAccessory: function PlatformAccessory() { return makeAccessory(); },
        hap,
        registerPlatform: (plugin, name, cls) => { TuyaLan = cls; }
    });
    const types = [
        'Doorbell', // supported, but not offered in the settings form
        ...configSchema.schema.properties.devices.items.properties.type.oneOf.map(option => option.enum[0]).filter(type => type !== 'null')
    ];

    // Every data point holds the private value, including those the type uses.
    const fill = value => Object.fromEntries(Array.from({ length: 250 }, (_, i) => [i + 1, value]));

    const withOwnLogLines = [['GarageDoor', 'Kogan'], ['GarageDoor', 'Daspi'], ['AirPurifier', 'Breville']];

    test.each([...types.map(type => [type, '']), ...withOwnLogLines])('%s %s', (type, manufacturer) => {
        jest.useFakeTimers();
        jest.spyOn(https, 'get').mockImplementation(() => { throw new Error(`Invalid URL: ${PICTURE_URL}`); });
        jest.spyOn(fs, 'readFileSync').mockReturnValue('{"off": "QUJD", "cool": {"24": "QUJD"}}');
        const { log, lines } = makeLog();
        const api = { hap, on: jest.fn(), user: { storagePath: () => '/tmp' } };
        const platform = new TuyaLan(log, { devices: [] }, api);
        platform.registerPlatformAccessories = jest.fn();
        platform._updateAccessoryInformation = jest.fn();
        const device = Object.assign(new EventEmitter(), {
            context: {
                id: DEVICE_ID, name: 'Device', UUID: 'uuid', type, key: LOCAL_KEY, manufacturer, irCodesFile: 'ac.json',
                outlets: [{ name: 'One', dp: 1 }], valves: [{ name: 'One', dp: 1 }], showAirQuality: true, syncBrightnessToWled: PUBLIC_IP
            },
            state: fill(PRIVATE.pictureUrlBase64),
            connected: true,
            _connect: jest.fn(),
            update: jest.fn(() => true)
        });
        platform.addAccessory(device);
        device.emit('connect');
        [PRIVATE.pictureUrlBase64, PICTURE_URL].forEach(value => {
            device.state = fill(value);
            device.emit('change', device.state, device.state);
        });

        expect(lines.filter(line => line.includes('could not be set up'))).toEqual([]);
        expect(lines.some(line => line.startsWith('Ready to handle Device'))).toBe(true);
        expectPrivate(lines);
    });

    // The data point holds something else than the type expects, which is when the
    // unusual values are logged, at any level.
    test.each([['GarageDoor', 2], ['SimpleGarageDoor', 105], ['SimpleBlinds', 1], ['AirPurifier', 3]])('%s with a door code as its state', (type, dp) => {
        const { log, lines } = makeLog();
        const platform = new TuyaLan(log, { devices: [] }, { hap, on: jest.fn() });
        platform.registerPlatformAccessories = jest.fn();
        platform._updateAccessoryInformation = jest.fn();
        const state = { [dp]: Number(PRIVATE.doorCode), unlock_password: Number(PRIVATE.doorCode) };
        const device = Object.assign(new EventEmitter(), {
            context: { id: DEVICE_ID, name: 'Device', UUID: 'uuid', type }, state, connected: true, _connect: jest.fn(),
            cloud: { codeByDpId: { [dp]: 'unlock_password' } }
        });
        platform.addAccessory(device);
        device.emit('change', state, state);
        device.emit('change', { [dp]: Number(PRIVATE.doorCode) }, state);

        expect(lines.join('\n')).toMatch(/UNKNOWN STAT|unknown state DP|saw change to|Unhandled/);
        expectPrivate(lines);
    });

    test('settings that are quoted in an error', () => {
        const { log, lines } = makeLog();
        const platform = new TuyaLan(log, { devices: [] }, { hap, on: jest.fn() });
        const pasted = { id: DEVICE_ID, key: LOCAL_KEY };
        [{ type: 'CustomMultiOutlet', outlets: [pasted] }, { type: 'CustomMultiOutlet', outlets: LOCAL_KEY }, { type: 'IrrigationSystem', valves: [pasted] }].forEach(context => {
            const device = Object.assign(new EventEmitter(), { context: { id: DEVICE_ID, name: 'Device', UUID: 'uuid', ...context }, state: {}, connected: true, _connect: jest.fn() });
            platform.registerPlatformAccessories = jest.fn();
            platform._updateAccessoryInformation = jest.fn();
            platform.addAccessory(device);
            device.emit('change', {}, {});
        });

        expect(lines.filter(line => line.includes('could not be set up'))).toHaveLength(3);
        expectPrivate(lines);
    });
});

describe('the LAN protocol', () => {
    const makeDevice = (version, log) => {
        const device = new TuyaAccessory({ id: DEVICE_ID, key: LOCAL_KEY, ip: '192.168.1.50', name: 'Device', version, connect: false, log });
        device.connected = true;
        device._socket = { write: jest.fn(() => true), emit: jest.fn(), destroyed: false };
        return device;
    };
    const plainFrame = (cmd, payload) => {
        const frame = Buffer.alloc(24 + payload.length);
        frame.writeUInt32BE(0x000055aa, 0);
        frame.writeUInt32BE(cmd, 8);
        frame.writeUInt32BE(payload.length + 8, 12);
        frame.write(payload, 16);
        frame.writeUInt32BE(0x0000aa55, frame.length - 4);
        return frame;
    };

    const message = {
        devId: DEVICE_ID, local_key: LOCAL_KEY, uid: PRIVATE.uid, owner: { name: PRIVATE.account },
        data: { dps: { '154': PRIVATE.pictureUrlBase64, '5': PRIVATE.doorCode }, token: PRIVATE.token }
    };

    test.each(['3.1', '3.3', '3.4', '3.5'])('messages the plugin does not understand (%s)', version => {
        const { log, lines } = makeLog();
        const device = makeDevice(version, log);
        if (version === '3.1') device.context.intro = false;
        const handler = device[`_msgHandler_${version.replace('.', '_')}`].bind(device);
        const receive = frame => device._handleMessageSafely(handler, { msg: frame }, jest.fn());

        [8, 10, 16, 64].forEach(cmd => {
            receive(plainFrame(cmd, JSON.stringify(message)));
            receive(plainFrame(cmd, JSON.stringify(message).slice(0, -3)));
            device._send({ cmd, data: message });
            device._send({ cmd, data: LOCAL_KEY });
        });
        device._socket.write.mock.calls.forEach(([frame]) => receive(frame));

        expect(lines.some(line => line.includes('with command'))).toBe(true);
        expectPrivate(lines);
    });

    test.each(['3.4', '3.5'])('a failed key negotiation (%s)', version => {
        const { log, lines } = makeLog();
        const device = makeDevice(version, log);
        device._tmpLocalKey = crypto.randomBytes(16);
        device._send({ cmd: 4, data: crypto.randomBytes(48) });

        const handler = device[`_msgHandler_${version.replace('.', '_')}`].bind(device);
        device._handleMessageSafely(handler, { msg: device._socket.write.mock.calls[0][0] }, jest.fn());

        expect(lines).toEqual(['Dropping the session with Device after a bad message: HMAC mismatch(keys)']);
        expect(device._socket.emit.mock.calls[0][1].message).toBe('HMAC mismatch(keys)');
    });

    test('discovery broadcasts the plugin does not understand', () => {
        const { log, lines } = makeLog();
        TuyaDiscovery.log = log;
        const sender = { address: '192.168.1.99' };
        const broadcast = JSON.stringify({ gwId: DEVICE_ID, uuid: PRIVATE.uuid, token: PRIVATE.token, ssid: 'x' });
        const framed = text => plainFrame(0, '\0\0\0\0' + text);
        TuyaDiscovery._onDgramMessage(6666, framed(broadcast), sender);
        TuyaDiscovery._onDgramMessage(6666, framed(broadcast.slice(0, -2)), sender);

        expect(lines).toHaveLength(3);
        expect(lines[0]).toContain(DEVICE_ID);
        expectPrivate(lines);
    });
});

describe('state changes', () => {
    test('are logged without private data points', () => {
        const { log, lines } = makeLog();
        const device = new TuyaDevice({ id: DEVICE_ID, key: LOCAL_KEY, name: 'Device', type: 'doorbell', log, logStateChanges: true, connect: false });
        device.lan = Object.assign(new EventEmitter(), { connected: true, state: { '1': true, '154': PRIVATE.pictureUrlBase64, '5': PRIVATE.doorCode } });
        device._wire(device.lan, 'lan');
        device.lan.emit('change');
        device.lan.state = { ...device.lan.state, '1': false, '154': PICTURE_URL };
        device.lan.emit('change');

        expect(lines[1]).toBe(`Device: state changed (lan) → {"1":false,"154":"[hidden, ${PICTURE_URL.length} characters]"}`);
        expectPrivate(lines);
    });
});

describe('the Tuya Cloud', () => {
    const DEVICE_RECORD = {
        id: DEVICE_ID, name: 'Device', product_name: 'Doorbell', online: true, local_key: LOCAL_KEY, uid: PRIVATE.uid, owner_id: PRIVATE.owner,
        ip: PUBLIC_IP, lat: PRIVATE.latitude, lon: PRIVATE.longitude, uuid: PRIVATE.uuid,
        status: [{ code: 'switch_1', value: true }, { code: 'doorbell_pic', value: PRIVATE.pictureUrlBase64 }]
    };
    const PROPERTIES = [
        { code: 'switch_1', dp_id: 1, value: true },
        { code: 'unlock_password', dp_id: 5, value: Number(PRIVATE.doorCode) },
        { code: 'doorbell_pic', dp_id: 154, value: PRIVATE.pictureUrlBase64 },
        { dpId: 6, value: Number(PRIVATE.doorCode) }
    ];
    const RESULTS = {
        'authorized-login': { access_token: PRIVATE.token, refresh_token: PRIVATE.refreshToken, uid: PRIVATE.uid, expire_time: 7200 },
        'access-config': {
            url: 'ssl://m1.tuyaeu.com:8883', client_id: PRIVATE.mqttClient, username: PRIVATE.mqttUser, password: PRIVATE.mqttPassword,
            source_topic: { device: PRIVATE.mqttTopic }, sink_topic: { device: PRIVATE.mqttTopic }, expire_time: 7200
        },
        properties: { properties: PROPERTIES },
        status: PROPERTIES,
        [DEVICE_ID]: DEVICE_RECORD
    };

    const makeApi = log => new TuyaCloudApi({
        accessId: PRIVATE.accessId, accessKey: PRIVATE.accessKey, username: PRIVATE.account, password: PRIVATE.password,
        countryCode: '48', region: 'eu', log, logHttp: true
    });

    // `reply` gets the path and returns the raw response body, or throws. Returns
    // the signatures of the requests, as they are made.
    function mockCloud(reply) {
        const signatures = [];
        jest.spyOn(crypto, 'randomUUID').mockReturnValue('nonce');
        jest.spyOn(https, 'request').mockImplementation((options, onResponse) => {
            signatures.push(options.headers.sign);
            const request = Object.assign(new EventEmitter(), { setTimeout: jest.fn(), write: jest.fn() });
            request.end = () => process.nextTick(() => {
                let body;
                try { body = reply(options.path); } catch (ex) { return request.emit('error', ex); }
                const response = Object.assign(new EventEmitter(), { statusCode: 200, setEncoding: jest.fn() });
                onResponse(response);
                response.emit('data', body);
                response.emit('end');
            });
            return request;
        });
        return signatures;
    }
    const succeed = path => JSON.stringify({ success: true, t: 1, tid: 'trace', result: RESULTS[path.split('/').pop()] ?? true });

    test('every request the plugin makes, with debug.logCloudHttp', async () => {
        const { log, lines } = makeLog();
        const api = makeApi(log);
        const signatures = mockCloud(succeed);

        await api.getDeviceInfo(DEVICE_ID);
        await api.getShadowProperties(DEVICE_ID);
        await api.getStatus(DEVICE_ID);
        await api.getMqttConfig('link');
        await api.sendCommands(DEVICE_ID, [{ code: 'switch_1', value: true }, { code: 'pin_code', value: Number(PRIVATE.doorCode) }]);
        await api.sendProperties(DEVICE_ID, [{ code: 'switch_1', value: true }, { code: 'pin_code', value: Number(PRIVATE.doorCode) }]);

        expect(lines).toHaveLength(7);
        // Still good for what the trace is for.
        expect(lines[1]).toContain(`GET /v1.0/devices/${DEVICE_ID} → HTTP 200`);
        expect(lines[1]).toContain('"online":true');
        expect(lines[2]).toContain('{"code":"switch_1","dp_id":1,"value":true}');
        expect(lines[6]).toContain('switch_1');
        expect(signatures).toHaveLength(7);
        expectPrivate(lines, signatures);
    });

    test.each([
        ['an error that names the public IP address', () => JSON.stringify({ success: false, code: 1114, msg: `your ip(${PUBLIC_IP}) don't have access to this API` })],
        ['a response that was cut off', path => succeed(path).slice(0, -4)],
        ['an error that repeats the account name', () => JSON.stringify({ success: false, code: 1013, msg: `user ${PRIVATE.account} not found` })],
        ['a web page', () => `<html><title>403 Forbidden</title>Your IP: ${PUBLIC_IP}, ${PRIVATE.account}</html>`],
        ['a connection error', () => { throw Object.assign(new Error(`connect ETIMEDOUT ${PUBLIC_IP}:443`), { code: 'ETIMEDOUT' }); }]
    ])('%s', async (_, reply) => {
        const { log, lines } = makeLog();
        const api = makeApi(log);
        const messaging = new TuyaCloudMessaging({ api, log });
        const device = new TuyaCloudDevice({ id: DEVICE_ID, name: 'Device', cloudApi: api, messaging, log, connect: false });

        // Fails to log in, and then with a token every later request.
        for (const token of [null, PRIVATE.token]) {
            mockCloud(reply);
            Object.assign(api, { _token: token, uid: PRIVATE.uid, _tokenExpiry: Date.now() + 1e6 });
            await device._connect();
            await device._refreshState();
            await device._catchupOnce();
            device.connected = true;
            await device.update({ switch_1: true });
            await messaging._connect().catch(ex => log(ex.message));
        }
        device.stop();
        messaging.stop();

        expect(lines.some(line => line.startsWith('Device: Tuya Cloud connection failed'))).toBe(true);
        expectPrivate(lines);
    });

    test('data points, realtime updates and failed writes', async () => {
        const { log, lines } = makeLog();
        const messaging = Object.assign(new TuyaCloudMessaging({ api: {}, log }), { _started: true });
        const api = {
            isConfigured: () => true,
            getShadowProperties: async () => PROPERTIES,
            getDeviceInfo: async () => DEVICE_RECORD,
            sendCommands: async () => false
        };
        const device = new TuyaDevice({ id: DEVICE_ID, name: 'Device', type: 'doorbell', cloudApi: api, messaging, log, logStateChanges: true, connect: false });
        device._connect();
        await new Promise(setImmediate);

        messaging._decrypt = text => text;
        const status = [{ code: 'unlock_password', value: Number(PRIVATE.doorCode) + 1 }, { '154': PICTURE_URL }];
        messaging._onMessage('topic', JSON.stringify({ protocol: 4, data: JSON.stringify({ devId: DEVICE_ID, status }) }));
        messaging.subscribeDevice('other', () => { throw new Error(`can't use ${PICTURE_URL}`); });
        messaging._onMessage('topic', JSON.stringify({ protocol: 4, data: JSON.stringify({ devId: 'other', status }) }));
        await device.update({ doorbell_pic: PICTURE_URL });
        device.stop();

        expect(lines.join('\n')).toContain('switch_1(dp 1)=true');
        ['data-points →', 'initial state (cloud)', 'realtime update for', 'state changed (cloud)', 'handler error', 'Tuya Cloud rejected']
            .forEach(text => expect(lines.some(line => line.includes(text))).toBe(true));
        expect(lines.join('\n')).not.toContain(String(Number(PRIVATE.doorCode) + 1));
        expectPrivate(lines);
    });
});
