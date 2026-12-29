const {describeDps} = require('./LogRedaction');

// How long a device may take to report a value before its settings are suspected.
const MISSING_VALUE_GRACE_MS = 60000;

// How Tuya numbers the data points of lights by now, and what their values look like.
// Colors can also be JSON, which is recognized by itself.
const NEWER_LIGHT_DPS = {dpPower: '20', dpMode: '21', dpBrightness: '22', dpColorTemperature: '23', dpColor: '24'};
const NEWER_LIGHT_SCALES = {minBrightness: 10, scaleBrightness: 1000, scaleWhiteColor: 1000, colorFunction: 'HSB'};

class BaseAccessory {
    // Default HomeKit category. Subclasses should override with a real HAP
    // category constant; falling back to OTHER keeps a forgotten override from
    // throwing and from churning the accessory on every restart (see issue #45).
    static getCategory(Categories) {
        return Categories.OTHER;
    }

    // The gangs of a multi-gang device that uses data points 1 to `count`.
    static getNumberedGangs(name, count) {
        return Array.from({length: parseInt(count) || 1}, (_, i) => ({dp: String(i + 1), name: name + ' ' + (i + 1)}));
    }

    constructor(...props) {
        let isNew;
        [this.platform, this.accessory, this.device, isNew = true] = [...props];
        ({log: this.log, api: {hap: this.hap}} = this.platform);

        if (isNew) this._registerPlatformAccessory();

        this._listenForIdentify();

        this.device.once('connect', () => {
            this.log('Connected to', this.device.context.name);
        });

        this.device.once('change', () => {
            this.log.debug(`Ready to handle ${this.device.context.name} (${this.device.context.type}:${this.device.context.version}) with signature ${describeDps(this.device.state, this.device)}`);

            try {
                this._registerCharacteristics(this.device.state);
            } catch (ex) {
                this.platform.reportSetupFailure(this.device, ex);
            }
        });

        this.device._connect();
    }

    _registerPlatformAccessory() {
        this.platform.registerPlatformAccessories(this.accessory);
    }

    _listenForIdentify() {
        this.accessory.on('identify', function(paired, callback) {
            // ToDo: Add identification routine
            this.log("%s - identify", this.device.context.name);
            callback();
        }.bind(this));
    }

    _checkServiceName(service, name) {
        const {Characteristic} = this.hap;

        if (service.displayName !== name) {
            const nameCharacteristic = service.getCharacteristic(Characteristic.Name) || service.addCharacteristic(Characteristic.Name);
            nameCharacteristic.setValue(name);
            service.displayName = name;
        }
    }

    _removeCharacteristic(service, characteristicType) {
        if (!service || !characteristicType || !characteristicType.UUID) return;

        service.characteristics.some(characteristic => {
            if (!characteristic || characteristic.UUID !== characteristicType.UUID) return false;
            service.removeCharacteristic(characteristic);
            return true;
        });
    }

    // Some lights carry a second, independently switched light on the same
    // device: ceiling lights and downlights (Tuya category `xdd`) commonly have
    // a night light / ambient ring on its own DP (`switch_night_light`, usually
    // 54) next to the main light. Tuya reports it all as one device id, so it
    // is exposed as an extra Lightbulb on the same accessory (see issue #11).
    _reconcileNightLightService() {
        const {Service} = this.hap;
        const wanted = !!this._getCustomDP(this.device.context.dpNightLight);
        const name = this.device.context.name + ' Night Light';
        const service = this.accessory.getServiceById(Service.Lightbulb, 'nightLight');
        if (wanted) {
            if (service) this._checkServiceName(service, name);
            else this.accessory.addService(Service.Lightbulb, name, 'nightLight');
        } else if (service) {
            this.accessory.removeService(service);
        }
    }

    _registerNightLightCharacteristics(dps) {
        this._reconcileNightLightService();

        const {Service, Characteristic} = this.hap;
        const service = this.accessory.getServiceById(Service.Lightbulb, 'nightLight');
        if (!service) return;

        this.dpNightLight = this._getCustomDP(this.device.context.dpNightLight);
        const characteristicNightLight = service.getCharacteristic(Characteristic.On)
            .updateValue(!!dps[this.dpNightLight])
            .onGet(() => !!this.getStateAsync(this.dpNightLight))
            .onSet(value => this.setStateAsync(this.dpNightLight, !!value));

        this.device.on('change', changes => {
            if (changes.hasOwnProperty(this.dpNightLight) && characteristicNightLight.value !== !!changes[this.dpNightLight])
                characteristicNightLight.updateValue(!!changes[this.dpNightLight]);
        });
    }

