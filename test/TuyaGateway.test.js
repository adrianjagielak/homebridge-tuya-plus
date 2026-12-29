'use strict';

// The shared connection is a TuyaAccessory, which opens real sockets: stub it
// with an emitter exposing the sub-device surface the gateway uses.
jest.mock('../lib/TuyaAccessory', () => {
    const EventEmitter = require('events');
    return jest.fn().mockImplementation(function(props) {
        const conn = new EventEmitter();
        conn.context = {...props};
        conn.connected = false;
        conn._connect = jest.fn();
        conn.updateSubDevice = jest.fn().mockReturnValue(true);
        conn.querySubDevice = jest.fn().mockReturnValue(true);
        return conn;
    });
});

const TuyaAccessory = require('../lib/TuyaAccessory');
const TuyaGateway = require('../lib/TuyaGateway');
const TuyaDevice = require('../lib/TuyaDevice');

const log = {info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()};
const makeGateway = (extra = {}) => new TuyaGateway({
    id: 'bfd5ad19468c4c6af2igxf', key: '0123456789abcdef', name: 'Gateway', log, ...extra
});
const connect = gateway => {
    gateway.connection.connected = true;
    gateway.connection.emit('connect');
};

beforeEach(() => jest.clearAllMocks());

describe('TuyaGateway — sub-device registry', () => {
    test('normalises cids and rejects duplicates', () => {
        const gateway = makeGateway();
        expect(gateway.addSubDevice({cid: ' 01290E105E ', name: 'A'})).not.toBeNull();
        expect(gateway.addSubDevice({cid: '01290e105e', name: 'B'})).toBeNull();
        expect(gateway.addSubDevice({cid: '', name: 'C'})).toBeNull();
        expect([...gateway.subDevices.keys()]).toEqual(['01290e105e']);
    });
});

