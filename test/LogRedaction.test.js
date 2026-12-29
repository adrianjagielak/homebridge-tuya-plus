'use strict';

const {
    redactDp, redactDps, redactData, redactText,
    describeDp, describeDps, describePayload, describeFrame, describeError, describeStack
} = require('../lib/LogRedaction');

const base64 = text => Buffer.from(text).toString('base64');

describe('data points', () => {
    test.each([
        true, false, null, 0, 1000, -5, 21.5, '',
        'white', 'colour', 'full_opened', 'AUTO', 'Low', 'warmWhite', 'level_1', 'level3', '1F', '12h', 'F', 'scene_12',
        'dehumidification', '30', '-5', '21.5', '1000',
        '000003e803e8', 'ff0000000003e8', '016803E803E8'
    ])('%j is shown', value => {
        expect(redactDp(value)).toBe(value);
    });

    test.each([
        ['a signed picture URL', 'https://pics.example.com/visitor.jpg?sig=abc'],
        ['the same URL in base64', base64('https://pics.example.com/visitor.jpg?sig=abc')],
        ['a door code', '4711'],
        ['a longer door code', '000012340000'],
        ['a door code in groups', '12-34-56'],
        ['a MAC address', '1c90ffa1b2c3'],
        ['a raw lock key', 'AAEHWAlk2Q=='],
        ['a serial number', 'SN20260012AB'],
        ['a Wi-Fi name', 'SmithFamilyWifi'],
        ['a Wi-Fi name with a number', 'Home-5G'],
        ['a person\'s name', 'Alice'],
        ['a home\'s name', 'Maple House'],
        ['a very long word', 'a'.repeat(32)],
        ['a sentence', 'Meet me at 5, the key is under the mat']
    ])('%s is replaced by its length', (_, value) => {
        expect(redactDp(value)).toBe(`[hidden, ${value.length} characters]`);
    });

    test('in JSON, only a colour keeps its values', () => {
        expect(redactDp('{"h":120,"s":1000,"v":500}')).toBe('{"h":120,"s":1000,"v":500}');
        expect(redactDp({h: 120, s: 1000, v: 500})).toEqual({h: 120, s: 1000, v: 500});
        expect(redactDp(JSON.stringify({lat: 52.1, on: true, files: [['/a.jpg', 'k']], who: {name: 'Jo'}})))
            .toBe('{"lat":"[hidden]","on":true,"files":[["[hidden]","[hidden]"]],"who":{"name":"[hidden]"}}');
        expect(redactDp({h: 120, s: 471199, v: 500})).toEqual({h: '[hidden]', s: '[hidden]', v: '[hidden]'});
        expect(redactDp({s: 47})).toEqual({s: '[hidden]'});
    });

    test('a map does not give itself away by its keys', () => {
        expect(redactDp({'https://pics.example.com/a.jpg?sig=b': 1, 'joe@example.com': true, eu1700000000000abcd: true}))
            .toEqual({'[hidden]': true});
        expect(redactDp('{"471199":true,"Alice":2,"mode":"x"}')).toBe('{"[hidden]":"[hidden]","mode":"[hidden]"}');
        expect(redactDps({ch2o_value: 5, pm25_value: 7, a_rather_long_level_of_words_2: 1}))
            .toEqual({ch2o_value: 5, pm25_value: 7, a_rather_long_level_of_words_2: 1});
    });

    test.each(['unlock_password', 'temporaryPassword', 'pin_code', 'gps_lat', 'password1', 'username', 'home_id', 'member_name', 'wifi_name'])('%s hides a number too', code => {
        expect(describeDp(1234, code)).toBe('"[hidden]"');
        expect(describeDps({[code]: 1234, switch_1: true})).toBe(`{"${code}":"[hidden]","switch_1":true}`);
    });

    test('codes that only look similar stay readable', () => {
        const dps = {position: 50, spin_level: 3, keep_warm: 1, plate_temp: 40, countdown_1: 60, cur_power: 1234};
        expect(redactDps(dps)).toEqual(dps);
    });

    // Over the cloud, a device's state holds every value under both.
    test('a private value is hidden under its id as well as its code', () => {
        const state = {'5': 1234, unlock_password: 1234, '10': 52.2297, gps_lat: 52.2297, '6': 99, battery_percentage: 99};
        const redacted = {'5': '[hidden]', unlock_password: '[hidden]', '10': '[hidden]', gps_lat: '[hidden]', '6': 99, battery_percentage: 99};
        const codeByDpId = {'5': 'unlock_password', '10': 'gps_lat', '6': 'battery_percentage'};
        expect(redactDps(state)).toEqual(redacted);
        expect(redactDps(state, {cloud: {codeByDpId}})).toEqual(redacted);
        expect(redactDps({'5': 1234, '6': 99}, {cloud: {codeByDpId}, lan: {connected: true, state: {'5': 1234, '6': 99}}})).toEqual({'5': '[hidden]', '6': 99});
        expect(describeDp(1234, '5', {cloud: {codeByDpId}})).toBe('"[hidden]"');
        // An unrelated data point that happens to have the same value.
        expect(redactDps({'5': 99, unlock_password: 99, '6': 99, battery_percentage: 99}, {cloud: {codeByDpId}}))
            .toEqual({'5': '[hidden]', unlock_password: '[hidden]', '6': 99, battery_percentage: 99});
    });

    test('a value known by its id alone is shown, unless it came from the cloud or a doorbell', () => {
        const dps = {'1': true, '2': 'white', '5': 471199};
        const redacted = {'1': true, '2': '[hidden, 5 characters]', '5': '[hidden]'};
        expect(redactDps(dps, {context: {type: 'Outlet'}})).toEqual(dps);
        expect(redactDps(dps, {context: {type: 'Outlet'}, cloud: {codeByDpId: {}}, lan: {connected: true, state: dps}})).toEqual(dps);
        expect(redactDps(dps, {context: {type: 'Outlet'}, cloud: {codeByDpId: {}}, lan: null})).toEqual(redacted);
        // The LAN is up, but it isn't what reported them.
        expect(redactDps(dps, {context: {type: 'Outlet'}, cloud: {codeByDpId: {}}, lan: {connected: true, state: {'1': true, '5': 3}}})).toEqual(redacted);
        expect(redactDps(dps, {context: {type: 'Doorbell'}})).toEqual(redacted);
    });

    test('nothing a device sends makes logging throw', () => {
        const deep = JSON.parse('['.repeat(50000) + ']'.repeat(50000));
        expect(redactDps({'1': deep})).toBe('[hidden]');
        expect(describeDps({'1': deep})).toBe('[hidden]');
        expect(redactText({toString: 'x'})).toBe('[hidden]');
        expect(describeDps(undefined)).toBeUndefined();
    });
});