    _getCustomDP(numeral) {
        return (isFinite(numeral) && parseInt(numeral) > 0) ? String(numeral) : false;
    }

    _coerceBoolean(b, defaultValue) {
        const df = defaultValue || false;
        return typeof b === 'boolean' ? b : (typeof b === 'string' ? b.toLowerCase().trim() === 'true' : (typeof b === 'number' ? b !== 0 : df));
    }

    // Numbers reach us as numbers from the Homebridge UI but as strings from a
    // hand-edited config.json, and as anything at all from a device that reports
    // an unexpected data point. Anything non-numeric falls back to the default.
    _coerceNumber(n, defaultValue) {
        const parsed = parseInt(n);
        return isNaN(parsed) ? defaultValue : parsed;
    }

    // Unlike parseInt, this doesn't take a color such as "0000ff00f0ffff" for a number.
    _isNumeric(value) {
        return typeof value === 'number' ? isFinite(value) : typeof value === 'string' && value.trim() !== '' && isFinite(value);
    }

    // Some devices model swing as an enum (e.g. "0"/"1", or sweep angles like
    // "OFF"/"30"/"120") rather than a boolean; with an off value configured, any
    // other value means swinging.
    _isSwinging(dp, offValue) {
        if (offValue == null || offValue === '') return !!dp;
        return dp != null && String(dp) !== String(offValue);
    }

    _getSwingDPValue(enabled, onValue, offValue) {
        const value = enabled ? onValue : offValue;
        return (value == null || value === '') ? enabled : value;
    }

    // A HapStatusError to throw from a get/set handler when the value can't be
    // served (device unreachable, or an unusable reading). HomeKit shows the
    // accessory as "No Response". Preferred over a plain `throw new Error(...)`,
    // which newer Homebridge logs a characteristic warning for before falling
    // back to this same status code (SERVICE_COMMUNICATION_FAILURE, -70402).
    _commError() {
        const {HapStatusError, HAPStatus} = this.hap;
        return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }

    // While the cloud's realtime stream is down, the state is unknown but commands
    // may still get through (see TuyaDevice.acceptsCommands).
    _canWrite() {
        return !!(this.device.connected || this.device.acceptsCommands);
    }

    // Only a value that is known to be current may be shown in HomeKit. `dp` can be
    // a list, and then all of them have to be.
    _canRead(dp) {
        if (!this.device.canRead) return this.device.connected;
        return [].concat(dp).every(p => this.device.canRead(p));
    }

    // Shows a value of the device that isn't converted, or whose conversion can come to
    // nothing. `value` is what the state says now, `read` gets it again on every request.
    _showValue(characteristic, value, read) {
        // Nothing is known about a device that is set up while it is out of reach. HomeKit
        // must not be told that it is off, so its last value stays until it reports one.
        const isUnknown = value === undefined && !this.device.connected;
        return characteristic
            .updateValue(isUnknown ? this._commError() : this._replaceMissing(characteristic, value))
            .onGet(() => {
                const current = read();
                if (current === undefined) this._warnAboutMissing(characteristic);
                return this._replaceMissing(characteristic, current);
            });
    }

    // HAP logs a warning with a stack trace for an undefined value, every time. This is
    // what it goes on to show, which keeps a device that doesn't tell its state usable.
    _replaceMissing(characteristic, value) {
        if (value !== undefined) return value;
        return typeof characteristic.value === 'boolean' ? false : characteristic.value;
    }

    // Usually the settings name a data point that the device doesn't have. But it may also
    // take a moment to report all of them, or not answer when it is asked for its state.
    _warnAboutMissing({displayName}) {
        const reported = Object.keys(this.device.state).filter(dp => /^\d+$/.test(dp));
        if (!reported.length) return;
        if (!this._missingSince) this._missingSince = {};
        if (!(displayName in this._missingSince)) this._missingSince[displayName] = performance.now();
        if (performance.now() - this._missingSince[displayName] < MISSING_VALUE_GRACE_MS) return;

        this._missingSince[displayName] = Infinity; // once is enough
        this.log.warn(`${this.device.context.name}: the device reports no usable value for "${displayName}", so HomeKit can't show it. Check the type and the data points in the settings of this device. It reports these data points: ${reported.join(', ')}.`);
    }

