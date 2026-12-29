// A table of IR codes learned from an air conditioner's remote, one code per
// state, laid out like Home Assistant's SmartIR code files:
//
//   {
//     "off": "<code>",
//     "cool": {"low": {"24": "<code>", "25": "<code>"}, "high": {...}},
//     "dry": {"24": "<code>"},          // no fan level
//     "fan": {"low": "<code>"}          // no temperature level
//   }
//
// Each mode (auto, cool, heat, dry, fan) maps to fan speeds, then to
// temperatures, then to a code. Either level can be left out where the remote
// ignores it. A number always names a temperature, so a fan speed can't be one.
//
// A code is what the blaster reports while learning (its ir_study_code data
// point, 202 on most models): the pulse train as base64.

const TuyaIr = require('./TuyaIr');

const MODES = ['auto', 'cool', 'heat', 'dry', 'fan'];
const DEFAULT_MIN_TEMP = 16;
const DEFAULT_MAX_TEMP = 30;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const isTemperature = name => name.trim() !== '' && Number.isFinite(Number(name));
const isTemperatureLevel = node => Object.keys(node).every(isTemperature);

class IrCodeTable {
    // Throws an Error that says what's wrong with the table, for the log.
    constructor(table) {
        if (!table || typeof table !== 'object' || Array.isArray(table)) throw new Error('the IR code table must be an object');
        if (table.commands && typeof table.commands === 'object') table = table.commands; // a SmartIR-style file

        this.table = table;
        this.modes = MODES.filter(mode => table[mode] !== undefined);
        if (typeof table.off !== 'string' || !BASE64.test(table.off)) throw new Error('the IR code table needs an "off" code');
        if (!this.modes.length) throw new Error(`the IR code table has no modes; use any of ${MODES.join(', ')}`);

        const fanSpeeds = [];
        const temps = [];
        for (const mode of this.modes) this._walk(table[mode], [mode], fanSpeeds, temps);

        this.fanSpeeds = fanSpeeds;
        this.defaultFan = fanSpeeds[0];
        this.minTemp = temps.length ? Math.min(...temps) : DEFAULT_MIN_TEMP;
        this.maxTemp = temps.length ? Math.max(...temps) : DEFAULT_MAX_TEMP;
    }

    _walk(node, path, fanSpeeds, temps) {
        if (typeof node === 'string') {
            if (!BASE64.test(node)) throw new Error(`the IR code at ${path.join(' > ')} isn't a learned code`);
            return;
        }
        if (!node || typeof node !== 'object' || Array.isArray(node) || !Object.keys(node).length) {
            throw new Error(`${path.join(' > ')} in the IR code table must be a code or an object of codes`);
        }
        if (isTemperatureLevel(node)) {
            for (const [temp, code] of Object.entries(node)) {
                if (typeof code !== 'string') throw new Error(`${path.concat(temp).join(' > ')} in the IR code table must be a code, since a number names a temperature, not a fan speed`);
                this._walk(code, path.concat(temp), fanSpeeds, temps);
                temps.push(Number(temp));
            }
            return;
        }
        if (Object.keys(node).some(isTemperature)) throw new Error(`${path.join(' > ')} in the IR code table mixes temperatures and fan speeds`);
        if (path.length > 1) throw new Error(`${path.join(' > ')} in the IR code table must hold temperatures`);
        // Fan speeds keep the order they're first listed in, slowest first.
        for (const [fan, child] of Object.entries(node)) {
            if (!fanSpeeds.includes(fan)) fanSpeeds.push(fan);
            this._walk(child, path.concat(fan), fanSpeeds, temps);
        }
    }

    normalizeState(state) {
        const mode = this.modes.includes(state.mode) ? state.mode : (this.modes.includes('cool') ? 'cool' : this.modes[0]);
        const fan = this.fanSpeeds.includes(state.fan) ? state.fan : this.defaultFan;
        const temp = Math.max(this.minTemp, Math.min(this.maxTemp, Math.round(Number(state.temp) || 24)));
        return {power: !!state.power, mode, temp, fan};
    }

    // The learned code for a state. A fan speed or temperature the remote
    // wasn't learned at falls back to the first speed and the nearest
    // temperature learned for that mode.
    code(state) {
        const {power, mode, temp, fan} = this.normalizeState(state);
        if (!power) return this.table.off;

        let node = this.table[mode];
        if (typeof node === 'object' && !isTemperatureLevel(node)) {
            node = node[fan] !== undefined ? node[fan] : Object.values(node)[0];
        }
        if (typeof node === 'object') {
            const nearest = Object.keys(node).map(Number).reduce((best, t) => Math.abs(t - temp) < Math.abs(best - temp) ? t : best);
            node = node[Object.keys(node).find(key => Number(key) === nearest)];
        }
        return node;
    }

    // The value to write to the blaster's ir_send data point.
    irSendCommand(state) {
        return TuyaIr.irSendLearnedCommand(this.code(state));
    }
}

IrCodeTable.MODES = MODES;
IrCodeTable.isTemperature = isTemperature;

module.exports = IrCodeTable;