describe('cloud and device messages', () => {
    test('a device record keeps what identifies the device and nothing about its owner', () => {
        expect(redactData({
            success: true, t: 1700000000000, tid: 'trace1',
            result: {
                id: 'bf1234567890abcdef12', name: 'Desk Lamp', product_name: 'Bulb', category: 'dj', online: true, sub: false,
                local_key: '0123456789abcdef', uid: 'eu1700000000000abcd', owner_id: '12345678', uuid: 'a1b2c3d4e5f6a7b8',
                ip: '203.0.113.7', lat: '52.2297', lon: 21.0122, asset_id: '', a_field_added_next_year: 'x',
                status: [{code: 'switch_led', value: true}, {code: 'doorbell_pic', value: 'aHR0cHM6Ly9waWNz'}]
            }
        })).toEqual({
            success: true, t: 1700000000000, tid: 'trace1',
            result: {
                id: 'bf1234567890abcdef12', name: 'Desk Lamp', product_name: 'Bulb', category: 'dj', online: true, sub: false,
                local_key: '[hidden]', uid: '[hidden]', owner_id: '[hidden]', uuid: '[hidden]',
                ip: '[hidden address]', lat: '[hidden]', lon: '[hidden]', asset_id: '', a_field_added_next_year: '[hidden]',
                status: [{code: 'switch_led', value: true}, {code: 'doorbell_pic', value: '[hidden, 16 characters]'}]
            }
        });
    });

    test('credentials are hidden whole, not shortened', () => {
        expect(redactData({
            client_id: 'aid1234567890', access_token: 'tok_abcdef123456', sign: 'SIGNATUREVALUE', t: '1700', nonce: 'n-1',
            result: {
                access_token: 'inner', refresh_token: 'refresh', username: 'joe@example.com', password: 'pw',
                source_topic: {device: 'cloud/token/in/abc'}
            }
        })).toEqual({
            client_id: '[hidden]', access_token: '[hidden]', sign: '[hidden]', t: '1700', nonce: 'n-1',
            result: {
                access_token: '[hidden]', refresh_token: '[hidden]', username: '[hidden]', password: '[hidden]',
                source_topic: '[hidden]'
            }
        });
    });

    test('fields nested where nobody expects them are hidden', () => {
        expect(redactData({result: {owner: {name: 'Jo', id: 5}, coords: [52.1, 21.0], name: {first: 'Jo'}}}))
            .toEqual({result: {owner: '[hidden]', coords: '[hidden]', name: '[hidden]'}});
        expect(redactData({result: 'secret'})).toEqual({result: '[hidden]'});
        expect(redactData(['secret', 5, true])).toEqual(['[hidden]', '[hidden]', true]);
    });

    test('JSON kept as a string is read, in both the shapes Tuya uses', () => {
        expect(redactData({properties: '{"wfh_open":true,"door_pin":1234}'}))
            .toEqual({properties: '{"wfh_open":true,"door_pin":"[hidden]"}'});
        expect(redactData({result: '{"local_key":"abc","online":true}'}))
            .toEqual({result: '{"local_key":"[hidden]","online":true}'});
        expect(redactData({properties: [{code: 'switch_1', dp_id: 1, value: true, custom_name: 'Jo\'s bed'}]}))
            .toEqual({properties: [{code: 'switch_1', dp_id: 1, value: true, custom_name: '[hidden]'}]});
    });

    test('realtime items without a code follow the data point rules', () => {
        expect(redactData([{'101': 'https://pics.example.com/a?sig=b', t: 5}, {'1': true}, {'5': 471199}]))
            .toEqual([{'101': '[hidden, 32 characters]', t: 5}, {'1': true}, {'5': '[hidden]'}]);
        expect(redactData([{'5': 471199, code: 'unlock_password', value: 471199}]))
            .toEqual([{'5': '[hidden]', code: 'unlock_password', value: '[hidden]'}]);
        expect(redactData([{dpId: 5, value: 471199}])).toEqual([{dpId: 5, value: '[hidden]'}]);
    });
});