    getState(dp, callback) {
        if (!this._canRead(dp)) return callback(this._commError());
        const _callback = () => {
            if (Array.isArray(dp)) {
                const ret = {};
                dp.forEach(p => {
                    ret[p] = this.device.state[p];
                });
                callback(null, ret);
            } else {
                callback(null, this.device.state[dp]);
            }
        };

        process.nextTick(_callback);
    }

    setState(dp, value, callback) {
        this.setMultiState({[dp.toString()]: value}, callback);
    }

    setMultiStateLegacy(dps, callback) {
        //Adding back the original set multistate command as the multistate command from PR #267 Breaks the Fan Code by splitting the command into two.
        //For devices like the DETA Smart Fan Controller Switch that by default set the speed as 3 the new code in the setMultiState function causes issues.
        this._answerWrite(this.setMultiStateLegacyAsync(dps), callback);
    }

    setMultiState(dps, callback) {
        this._answerWrite(this.setMultiStateAsync(dps), callback);
    }

    // With the cloud as a fallback, it takes a moment until it's known whether a
    // command went through, so HomeKit can't be answered before that.
    _answerWrite(write, callback = () => {}) {
        write.then(() => callback(null), callback);
    }

    getDividedState(dp, divisor, callback) {
        this.getState(dp, (err, data) => {
            if (err) return callback(err);
            if (!isFinite(data)) return callback(this._commError());

            callback(null, this._getDividedState(data, divisor));
        });
    }

    getStateAsync(dp) {
        if (!this._canRead(dp)) throw this._commError();
        if (Array.isArray(dp)) {
            const ret = {};
            dp.forEach(p => { ret[p] = this.device.state[p]; });
            return ret;
        }
        return this.device.state[dp];
    }

    setStateAsync(dp, value) {
        return this.setMultiStateAsync({[dp.toString()]: value});
    }

    // Throws a "No Response" HapStatusError when the device is unreachable or the
    // write is rejected, so a get/set handler that returns this promise surfaces
    // the failure to HomeKit instead of silently pretending the write succeeded.
    // `device.update` returns a boolean for LAN devices and an awaitable boolean
    // for cloud devices (false == the command did not go through).
    async setMultiStateAsync(dps) {
        if (!this._canWrite()) {
            this.log.debug(`${this.device.context.name}: skipping write, device not connected`);
            throw this._commError();
        }
        const writes = [];
        for (const dp in dps) {
            if (dps.hasOwnProperty(dp) && (this.device.context.lanGroup || dps[dp] !== this.device.state[dp])) {
                writes.push(this.device.update({[dp.toString()]: dps[dp]}));
            }
        }
        const results = await Promise.all(writes);
        if (results.some(ok => ok === false)) throw this._commError();
    }

    async setMultiStateLegacyAsync(dps) {
        if (!this._canWrite()) {
            this.log.debug(`${this.device.context.name}: skipping write, device not connected`);
            throw this._commError();
        }
        if (await this.device.update(dps) === false) throw this._commError();
    }

    // Non-throwing write helpers for callers that are NOT inside a HomeKit
    // get/set handler — setTimeout callbacks, multi-step command sequences, etc.
    // The async helpers above reject on a disconnected/failed write so HomeKit
    // can show "No Response"; in a detached/background context there is no
    // HomeKit request to fail and an unhandled rejection would crash Homebridge,
    // so these swallow the error (the helper has already logged it).
    setStateInBackground(dp, value) {
        this.setStateAsync(dp, value).catch(() => {});
    }

    setMultiStateInBackground(dps) {
        this.setMultiStateAsync(dps).catch(() => {});
    }

    setMultiStateLegacyInBackground(dps) {
        this.setMultiStateLegacyAsync(dps).catch(() => {});
    }

    getDividedStateAsync(dp, divisor) {
        const data = this.getStateAsync(dp);
        if (!isFinite(data)) throw this._commError();
        return this._getDividedState(data, divisor);
    }

