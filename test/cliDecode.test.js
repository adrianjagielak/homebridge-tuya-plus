'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'cli-decode.js');
const MISMATCH = "Input doesn't match the expected signature";

// A heartbeat (command 9) with no payload: the shortest complete message.
const HEARTBEAT = '000055aa' + '00000001' + '00000009' + '00000008' + '00000000' + '0000aa55';

const decode = (args, input = '') =>
    spawnSync(process.execPath, [CLI, '--key', '0123456789abcdef', ...args], { input, encoding: 'utf8' });

describe('tuya-lan decode with input that is not a Tuya message', () => {
    test.each([
        ['a blank line', ''],
        ['too short', 'AAAA'],
        ['cut off after the prefix', '000055aa'],
        ['the wrong prefix', HEARTBEAT.replace('000055aa', '00006699')],
        ['the wrong suffix', HEARTBEAT.replace('0000aa55', '00009966')],
    ])('the prompt survives %s', (_, line) => {
        const { status, stdout } = decode([], `${line}\n${HEARTBEAT}\nexit\n`);
        expect(status).toBe(0);
        expect(stdout.split(MISMATCH)).toHaveLength(2);
        expect(stdout.match(/Decoded 9>/g)).toHaveLength(1);
    });

    test('a bad row in a file does not stop the rows after it', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuya-decode-'));
        try {
            const file = path.join(dir, 'packets.yaml');
            fs.writeFileSync(file, `peer0_0: AAAA\npeer0_1: "${HEARTBEAT}"\n`);
            const { status, stdout } = decode([file]);
            expect(status).toBe(0);
            expect(stdout).toContain(MISMATCH);
            expect(stdout).toContain('Decoded 9>');
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