describe('text from outside the plugin', () => {
    test.each([
        ['your ip(203.0.113.7) don\'t have access to this API', 'your ip([hidden address]) don\'t have access to this API'],
        ['connect ETIMEDOUT 203.0.113.7:8883.', 'connect ETIMEDOUT [hidden address]:8883.'],
        ['connect ECONNREFUSED 2606:4700::6810:1:443 - Local (2001:db8:1:2:3:4:5:6:51234)', 'connect ECONNREFUSED [hidden address] - Local ([hidden address])'],
        ['mapped ::ffff:203.0.113.7', 'mapped ::ffff:[hidden address]'],
        ['your ip:2001:db8::1 is blocked', 'your ip:[hidden address] is blocked'],
        ['invalid username: ashley77, password=Sky!23, retry=3', 'invalid username: [hidden] password=[hidden] retry=3'],
        ['invalid parameter: local_key=QZ!7v0*bm$19#t^k', 'invalid parameter: local_key=[hidden]'],
        ['invalid parameter: local_key=&Z!7v,*bm$;9#t^k (code 1100)', 'invalid parameter: local_key=[hidden] (code 1100)'],
        ['uid: \'a b\' is unknown', 'uid: [hidden] is unknown'],
        ['invalid parameter: {"owner_id":12345678,"local_key":"k:/P%3Z"} for 203.0.113.7', 'invalid parameter: {"owner_id":"[hidden]","local_key":"[hidden]"} for [hidden address]'],
        ['invalid command: [{"code":"unlock_password","value":471199}]', 'invalid command: [{"code":"unlock_password","value":"[hidden]"}]'],
        ['command not support: {"code":"pin","val', 'command not support: [hidden, 18 characters]'],
        ['Invalid topic cloud/token/in/a1b2c3d4e5f6a7b8c9d0/#', 'Invalid topic cloud/token/in/[hidden]/#'],
        ['no user joe.smith+tuya@mail.example.com here', 'no user [hidden] here'],
        ['no user 48123456789', 'no user [hidden]'],
        ['uid: eu1700000000000abcd', 'uid: [hidden]'],
        ['key AbcDefGhiJklMnoPqr', 'key [hidden]'],
        ['The argument \'url\' https://pics.example.com:abc/a.jpg?sig=b. Received', 'The argument \'url\' [hidden] Received'],
        ['GET https://jo:pw@example.com/a?b=c failed', 'GET https://example.com/[hidden] failed'],
        ['can\'t read /Users/jo.smith/.homebridge/ac-codes-2024.json', 'can\'t read /Users/[hidden]/.homebridge/ac-codes-2024.json'],
        ['C:\\Users\\Jo Smith\\homebridge', 'C:\\Users\\[hidden]\\homebridge']
    ])('%s', (text, expected) => {
        expect(redactText(text)).toBe(expected);
    });

    test.each([
        'GET /v1.0/iot-03/devices/bf1234567890abcdef12/status failed: permission deny (code 28841105)',
        'GET /v2.0/cloud/thing/bf1234567890abcdef12/shadow/properties failed: No space permission (code 40000309)',
        'getaddrinfo ENOTFOUND openapi-weaz.tuyaeu.com',
        'connect EHOSTUNREACH 192.168.1.20:6668 - Local (192.168.1.5:51234)',
        'connect ECONNREFUSED 127.0.0.1:443, ::1:443, fe80::1',
        'Hostname/IP does not match certificate\'s altnames',
        'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
        'started at 12:34:56',
        'Connection refused: Not authorized',
        'write EPROTO 0A000410:SSL routines:ssl3_read_bytes:sslv3 alert handshake failure:../ssl/record/rec_layer_s3.c:1605:SSL alert number 40',
        'https://openapi.tuyaeu.com',
        'http://192.168.1.20:80'
    ])('stays as it is: %s', text => {
        expect(redactText(text)).toBe(text);
    });

    test('values known to be private are hidden wherever they are', () => {
        expect(redactText('user ashley not found', ['ashley', '', undefined, 'no'])).toBe('user [hidden] not found');
        expect(redactText('ashley or ashley567! is wrong', ['ashley', 'ashley567!'])).toBe('[hidden] or [hidden] is wrong');
        expect(describeError(new Error('Invalid topic cloud/token/in/joes_house/#'), ['cloud/token/in/joes_house/#'])).toBe('Invalid topic [hidden]');
    });

    test('a very long text is hidden whole, as searching it would take long', () => {
        expect(redactText('a'.repeat(100000))).toBe('[hidden, 100000 characters]');
    });
});