    _getDividedState(dp, divisor) {
        return (parseFloat(dp) / divisor) || 0;
    }

    // Sets the data points of a light to those in its settings, or to `defaults`. If the
    // settings name none, a light that only reports the newer ones is recognized by its
    // state. That may come in pieces or not until later, so this has to be repeated on
    // every change. Returns whether other data points count from now on.
    _setLightDps(defaults, state) {
        const {context} = this.device;
        const options = Object.keys(defaults);
        const wasNewer = !!this._isNewerLight;
        this._isNewerLight = !options.some(option => this._getCustomDP(context[option]))
            && !Object.values(defaults).some(dp => dp in state)
            && (wasNewer || (typeof state[NEWER_LIGHT_DPS.dpPower] === 'boolean' && typeof state[NEWER_LIGHT_DPS.dpBrightness] === 'number'));

        options.forEach(option => {
            this[option] = this._getCustomDP(context[option]) || (this._isNewerLight ? NEWER_LIGHT_DPS : defaults)[option];
        });
        if (this._isNewerLight === wasNewer) return false;

        if (this._isNewerLight) {
            this.log.debug(`${context.name} is a light that uses the data points from 20.`);
            const missing = Object.keys(NEWER_LIGHT_SCALES).filter(option => !context[option]);
            this._replacedScales = Object.fromEntries(missing.map(option => [option, context[option]]));
            missing.forEach(option => { context[option] = NEWER_LIGHT_SCALES[option]; });
        } else {
            Object.assign(context, this._replacedScales);
        }
        return true;
    }

    _detectColorFunction(value) {
        this.colorFunction = this.device.context.colorFunction && {HSB: 'HSB', HEXHSB: 'HEXHSB', JSON: 'JSON'}[this.device.context.colorFunction.toUpperCase()];
        if (!this.colorFunction && this._parseJsonColor(value)) {
            this.colorFunction = 'JSON';
            this.log.debug(`Color format for ${this.device.context.name} (${this.device.context.version}) identified as JSON.`);
        } else if (!this.colorFunction && typeof value === 'string' && value) {
            this.colorFunction = {12: 'HSB', 14: 'HEXHSB'}[value.length] || 'Unknown';
            if (this.colorFunction) this.log.debug(`Color format for ${this.device.context.name} (${this.device.context.version}) identified as ${this.colorFunction} (length: ${value.length}).`);
        }
        if (!this.colorFunction) {
            this.colorFunction = 'Unknown';
            this.log.info(`Color format for ${this.device.context.name} (${this.device.context.version}) is undetectable.`);
        } else if (this.colorFunction === 'HSB' || this.colorFunction === 'JSON') {
            // If not overridden by config, use the scale of 1000
            if (!this.device.context.scaleBrightness) this.device.context.scaleBrightness = 1000;
            if (!this.device.context.scaleWhiteColor) this.device.context.scaleWhiteColor = 1000;
        }
    }

    convertBrightnessFromHomeKitToTuya(value) {
        const min = this.device.context.minBrightness || 27;
        const scale = this.device.context.scaleBrightness || 255;
        return Math.round(((scale - min) * value + 100 * min - scale) / 99);
    }

    convertBrightnessFromTuyaToHomeKit(value) {
        const min = this.device.context.minBrightness || 27;
        const scale = this.device.context.scaleBrightness || 255;
        const brightness = Math.round((99 * (Number(value) || 0) - 100 * min + scale) / (scale - min));
        // HAP limits it as well, but logs a warning with a stack trace every time.
        return Math.max(0, Math.min(100, brightness));
    }
    
    convertRotationSpeedFromHomeKitToTuya(value) {
        const max = this.device.context.maxSpeed || 3;
        const scale = Math.floor(100 / max);
        return Math.round(value / scale)
    }

    convertRotationSpeedFromTuyaToHomeKit(value) {
        const max = this.device.context.maxSpeed || 3;
        const scale = Math.max(100 / max);
        return Math.round(value * scale)
    }

