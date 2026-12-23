'use strict';

const crypto = require('crypto');
const TuyaAccessory = require('../lib/TuyaAccessory');

const KEY = '0123456789abcdef';
const CID = '01290e105e';
const makeLog = () => Object.assign(jest.fn(), {
    debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn()
});
const makeGateway = (extra = {}) => new TuyaAccessory({
    id: 'bfd5ad19468c4c6af2igxf', key: KEY, ip: '192.168.1.39',
    name: 'Gateway', version: '3.3', connect: false, log: makeLog(),
    isGateway: true, ...extra
});
const attachSocket = device => {
    device.connected = true;
    device._socket = {write: jest.fn(() => true)};
    return device._socket.write;
};
// 3.3 frame: 16-byte header, optional 15-byte version header, payload, crc, tail.
const decrypt33 = (packet, versionHeader) => {
    const payload = packet.subarray(16 + (versionHeader ? 15 : 0), -8);
    const decipher = crypto.createDecipheriv('aes-128-ecb', KEY, null);
    return JSON.parse(Buffer.concat([decipher.update(payload), decipher.final()]));
};
const report = (data, cmd = 8) => {
    const cipher = crypto.createCipheriv('aes-128-ecb', KEY, null);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
    const header = Buffer.from('332e33000000000000000000000000', 'hex');
    const packet = Buffer.concat([Buffer.alloc(20), header, encrypted, Buffer.alloc(8)]);
    packet.writeUInt32BE(0x55aa, 0);
    packet.writeUInt32BE(cmd, 8);
    packet.writeUInt32BE(packet.length - 16, 12);
    packet.writeUInt32BE(0xaa55, packet.length - 4);
    return {msg: packet};
};
const receive = (device, data, cmd = 8) => {
    const done = jest.fn();
    device._msgHandler_3_3(report(data, cmd), done);
    expect(done).toHaveBeenCalledTimes(1);
};

describe('Gateway sub-device frames (3.3)', () => {
    beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(1797988632000));
    afterEach(() => jest.restoreAllMocks());

    test('a write is command 7 with cid beside dps, and only numeric data points', () => {
        const gateway = makeGateway();
        const write = attachSocket(gateway);
        expect(gateway.updateSubDevice(CID, {'20': true, '22': 500, switch_led: true})).toBe(true);
        const packet = write.mock.calls[0][0];
        expect(packet.readUInt32BE(8)).toBe(7);
        expect(decrypt33(packet, true)).toEqual({t: 1797988632, cid: CID, dps: {'20': true, '22': 500}});
    });

    test('a write without numeric data points sends nothing', () => {
        const gateway = makeGateway();
        const write = attachSocket(gateway);
        expect(gateway.updateSubDevice(CID, {switch_led: true})).toBe(false);
        expect(write).not.toHaveBeenCalled();
    });

    test('a state query is command 10 carrying the cid, without a version header', () => {
        const gateway = makeGateway();
        const write = attachSocket(gateway);
        gateway.querySubDevice(CID);
        const packet = write.mock.calls[0][0];
        expect(packet.readUInt32BE(8)).toBe(10);
        expect(decrypt33(packet, false)).toEqual({t: 1797988632, cid: CID});
    });

    test('nothing is sent while the gateway is disconnected', () => {
        const gateway = makeGateway();
        expect(gateway.updateSubDevice(CID, {'20': true})).toBe(false);
        expect(gateway.querySubDevice(CID)).toBe(false);
    });
});

describe('Gateway sub-device envelopes (3.4+)', () => {
    test.each(['3.4', '3.5'])('%s writes use command 13 with a protocol 5 data block', version => {
        const gateway = makeGateway({version});
        gateway.connected = true;
        const send = jest.spyOn(gateway, '_send').mockReturnValue(true);
        gateway.updateSubDevice(CID, {'20': false});
        expect(send).toHaveBeenCalledWith({
            cmd: 13,
            data: {protocol: 5, t: expect.any(Number), data: {cid: CID, ctype: 0, dps: {'20': false}}}
        });
    });

    test.each(['3.4', '3.5'])('%s queries use command 16 with the cid', version => {
        const gateway = makeGateway({version});
        const send = jest.spyOn(gateway, '_send').mockReturnValue(true);
        gateway.querySubDevice(CID);
        expect(send).toHaveBeenCalledWith({cmd: 16, data: {cid: CID}});
    });
});

describe('Gateway report routing', () => {
    test('reports carrying a cid go to the sub-device, not the gateway state', () => {
        const gateway = makeGateway();
        const onSub = jest.fn();
        const onChange = jest.fn();
        gateway.on('subdevice-change', onSub);
        gateway.on('change', onChange);
        receive(gateway, {cid: CID, dps: {'20': true}}, 10);
        receive(gateway, {cid: CID, dps: {'22': 300}}, 8);
        expect(onSub.mock.calls).toEqual([[CID, {'20': true}], [CID, {'22': 300}]]);
        expect(onChange).not.toHaveBeenCalled();
        expect(gateway.state).toEqual({});
    });

    test("the gateway's own reports still update its state", () => {
        const gateway = makeGateway();
        receive(gateway, {dps: {'107': 'x'}}, 10);
        expect(gateway.state).toEqual({'107': 'x'});
    });

    test('protocol 3.1 reports are routed too', () => {
        const gateway = makeGateway({version: '3.1'});
        const onSub = jest.fn();
        gateway.on('subdevice-change', onSub);
        const packet = Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify({cid: CID, dps: {'20': true}})), Buffer.alloc(8)]);
        packet.writeUInt32BE(0x55aa, 0);
        packet.writeUInt32BE(10, 8);
        packet.writeUInt32BE(packet.length - 16, 12);
        packet.writeUInt32BE(0xaa55, packet.length - 4);
        gateway._msgHandler_3_1({msg: packet}, jest.fn());
        expect(onSub).toHaveBeenCalledWith(CID, {'20': true});
        expect(gateway.state).toEqual({});
    });

    test('a Galaxy Link device keeps its group reports and still routes sub-devices', () => {
        const gateway = makeGateway({lanGroup: {cid: '0058', mbid: 'c020'}});
        const onSub = jest.fn();
        gateway.on('subdevice-change', onSub);
        receive(gateway, {cid: '0058', mbid: 'c020', ctype: 2, dps: {'1': true}});
        receive(gateway, {cid: '0059', mbid: 'c020', ctype: 2, dps: {'1': false}});
        receive(gateway, {cid: CID, dps: {'20': true}});
        expect(gateway.state).toEqual({'1': true});
        expect(onSub.mock.calls).toEqual([[CID, {'20': true}]]);
    });

    test('ordinary devices keep merging reports, cid or not', () => {
        const device = makeGateway({isGateway: undefined});
        const onSub = jest.fn();
        device.on('subdevice-change', onSub);
        receive(device, {cid: CID, dps: {'1': true}});
        expect(device.state).toEqual({'1': true});
        expect(onSub).not.toHaveBeenCalled();
    });
});