describe('what a device or server sent instead of the expected JSON', () => {
    test('short sentences and page titles are shown', () => {
        expect(describePayload(Buffer.from('json obj data unvalid'))).toBe('json obj data unvalid');
        expect(describePayload('<html><head><title>503 Service Temporarily Unavailable</title></head>Your IP: 203.0.113.7</html>'))
            .toBe('503 Service Temporarily Unavailable');
        expect(describePayload('<title>Error: password: 1234</title>')).toBe('Error: password: [hidden]');
    });

    test('anything else is replaced by its length', () => {
        expect(describePayload('{"access_token":"abc", cut off')).toBe('[hidden, 30 bytes]');
        expect(describePayload(Buffer.from([1, 2, 255]))).toBe('[hidden, 3 bytes]');
        expect(describePayload('0123456789abcdef')).toBe('[hidden, 16 bytes]');
        expect(describePayload('471199')).toBe('"[hidden]"');
    });

    test('JSON follows the message rules', () => {
        expect(describePayload(Buffer.from('{"devId":"dev","key":"k","dps":{"1":true,"5":471199}}'))).toBe('{"devId":"dev","key":"[hidden]","dps":{"1":true,"5":"[hidden]"}}');
        expect(describePayload({dps: {'154': 'https://a.b/c?d'}})).toBe('{"dps":{"154":"[hidden, 15 characters]"}}');
    });

    test('a raw frame keeps only its header', () => {
        const old = Buffer.concat([Buffer.from('000055aa000000010000000a00000010', 'hex'), Buffer.from('plain text')]);
        expect(describeFrame(old)).toBe('000055aa000000010000000a00000010 [hidden, 10 bytes]');
        const gcm = Buffer.concat([Buffer.from('00006699000000000001000000100000002c', 'hex'), Buffer.alloc(20)]);
        expect(describeFrame(gcm)).toBe('00006699000000000001000000100000002c [hidden, 20 bytes]');
        expect(describeFrame(Buffer.from('ab', 'hex'))).toBe('ab [hidden, 0 bytes]');
    });
});

describe('errors', () => {
    test('a JSON error does not quote the text it stumbled on', () => {
        let error;
        try { JSON.parse('secretvalue'); } catch (ex) { error = ex; }
        expect(error.message).toContain('secret');
        expect(describeError(error)).toBe('invalid JSON');
        expect(describeStack(error)).not.toContain('secret');
        try { JSON.parse('{"password":"secret" "a":1}'); } catch (ex) { error = ex; }
        expect(describeError(error)).toMatch(/^invalid JSON at position 21/);
    });

    test('falls back to the code, as connection errors can have an empty message', () => {
        expect(describeError(Object.assign(new Error(''), {code: 'ECONNREFUSED'}))).toBe('ECONNREFUSED');
        expect(describeError('plain text')).toBe('plain text');
        expect(describeError(undefined)).toBe('undefined');
    });

    test('a stack keeps the calls but not who the machine belongs to', () => {
        const error = new Error('it broke for joe@example.com');
        error.stack = 'Error: it broke for joe@example.com\n    at run (/home/joe/node_modules/homebridge-tuya-plus/lib/IrrigationSystemAccessory.js:12:34)';
        expect(describeStack(error))
            .toBe('it broke for [hidden]\n    at run (/home/[hidden]/node_modules/homebridge-tuya-plus/lib/IrrigationSystemAccessory.js:12:34)');
    });
});