    // The mired window HomeKit sees and the raw scale the device speaks. A zero
    // is meaningless for all three, so it keeps falling back to the default.
    _getWhiteColorRange() {
        return {
            min: parseInt(this.device.context.minWhiteColor) || 140,
            max: parseInt(this.device.context.maxWhiteColor) || 400,
            scale: parseInt(this.device.context.scaleWhiteColor) || 255
        };
    }

    convertColorTemperatureFromHomeKitToTuya(value) {
        const {min, max, scale} = this._getWhiteColorRange();
        const mireds = this._coerceNumber(value, min);
        return Math.round(Math.max(Math.min(scale-(scale-1)/(max-min)*(mireds-min),scale),1));
    }

    convertColorTemperatureFromTuyaToHomeKit(value) {
        const {min, max, scale} = this._getWhiteColorRange();
        // A device that hasn't reported its colour-temperature data point yet —
        // or reports a non-numeric one — used to convert to NaN, which HomeKit
        // rejects with a characteristic warning on every read (see issue #34).
        // Fall back to the coolest mired, what the lights already report while
        // they're not in white mode.
        const tuya = this._coerceNumber(value, scale);
        const mireds = (scale-tuya)/((scale-1)/(max-min))+min;
        // Clamped to the configured window last: that window is what the lights
        // publish through setProps(), and a read outside it warns just as loudly.
        return Math.round(Math.max(Math.min(mireds,max),min));
    }

    // Newer lights (e.g. Tuya category `dd` strips) report `colour_data` as a
    // JSON object {h: 0-360, s: 0-1000, v: 0-1000} — sometimes already parsed,
    // sometimes as a JSON string — instead of a hex string. Reading that as hex
    // used to throw and crash-loop the whole child bridge (see issue #117), so
    // the value's own shape wins over the configured colorFunction.
    _parseJsonColor(value) {
        let color = value;
        if (typeof color === 'string' && color.trim().startsWith('{')) {
            try {
                color = JSON.parse(color);
            } catch (ex) {
                return null;
            }
        }
        if (!color || typeof color !== 'object' || !('h' in color)) return null;
        return color;
    }

    convertColorFromHomeKitToTuya_JSON(value, dpValue) {
        const current = dpValue || this.device.state[this.dpColor];
        const cached = this.convertColorFromTuya_JSON_ToHomeKit(current);
        const {h, s, b} = {...cached, ...value};
        const color = {h: Math.round(h), s: Math.round(10 * s), v: Math.round(10 * b)};
        // Answer in the shape the device speaks: a JSON string if that's what it
        // reports, otherwise the object itself.
        return typeof current === 'string' ? JSON.stringify(color) : color;
    }

    convertColorFromTuya_JSON_ToHomeKit(value) {
        const color = this._parseJsonColor(value) || {};
        return {
            h: this._coerceNumber(color.h, 0),
            s: Math.round(this._coerceNumber(color.s, 1000) / 10),
            b: Math.round(this._coerceNumber(color.v, 1000) / 10)
        };
    }

    _isJsonColor(dpValue) {
        if (this.device.context.colorFunction && this.device.context.colorFunction.toUpperCase() === 'JSON') return true;
        return !!this._parseJsonColor(dpValue || this.device.state[this.dpColor]);
    }

    convertColorFromHomeKitToTuya(value, dpValue) {
        if (this._isJsonColor(dpValue)) return this.convertColorFromHomeKitToTuya_JSON(value, dpValue);

        switch (this.device.context.colorFunction) {
            case 'HSB':
                return this.convertColorFromHomeKitToTuya_HSB(value, dpValue);

            default:
                return this.convertColorFromHomeKitToTuya_HEXHSB(value, dpValue);
        }
    }
    convertColorFromHomeKitToTuya_HEXHSB(value, dpValue) {
        const cached = this.convertColorFromTuya_HEXHSB_ToHomeKit(dpValue || this.device.state[this.dpColor]);
        let {h, s, b} = {...cached, ...value};
        const hsb = Math.round(h).toString(16).padStart(4, '0') + Math.round(2.55 * s).toString(16).padStart(2, '0') + Math.round(2.55 * b).toString(16).padStart(2, '0');
        h /= 60;
        s /= 100;
        b *= 2.55;

        const
            i = Math.floor(h),
            f = h - i,
            p = b * (1 - s),
            q = b * (1 - s * f),
            t = b * (1 - s * (1 - f)),
            rgb = (() => {
                switch (i % 6) {
                    case 0:
                        return [b, t, p];
                    case 1:
                        return [q, b, p];
                    case 2:
                        return [p, b, t];
                    case 3:
                        return [p, q, b];
                    case 4:
                        return [t, p, b];
                    case 5:
                        return [b, p, q];
                }
            })().map(c => Math.round(c).toString(16).padStart(2, '0')),
            hex = rgb.join('');

        return hex + hsb;
    }

