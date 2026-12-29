// Plans a session that learns an air conditioner's remote through a Tuya IR
// blaster, and builds the code table IrCodeTable reads from what's learned.
// IrLearnSession talks to the blaster, and bin/cli-ir-learn.js to the user.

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
    const numbers = fans.filter(IrCodeTable.isTemperature);
    if (numbers.length) throw new Error(`the fan speed ${numbers.join(', ')} would be read as a temperature; use a name that isn't a number, such as low or speed1`);

    const steps = [{path: ['off']}];
    for (const mode of modes) {
        const modeFans = fans.length && !modesWithoutFan.includes(mode) ? fans : [null];
        const modeTemps = temperatures.length && !modesWithoutTemperature.includes(mode) ? temperatures : [null];
        for (const fan of modeFans) {
            for (const temp of modeTemps) {
                steps.push({path: [mode, fan, temp === null ? null : String(temp)].filter(level => level !== null)});
            }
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
    const conflict = () => new Error(`${path[0]} was learned with other fan speeds or temperatures`);
    let node = table;
    for (const level of path.slice(0, -1)) {
        if (node[level] === undefined) node[level] = {};
        if (typeof node[level] !== 'object') throw conflict();
        node = node[level];
    }
    const last = path[path.length - 1];
    if (typeof node[last] === 'object') throw conflict();
    node[last] = code;
    return table;
}

// Throws when the plan's codes don't fit the layout of the file they would be
// added to. Found out later, that would cost the user the whole session.
function checkPlanFits(table, steps) {
    if (!table || typeof table !== 'object' || Array.isArray(table)) throw new Error('it must hold an object');
    if (table.commands) throw new Error('it has its codes under "commands"');
    const complete = JSON.parse(JSON.stringify(table));
    steps.filter(step => !hasCode(table, step.path)).forEach(step => setCode(complete, step.path, 'code'));
    new IrCodeTable(complete);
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

module.exports = {parseList, parseTemperatures, learnPlan, describeStep, hasCode, setCode, checkPlanFits, learnedCode};
