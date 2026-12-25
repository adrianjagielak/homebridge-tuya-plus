// Building blocks for sending infrared through a Tuya Wi-Fi IR blaster
// (category wnykq, such as the S06 and S09 hubs).
//
// The blaster's ir_send DP (201 on these models) takes a learned-style code:
// {"control":"send_ir","head":"","key1":"1<base64>","type":0,"delay":300},
// where the base64 payload is the pulse train as little-endian uint16
// microsecond durations, mark first. Sending a code this way needs no learning
// and no cloud: an IR protocol encoder turns a remote's state into bytes, and
// pulseDistance() turns the bytes into pulses.

const MAX_PULSE = 0xFFFF;

// Pulse-distance encoding, which most air conditioner remotes use: a header,
// then every bit as a fixed mark followed by a long space (1) or a short one
// (0), least significant bit first, then a closing mark and the gap before the
// next frame.
function pulseDistance(bytes, timing) {
    const pulses = [timing.headerMark, timing.headerSpace];
    for (const byte of bytes) {
        for (let bit = 0; bit < 8; bit++) {
            pulses.push(timing.bitMark, (byte >> bit) & 1 ? timing.oneSpace : timing.zeroSpace);
        }
    }
    pulses.push(timing.bitMark, timing.gap);
    return pulses;
}

function pulsesToBase64(pulses) {
    const buffer = Buffer.alloc(pulses.length * 2);
    pulses.forEach((pulse, i) => buffer.writeUInt16LE(Math.max(0, Math.min(Math.round(pulse), MAX_PULSE)), i * 2));
    return buffer.toString('base64');
}

// The value to write to the blaster's ir_send DP.
function irSendCommand(pulses, {delay = 300} = {}) {
    return JSON.stringify({control: 'send_ir', head: '', key1: '1' + pulsesToBase64(pulses), type: 0, delay});
}

module.exports = {pulseDistance, pulsesToBase64, irSendCommand};