    convertColorFromHomeKitToTuya_HSB(value, dpValue) {
        const cached = this.convertColorFromTuya_HSB_ToHomeKit(dpValue || this.device.state[this.dpColor]);
        let {h, s, b} = {...cached, ...value};
        return [h, 10 * s, 10 * b].map(part => Math.round(part).toString(16).padStart(4, '0')).join('');
    }

    convertColorFromTuyaToHomeKit(value) {
        if (this._parseJsonColor(value)) return this.convertColorFromTuya_JSON_ToHomeKit(value);

        switch (this.device.context.colorFunction) {
            case 'HSB':
                return this.convertColorFromTuya_HSB_ToHomeKit(value);

            default:
                return this.convertColorFromTuya_HEXHSB_ToHomeKit(value);
        }
    }

    convertColorFromTuya_HEXHSB_ToHomeKit(value) {
        const [, h, s, b] = (typeof value === 'string' && value || '0000000000ffff').match(/^.{6}([0-9a-f]{4})([0-9a-f]{2})([0-9a-f]{2})$/i) || [0, '0', 'ff', 'ff'];
        return {
            h: parseInt(h, 16),
            s: Math.round(parseInt(s, 16) / 2.55),
            b: Math.round(parseInt(b, 16) / 2.55)
        };
    }

    convertColorFromTuya_HSB_ToHomeKit(value) {
        const [, h, s, b] = (typeof value === 'string' && value || '000003e803e8').match(/^([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})$/i) || [0, '0', '3e8', '3e8'];
        return {
            h: parseInt(h, 16),
            s: Math.round(parseInt(s, 16) / 10),
            b: Math.round(parseInt(b, 16) / 10)
        };
    }


    /* Based on works of:
     * Tanner Helland (http://www.tannerhelland.com/4435/convert-temperature-rgb-algorithm-code/)
     * Neil Bartlett (http://www.zombieprototypes.com/?p=210)
     */

    convertHomeKitColorTemperatureToHomeKitColor(value) {
        const dKelvin = 10000 / value;
        const rgb = [
            dKelvin > 66 ? 351.97690566805693 + 0.114206453784165 * (dKelvin - 55) - 40.25366309332127 * Math.log(dKelvin - 55) : 255,
            dKelvin > 66 ? 325.4494125711974 + 0.07943456536662342 * (dKelvin - 50) - 28.0852963507957 * Math.log(dKelvin - 55) : 104.49216199393888 * Math.log(dKelvin - 2) - 0.44596950469579133 * (dKelvin - 2) - 155.25485562709179,
            dKelvin > 66 ? 255 : 115.67994401066147 * Math.log(dKelvin - 10) + 0.8274096064007395 * (dKelvin - 10) - 254.76935184120902
        ].map(v => Math.max(0, Math.min(255, v)) / 255);
        const max = Math.max(...rgb);
        const min = Math.min(...rgb);
        let d = max - min,
            h = 0,
            s = max ? 100 * d / max : 0,
            b = 100 * max;

        if (d) {
            switch (max) {
                case rgb[0]: h = (rgb[1] - rgb[2]) / d + (rgb[1] < rgb[2] ? 6 : 0); break;
                case rgb[1]: h = (rgb[2] - rgb[0]) / d + 2; break;
                default: h = (rgb[0] - rgb[1]) / d + 4; break;
            }
            h *= 60;
        }
        return {
            h: Math.round(h),
            s: Math.round(s),
            b: Math.round(b)
        };
    }

    // Checks homebridge version to see if Adaptive Lighting is supported
    adaptiveLightingSupport() {
        return (this.platform.api.versionGreaterOrEqual && this.platform.api.versionGreaterOrEqual('v1.3.0-beta.23'))
    }
}

module.exports = BaseAccessory;
