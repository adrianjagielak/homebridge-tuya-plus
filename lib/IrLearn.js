// Plans a session that learns an air conditioner's remote through a Tuya IR
// blaster, and builds the code table IrCodeTable reads from what's learned.
// The I/O lives in bin/cli-ir-learn.js.

const IrCodeTable = require('./IrCodeTable');

function parseList(value) {
    return String(value || '').split(',').map(item => item.trim()).filter(Boolean);
}

// "18-30", "18,20,22" or a mix of both.
function parseTemperatures(value) {
    const temps = [];
    for (const part of parseList(value)) {
        const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
        if (range) {
            const [from, to] = [Number(range[1]), Number(range[2])].sort((a, b) => a - b);
            for (let temp = from; temp <= to; temp++) temps.push(temp);
        } else if (/^\d+$/.test(part)) {
            temps.push(Number(part));
        } else {
            throw new Error(`"${part}" isn't a temperature or a range such as 18-30`);
        }
    }
    return [...new Set(temps)];
}

// One step per code: off first, then every mode, fan speed and temperature in
// the order a person can step through them on the remote. Modes in
// modesWithoutTemperature skip the temperature level, and modes in
// modesWithoutFan skip the fan level.
function learnPlan({modes, fans = [], temperatures = [], modesWithoutTemperature = [], modesWithoutFan = []}) {
    const unknown = modes.filter(mode => !IrCodeTable.MODES.includes(mode));
    if (unknown.length) throw new Error(`unknown mode ${unknown.join(', ')}; use any of ${IrCodeTable.MODES.join(', ')}`);
    if (!modes.length) throw new Error('name at least one mode to learn');

    const steps = [{path: ['off']}];
    for (const mode of modes) {
        const modeFans = fans.length && !modesWithoutFan.includes(mode) ? fans : [null];
        const modeTemps = temperatures.length && !modesWithoutTemperature.includes(mode) ? temperatures : [null];
        for (const fan of modeFans) {
            modeTemps.forEach((temp, index) => {
                steps.push({
                    path: [mode, fan, temp === null ? null : String(temp)].filter(level => level !== null),
                    firstOfRun: index === 0 && temp !== null
                });
            });
        }
    }
    return steps;
}

function describeStep({path}) {
    if (path[0] === 'off') return 'off';
    const [mode, ...rest] = path;
    const parts = [mode === 'fan' ? 'fan only' : mode];
    for (const level of rest) parts.push(/^\d+$/.test(level) ? `${level} °C` : `fan ${level}`);
    return parts.join(', ');
}

function hasCode(table, path) {
    let node = table;
    for (const level of path) {
        if (!node || typeof node !== 'object' || !(level in node)) return false;
        node = node[level];
    }
    return typeof node === 'string';
}

function setCode(table, path, code) {
    let node = table;
    path.slice(0, -1).forEach(level => {
        if (!node[level] || typeof node[level] !== 'object') node[level] = {};
        node = node[level];
    });
    node[path[path.length - 1]] = code;
    return table;
}

// The blaster reports a learned code as a base64 string; some firmware wraps
// it in JSON or prefixes the "1" that ir_send expects.
function learnedCode(value) {
    if (value === undefined || value === null) return null;
    let code = String(value).trim();
    if (code.startsWith('{')) {
        try {
            const parsed = JSON.parse(code);
            code = String(parsed.key1 || parsed.code || parsed.data || '');
        } catch (_) {
            return null;
        }
    }
    if (code.length > 1 && code.length % 4 === 1 && code[0] === '1') code = code.slice(1);
    return /^[A-Za-z0-9+/]{8,}={0,2}$/.test(code) ? code : null;
}

module.exports = {parseList, parseTemperatures, learnPlan, describeStep, hasCode, setCode, learnedCode};