describe('TuyaGateway — connection', () => {
    test('opens one gateway connection, flagged as a gateway', () => {
        const gateway = makeGateway();
        gateway.addSubDevice({cid: 'aa', name: 'A'});
        gateway.addSubDevice({cid: 'bb', name: 'B'});
        gateway.start({ip: '10.0.0.39', version: '3.3'});
        gateway.start({ip: '10.0.0.40', version: '3.3'});
        expect(TuyaAccessory).toHaveBeenCalledTimes(1);
        expect(TuyaAccessory.mock.calls[0][0]).toMatchObject({
            id: 'bfd5ad19468c4c6af2igxf', ip: '10.0.0.39', version: '3.3', isGateway: true, connect: false
        });
        expect(gateway.connection._connect).toHaveBeenCalledTimes(1);
    });

    test('version precedence: broadcast over configured, forceVersion over both', () => {
        makeGateway({version: '3.3'}).start({ip: '1.1.1.1', version: '3.4'});
        expect(TuyaAccessory.mock.calls[0][0].version).toBe('3.4');
        makeGateway({version: '3.3', forceVersion: '3.5'}).start({ip: '1.1.1.1', version: '3.4'});
        expect(TuyaAccessory.mock.calls[1][0].version).toBe('3.5');
    });

    test('falls back to the configured ip and does nothing without one', () => {
        makeGateway().start();
        expect(TuyaAccessory).not.toHaveBeenCalled();
        makeGateway({ip: '10.0.0.5'}).start();
        expect(TuyaAccessory.mock.calls[0][0].ip).toBe('10.0.0.5');
    });

    test('queries every sub-device, spaced out, on each (re)connect', () => {
        jest.useFakeTimers();
        try {
            const gateway = makeGateway();
            gateway.addSubDevice({cid: 'aa', name: 'A'});
            gateway.addSubDevice({cid: 'bb', name: 'B'});
            gateway.start({ip: '10.0.0.39'});
            connect(gateway);
            jest.advanceTimersByTime(0);
            expect(gateway.connection.querySubDevice.mock.calls).toEqual([['aa']]);
            jest.advanceTimersByTime(250);
            expect(gateway.connection.querySubDevice.mock.calls).toEqual([['aa'], ['bb']]);

            gateway.connection.emit('connect');
            jest.advanceTimersByTime(250);
            expect(gateway.connection.querySubDevice).toHaveBeenCalledTimes(4);
        } finally {
            jest.useRealTimers();
        }
    });

    test('does not send pending queries while a new connection negotiates its key', () => {
        jest.useFakeTimers();
        try {
            const gateway = makeGateway();
            gateway.addSubDevice({cid: 'aa', name: 'A'});
            gateway.addSubDevice({cid: 'bb', name: 'B'});
            gateway.start({ip: '10.0.0.39', version: '3.5'});
            const {connection} = gateway;
            connection.session_key = Buffer.from('first session key');
            connect(gateway);
            jest.advanceTimersByTime(0);
            expect(connection.querySubDevice.mock.calls).toEqual([['aa']]);

            connection.session_key = null; // reset, and TCP is up again
            jest.advanceTimersByTime(1000);
            expect(connection.querySubDevice.mock.calls).toEqual([['aa']]);

            connection.session_key = Buffer.from('second session key');
            connect(gateway);
            jest.advanceTimersByTime(1000);
            expect(connection.querySubDevice.mock.calls).toEqual([['aa'], ['aa'], ['bb']]);
        } finally {
            jest.useRealTimers();
        }
    });

    test('stop() cancels pending queries', () => {
        jest.useFakeTimers();
        try {
            const gateway = makeGateway();
            gateway.addSubDevice({cid: 'aa', name: 'A'});
            gateway.addSubDevice({cid: 'bb', name: 'B'});
            gateway.start({ip: '10.0.0.39'});
            connect(gateway);
            gateway.stop();
            jest.advanceTimersByTime(1000);
            expect(gateway.connection.querySubDevice).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('TuyaSubDevice — LAN backend behaviour', () => {
    const setup = () => {
        const gateway = makeGateway();
        const sub = gateway.addSubDevice({cid: '01290e105e', name: 'Dining North'});
        gateway.start({ip: '10.0.0.39'});
        return {gateway, sub};
    };

    test('is not connected until the gateway is up and has reported it', () => {
        const {gateway, sub} = setup();
        expect(sub.connected).toBe(false);
        connect(gateway);
        expect(sub.connected).toBe(false);
        gateway.connection.emit('subdevice-change', '01290E105E', {'20': true});
        expect(sub.connected).toBe(true);
        gateway.connection.connected = false;
        expect(sub.connected).toBe(false);
    });

    test('passes on every report, changed or not', () => {
        const {gateway, sub} = setup();
        const reports = [];
        sub.on('report', dps => reports.push(dps));
        gateway.connection.emit('subdevice-change', '01290e105e', {'20': true});
        gateway.connection.emit('subdevice-change', '01290e105e', {'20': true});
        expect(reports).toEqual([{'20': true}, {'20': true}]);
    });

    test('first report emits connect then the full state; later ones only changes', () => {
        const {gateway, sub} = setup();
        const events = [];
        sub.on('connect', () => events.push(['connect']));
        sub.on('change', (changes, state) => events.push(['change', changes, state]));
        gateway.connection.emit('subdevice-change', '01290e105e', {'20': true, '22': 500});
        gateway.connection.emit('subdevice-change', '01290e105e', {'20': true, '22': 600});
        gateway.connection.emit('subdevice-change', '01290e105e', {'20': true});
        expect(events).toEqual([
            ['connect'],
            ['change', {'20': true, '22': 500}, {'20': true, '22': 500}],
            ['change', {'22': 600}, {'20': true, '22': 600}]
        ]);
    });

    test('ignores reports for other cids and malformed payloads', () => {
        const {gateway, sub} = setup();
        const onChange = jest.fn();
        sub.on('change', onChange);
        gateway.connection.emit('subdevice-change', 'ffff', {'20': true});
        gateway.connection.emit('subdevice-change', '01290e105e', null);
        expect(onChange).not.toHaveBeenCalled();
    });

    test('writes go through the gateway; an empty update asks for state', () => {
        const {gateway, sub} = setup();
        connect(gateway);
        expect(sub.update({'20': false})).toBe(true);
        expect(gateway.connection.updateSubDevice).toHaveBeenCalledWith('01290e105e', {'20': false});
        sub.update();
        expect(gateway.connection.querySubDevice).toHaveBeenCalledWith('01290e105e');
    });

    test('writes fail while the gateway is down', () => {
        const {gateway, sub} = setup();
        expect(sub.update({'20': false})).toBe(false);
        expect(gateway.connection.updateSubDevice).not.toHaveBeenCalled();
    });
});

describe('TuyaDevice with a gateway sub-device backend', () => {
    test('registers from the gateway report and writes through it', () => {
        const gateway = makeGateway();
        const sub = gateway.addSubDevice({cid: '01290e105e', name: 'Dining North'});
        const device = new TuyaDevice({id: 'bf460895daf2372dd7vjg0', cid: '01290e105e', name: 'Dining North', type: 'TWLight', log, connect: false});
        const onChange = jest.fn();
        device.on('change', onChange);
        device.attachSubDevice(sub);
        gateway.start({ip: '10.0.0.39'});
        connect(gateway);
        gateway.connection.emit('subdevice-change', '01290e105e', {'20': false, '22': 254});

        expect(device.connected).toBe(true);
        expect(onChange).toHaveBeenCalledWith({'20': false, '22': 254}, {'20': false, '22': 254});
        expect(device.update({'20': true})).toBe(true);
        expect(gateway.connection.updateSubDevice).toHaveBeenCalledWith('01290e105e', {'20': true});
    });

    test('a cid counts as a local path, so the cloud waits for the LAN grace period', () => {
        const device = new TuyaDevice({id: 'x', cid: 'aa', name: 'Sub', type: 'TWLight', log, connect: false});
        expect(device._hasLocalPath()).toBe(true);
        expect(device._mayRegisterFrom('cloud')).toBe(false);
        expect(device._mayRegisterFrom('lan')).toBe(true);
    });

    test('attachSubDevice is a no-op once a LAN backend exists', () => {
        const gateway = makeGateway();
        const first = gateway.addSubDevice({cid: 'aa', name: 'A'});
        const second = gateway.addSubDevice({cid: 'bb', name: 'B'});
        const device = new TuyaDevice({id: 'x', cid: 'aa', name: 'Sub', type: 'TWLight', log, connect: false});
        device.attachSubDevice(first);
        device.attachSubDevice(second);
        expect(device.lan).toBe(first);
    });
});

describe('A gateway that is also configured as a device', () => {
    const ID = 'bfd5ad19468c4c6af2igxf';
    const setup = (gatewayProps, deviceProps) => {
        const gateway = makeGateway(gatewayProps);
        const sub = gateway.addSubDevice({cid: 'aa', name: 'A'});
        const device = new TuyaDevice({id: ID, key: 'fedcba9876543210', name: 'Siren', type: 'Outlet', log, connect: false, ...deviceProps});
        gateway.shareConnection(device);
        return {gateway, sub, device};
    };

    test('both use one connection, each with its own state', () => {
        const {gateway, sub, device} = setup();
        const onChange = jest.fn();
        device.on('change', onChange);
        gateway.start({ip: '10.0.0.39', version: '3.3'});
        expect(TuyaAccessory).toHaveBeenCalledTimes(1);
        expect(device.lan).toBe(gateway.connection);
        expect(gateway.connection._connect).toHaveBeenCalledTimes(1);

        connect(gateway);
        gateway.connection.state = {'1': true};
        gateway.connection.emit('change', {'1': true}, gateway.connection.state);
        gateway.connection.emit('subdevice-change', 'aa', {'20': true});
        expect(onChange.mock.calls).toEqual([[{'1': true}, {'1': true}]]);
        expect(sub.state).toEqual({'20': true});

        gateway.connection.update = jest.fn().mockReturnValue(true);
        expect(device.update({'1': false})).toBe(true);
        expect(gateway.connection.update).toHaveBeenCalledWith({'1': false});
    });

    test("the device entry fills in what the gateway entry doesn't set", () => {
        const {gateway} = setup({ip: '', version: undefined}, {ip: '10.0.0.5', version: '3.4', dpPower: 13});
        gateway.start();
        expect(TuyaAccessory.mock.calls[0][0]).toMatchObject({
            id: ID, key: '0123456789abcdef', name: 'Gateway', ip: '10.0.0.5', version: '3.4', dpPower: 13, isGateway: true
        });
    });
});
