const BaseAccessory = require('./BaseAccessory');
const {describeDps} = require('./LogRedaction');

// HomeKit color temperature is expressed in mireds (reciprocal megakelvin):
// LOW mireds = cool/blue, HIGH mireds = warm/orange.
// Tuya's standard `temp_value` DP runs the other way: 0 = warmest, scale = coolest.
// The two scales must therefore be inverted when converting between them.
// Defaults below describe a typical CCT lamp range of ~2700K..6500K.
const DEFAULT_MIN_WHITE_COLOR = 154; // ~6500K (coolest, lowest mired)
const DEFAULT_MAX_WHITE_COLOR = 370; // ~2700K (warmest, highest mired)
const DEFAULT_MIN_BRIGHTNESS = 10;
const DEFAULT_MAX_BRIGHTNESS = 1000;
const COLOR_TEMP_TUYA_SCALE = 1000;  // Tuya temp_value range: 0 (warm) .. 1000 (cool)
const DEFAULT_FAN_MODES = ['ECO', 'Sleep'];

class SimpleFanLightAccessory extends BaseAccessory {
    static getCategory(Categories) {
        // HAP has no combined fan+light category; the fan is the primary
        // service, so categorise as a FAN (matches SimpleFanAccessory).
        return Categories.FAN;
    }

    constructor(...props) {
        super(...props);
        const isNew = props[3] === undefined ? true : props[3];
        if (!isNew) this._reconcileOptionalServices(true);
    }

    _parseList(value) {
        if (Array.isArray(value)) {
            return value.map(v => String(v).trim()).filter(Boolean);
        }
        if (typeof value === 'string') {
            return value.split(',').map(v => v.trim()).filter(Boolean);
        }
        return [];
    }

    _getFanModeConfig() {
        const dpFanMode = this._getCustomDP(this.device.context.dpFanMode);
        const fanModeNormalCommand = this.device.context.fanModeNormalCommand || 'Normal';
        if (!dpFanMode) {
            return { dpFanMode: false, fanModeNormalCommand, fanModes: [] };
        }
        const rawModes = this._parseList(this.device.context.fanModes);
        const candidates = rawModes.length > 0 ? rawModes : DEFAULT_FAN_MODES;
        const fanModes = [];
        const seen = new Set();
        for (const mode of candidates) {
            if (mode === fanModeNormalCommand) continue;
            const key = mode.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            fanModes.push(mode);
        }
        return { dpFanMode, fanModeNormalCommand, fanModes };
    }

    _getColorTempValues() {
        const values = this._parseList(this.device.context.colorTempValues);
        if (values.length === 1) {
            this.log.warn('%s: colorTempValues needs at least 2 entries (warmest to coolest); falling back to numeric scale.',
                this.device.context.name);
            return null;
        }
        return values.length >= 2 ? values : null;
    }

    _reconcileOptionalServices(persistChanges = false) {
        const {Service} = this.hap;
        const {fanModes} = this._getFanModeConfig();
        const desiredModeSubtypes = new Set(fanModes.map(mode => 'mode-' + mode.toLowerCase()));
        let changed = false;
        let added = false;

        if (Array.isArray(this.accessory.services)) {
            for (const service of [...this.accessory.services]) {
                if (!service || service.UUID !== Service.Switch.UUID || typeof service.subtype !== 'string') continue;
                if (service.subtype.startsWith('mode-') && !desiredModeSubtypes.has(service.subtype)) {
                    this.accessory.removeService(service);
                    changed = true;
                }
            }
        }

        for (const mode of fanModes) {
            const subtype = 'mode-' + mode.toLowerCase();
            const name = this.device.context.name + ' ' + mode + ' Mode';
            const existing = this.accessory.getServiceById(Service.Switch, subtype);
            if (existing) this._checkServiceName(existing, name);
            else {
                this.accessory.addService(Service.Switch, name, subtype);
                changed = true;
                added = true;
            }
        }

        // HAP requires a ServiceLabel anchor when an accessory exposes multiple
        // services of the same type (multiple Switch services), so iOS Apple
        // Home keeps them ordered and honours ConfiguredName instead of showing
        // generic "Switch", "Switch 2", ... labels.
        if (Service.ServiceLabel) {
            const existingLabel = this.accessory.getService(Service.ServiceLabel);
            if (fanModes.length > 1 && !existingLabel) {
                this.accessory.addService(Service.ServiceLabel, this.device.context.name);
                changed = true;
            } else if (fanModes.length <= 1 && existingLabel) {
                this.accessory.removeService(existingLabel);
                changed = true;
            }
        }

        if (persistChanges && added && !this.device.connected &&
            this.platform && typeof this.platform._answerNoResponse === 'function') {
            this.platform._answerNoResponse(this.accessory);
        }

        if (persistChanges && changed && this.platform && this.platform.api &&
            typeof this.platform.api.updatePlatformAccessories === 'function') {
            this.platform.api.updatePlatformAccessories([this.accessory]);
        }
    }

    _configureSwitchLabels(service, subtype, shortName, labelIndex) {
        const {Characteristic} = this.hap;
        if (Characteristic.ServiceLabelIndex && labelIndex > 0) {
            service.getCharacteristic(Characteristic.ServiceLabelIndex)
                .updateValue(labelIndex);
        }
        if (Characteristic.ConfiguredName) {
            if (!this.accessory.context.switchNames || typeof this.accessory.context.switchNames !== 'object') {
                this.accessory.context.switchNames = {};
            }
            const savedName = this.accessory.context.switchNames[subtype] || shortName;
            service.getCharacteristic(Characteristic.ConfiguredName)
                .updateValue(savedName)
                .onSet(value => {
                    this.accessory.context.switchNames[subtype] = value;
                });
        }
    }

    _registerPlatformAccessory() {
        const {Service} = this.hap;
        this.accessory.addService(Service.Fan, this.device.context.name);
        this.accessory.addService(Service.Lightbulb, this.device.context.name + ' Light');
        this._reconcileOptionalServices();
        super._registerPlatformAccessory();
    }

    _registerCharacteristics(dps) {
        this._reconcileOptionalServices(true);

        const {Service, Characteristic} = this.hap;

        const serviceFan = this.accessory.getService(Service.Fan);
        const serviceLightbulb = this.accessory.getService(Service.Lightbulb);
        this._checkServiceName(serviceFan, this.device.context.name);
        this._checkServiceName(serviceLightbulb, this.device.context.name + ' Light');

        this.dpFanOn = this._getCustomDP(this.device.context.dpFanOn) || '60';
        this.dpRotationSpeed = this._getCustomDP(this.device.context.dpRotationSpeed) || '62';
        this.dpFanDirection = this._getCustomDP(this.device.context.dpFanDirection) || '63';
        this.dpLightOn = this._getCustomDP(this.device.context.dpLightOn) || '20';
        this.dpBrightness = this._getCustomDP(this.device.context.dpBrightness) || '22';
        // Accept legacy `dpColorTemperature` configs alongside `dpColorTemp`.
        this.dpColorTemp = this._getCustomDP(this.device.context.dpColorTemp)
            || this._getCustomDP(this.device.context.dpColorTemperature)
            || '23';

        const modeConfig = this._getFanModeConfig();
        this.dpFanMode = modeConfig.dpFanMode;
        this.fanModeNormalCommand = modeConfig.fanModeNormalCommand;
        this.fanModes = modeConfig.fanModes;

        this.noDirection = this._coerceBoolean(this.device.context.noDirection, false);
        this.useLight = this._coerceBoolean(this.device.context.useLight, true);
        this.useBrightness = this._coerceBoolean(this.device.context.useBrightness, true);
        this.useColorTemp = this._coerceBoolean(this.device.context.useColorTemp, true);

        // Optional discrete brightness steps (1..N, e.g. 5 steps on Skyfan DC).
        // When unset, brightness uses the continuous brightnessMin..brightnessMax scale.
        const parsedBrightnessSteps = parseInt(this.device.context.brightnessSteps, 10);
        this.brightnessSteps = Number.isFinite(parsedBrightnessSteps) && parsedBrightnessSteps >= 2
            ? parsedBrightnessSteps
            : 0;

        // Not minBrightness/scaleBrightness: the schema has long offered those
        // keys for FanLight though they were never read, so existing configs
        // may carry values that must keep being ignored.
        let brightnessMin = parseInt(this.device.context.brightnessMin);
        let brightnessMax = parseInt(this.device.context.brightnessMax);
        if (isNaN(brightnessMin)) brightnessMin = DEFAULT_MIN_BRIGHTNESS;
        if (isNaN(brightnessMax)) brightnessMax = DEFAULT_MAX_BRIGHTNESS;
        if (brightnessMax <= brightnessMin) {
            this.log.warn('%s: brightnessMax must be greater than brightnessMin; using the defaults (%d-%d).',
                this.device.context.name, DEFAULT_MIN_BRIGHTNESS, DEFAULT_MAX_BRIGHTNESS);
            brightnessMin = DEFAULT_MIN_BRIGHTNESS;
            brightnessMax = DEFAULT_MAX_BRIGHTNESS;
        }
        this.brightnessMin = brightnessMin;
        this.brightnessMax = brightnessMax;

        // Optional enum color temperature values ordered warmest -> coolest
        // (e.g. ['Warmwhite', 'Naturalwhite', 'Coolwhite']). When unset, falls
        // back to the numeric scale.
        this.colorTempValues = this._getColorTempValues();

        // Some fans (e.g. the Orient AEON V.C.) type the light DP as an enum of
        // 'On'/'Off' strings rather than a boolean. When lightUseEnum is set we
        // read/write those command strings; otherwise the DP stays a plain bool.
        this.lightUseEnum = this._coerceBoolean(this.device.context.lightUseEnum, false);
        this.lightOnCommand = this.device.context.lightOnCommand || 'On';
        this.lightOffCommand = this.device.context.lightOffCommand || 'Off';

        // The direction DP's forward/reverse command strings are configurable so
        // fans that carry direction on a shared "mode" DP (e.g. Windmode
        // 'Normal'/'Reverse') can be mapped onto HomeKit's RotationDirection.
        this.directionForwardCommand = this.device.context.directionForwardCommand || 'forward';
        this.directionReverseCommand = this.device.context.directionReverseCommand || 'reverse';

        let minWhiteColor = parseInt(this.device.context.minWhiteColor);
        let maxWhiteColor = parseInt(this.device.context.maxWhiteColor);
        if (isNaN(minWhiteColor)) minWhiteColor = DEFAULT_MIN_WHITE_COLOR;
        if (isNaN(maxWhiteColor)) maxWhiteColor = DEFAULT_MAX_WHITE_COLOR;
        if (maxWhiteColor <= minWhiteColor) {
            this.log.warn(`${this.device.context.name}: maxWhiteColor (${maxWhiteColor}) must be greater than minWhiteColor (${minWhiteColor}); falling back to defaults.`);
            minWhiteColor = DEFAULT_MIN_WHITE_COLOR;
            maxWhiteColor = DEFAULT_MAX_WHITE_COLOR;
        }
        this.minWhiteColor = minWhiteColor;
        this.maxWhiteColor = maxWhiteColor;

        // Some fans (e.g. PRISM+ Oasis) put colour temperature on a 0–100 DP
        // that runs cool-to-warm, the opposite of Tuya's 0–1000 warm-to-cool
        // standard. Both are opt-in so existing configs keep the old mapping.
        const scaleWhiteColor = parseInt(this.device.context.scaleWhiteColor);
        this.scaleWhiteColor = scaleWhiteColor > 0 ? scaleWhiteColor : COLOR_TEMP_TUYA_SCALE;
        this.invertColorTemp = this._coerceBoolean(this.device.context.invertColorTemp, false);

        this.maxSpeed = parseInt(this.device.context.maxSpeed) || 6;
        this.fanDefaultSpeed = parseInt(this.device.context.fanDefaultSpeed) || 1;
        this.fanCurrentSpeed = this._getFanOn(dps[this.dpFanOn]) ? (parseInt(dps[this.dpRotationSpeed]) || 0) : 0;
        this.useStrings = this._coerceBoolean(this.device.context.useStrings, true);
        this.useMultiState = this._coerceBoolean(this.device.context.useMultiState, true);
        this.singleDpWrites = this._coerceBoolean(this.device.context.singleDpWrites, false);
        this.useStringsFan = this._coerceBoolean(this.device.context.useStringsFan, this.useStrings);
        this.useStringsLight = this._coerceBoolean(this.device.context.useStringsLight, this.useStrings);

        const characteristicFanOn = serviceFan.getCharacteristic(Characteristic.On)
            .updateValue(this._getFanOn(dps[this.dpFanOn]))
            .onGet(() => this.getFanOn())
            .onSet(value => this.setFanOn(value));

        const characteristicRotationSpeed = serviceFan.getCharacteristic(Characteristic.RotationSpeed)
            .setProps({
                minValue: 0,
                maxValue: 100,
                minStep: Math.max(1, 100 / this.maxSpeed)
            })
            .updateValue(this.convertRotationSpeedFromTuyaToHomeKit(dps[this.dpRotationSpeed]))
            .onGet(() => this.getSpeed())
            .onSet(value => this.setSpeed(value));

        let characteristicFanDirection;
        if (!this.noDirection) {
            characteristicFanDirection = serviceFan.getCharacteristic(Characteristic.RotationDirection)
                .updateValue(this._getFanDirection(dps[this.dpFanDirection]))
                .onGet(() => this.getFanDirection())
                .onSet(value => this.setFanDirection(value));
        } else {
            this._removeCharacteristic(serviceFan, Characteristic.RotationDirection);
        }

        let characteristicLightOn;
        let characteristicBrightness;
        let characteristicColorTemp;

        if (this.useLight) {
            characteristicLightOn = serviceLightbulb.getCharacteristic(Characteristic.On)
                .updateValue(this._getLightOn(dps[this.dpLightOn]))
                .onGet(() => this.getLightOn())
                .onSet(value => this.setLightOn(value));

            if (this.useBrightness) {
                const brightnessStep = this.brightnessSteps ? Math.max(1, 100 / this.brightnessSteps) : 1;
                characteristicBrightness = serviceLightbulb.getCharacteristic(Characteristic.Brightness)
                    .setProps({ minValue: 0, maxValue: 100, minStep: brightnessStep })
                    .updateValue(this.convertBrightnessFromTuyaToHomeKit(dps[this.dpBrightness]))
                    .onGet(() => this.getBrightness())
                    .onSet(value => this.setBrightness(value));
            } else {
                this._removeCharacteristic(serviceLightbulb, Characteristic.Brightness);
            }

            if (this.useColorTemp) {
                characteristicColorTemp = serviceLightbulb.getCharacteristic(Characteristic.ColorTemperature)
                    .setProps({ minValue: this.minWhiteColor, maxValue: this.maxWhiteColor })
                    .updateValue(this.convertColorTempFromTuyaToHomeKit(dps[this.dpColorTemp]))
                    .onGet(() => this.getColorTemp())
                    .onSet(value => this.setColorTemp(value));
            } else {
                this._removeCharacteristic(serviceLightbulb, Characteristic.ColorTemperature);
            }
        }

        if (this.fanModes.length > 1 && Service.ServiceLabel && Characteristic.ServiceLabelNamespace) {
            const serviceLabel = this.accessory.getService(Service.ServiceLabel);
            if (serviceLabel) {
                serviceLabel.getCharacteristic(Characteristic.ServiceLabelNamespace)
                    .updateValue(Characteristic.ServiceLabelNamespace.ARABIC_NUMERALS);
            }
        }

        let switchLabelIndex = 1;
        const modeCharacteristics = new Map();
        for (const mode of this.fanModes) {
            const subtype = 'mode-' + mode.toLowerCase();
            const serviceMode = this.accessory.getServiceById(Service.Switch, subtype);
            if (!serviceMode) continue;
            this._configureSwitchLabels(serviceMode, subtype, mode + ' Mode', switchLabelIndex++);
            const charMode = serviceMode.getCharacteristic(Characteristic.On)
                .updateValue(this._getFanMode(dps[this.dpFanOn], dps[this.dpFanMode], mode))
                .onGet(() => this.getFanMode(mode))
                .onSet(value => this.setFanMode(mode, value));
            modeCharacteristics.set(mode, charMode);
        }

        this.device.on('change', (changes, state) => {
            if (Object.prototype.hasOwnProperty.call(changes, this.dpFanOn)) {
                const fanOn = this._getFanOn(changes[this.dpFanOn]);
                if (!fanOn) this.fanCurrentSpeed = 0;
                if (characteristicFanOn.value !== fanOn) characteristicFanOn.updateValue(fanOn);
            }

            if (Object.prototype.hasOwnProperty.call(changes, this.dpRotationSpeed)) {
                const rawSpeed = parseInt(changes[this.dpRotationSpeed]) || 0;
                if (this._getFanOn(state[this.dpFanOn])) this.fanCurrentSpeed = rawSpeed;
                const hk = this.convertRotationSpeedFromTuyaToHomeKit(changes[this.dpRotationSpeed]);
                if (characteristicRotationSpeed.value !== hk) characteristicRotationSpeed.updateValue(hk);
            }

            if (Object.prototype.hasOwnProperty.call(changes, this.dpFanDirection) && characteristicFanDirection) {
                const dir = this._getFanDirection(changes[this.dpFanDirection]);
                if (characteristicFanDirection.value !== dir) characteristicFanDirection.updateValue(dir);
            }

            if (Object.prototype.hasOwnProperty.call(changes, this.dpLightOn) && characteristicLightOn) {
                const lightOn = this._getLightOn(changes[this.dpLightOn]);
                if (characteristicLightOn.value !== lightOn) characteristicLightOn.updateValue(lightOn);
            }

            if (Object.prototype.hasOwnProperty.call(changes, this.dpBrightness) && characteristicBrightness) {
                const hkBri = this.convertBrightnessFromTuyaToHomeKit(changes[this.dpBrightness]);
                if (characteristicBrightness.value !== hkBri) characteristicBrightness.updateValue(hkBri);
            }

            if (Object.prototype.hasOwnProperty.call(changes, this.dpColorTemp) && characteristicColorTemp) {
                const hkCt = this.convertColorTempFromTuyaToHomeKit(changes[this.dpColorTemp]);
                if (characteristicColorTemp.value !== hkCt) characteristicColorTemp.updateValue(hkCt);
            }

            if (modeCharacteristics.size > 0 && (
                Object.prototype.hasOwnProperty.call(changes, this.dpFanOn) ||
                Object.prototype.hasOwnProperty.call(changes, this.dpFanMode)
            )) {
                for (const [mode, charMode] of modeCharacteristics) {
                    const active = this._getFanMode(state[this.dpFanOn], state[this.dpFanMode], mode);
                    if (charMode.value !== active) charMode.updateValue(active);
                }
            }

            this.log.debug('SimpleFanLight changed: ' + describeDps(state, this.device));
        });
    }

    getFanOn() {
        return this._getFanOn(this.getStateAsync(this.dpFanOn));
    }

    _getFanOn(dp) {
        return !!dp;
    }

    // Fan on/speed touch two DPs (60 + 62) at once. By default we send them in a
    // single legacy control packet, which is what most fans expect. Some firmwares
    // (e.g. certain `fsd` ceiling fans) silently ignore any LAN packet carrying more
    // than one DP, so when `singleDpWrites` (or `useMultiState: false`) is set we
    // send each DP as its own packet instead — mirroring how Tuya's own cloud issues
    // these commands.
    _writeFanState(payload) {
        return (this.singleDpWrites || this.useMultiState === false)
            ? this.setMultiStateAsync(payload)
            : this.setMultiStateLegacyAsync(payload);
    }

    setFanOn(value) {
        if (this.useMultiState === false) {
            if (!value) this.fanCurrentSpeed = 0;
            return this.setStateAsync(this.dpFanOn, !!value);
        }
        if (value === false) {
            this.fanCurrentSpeed = 0;
            return this.setStateAsync(this.dpFanOn, false);
        } else {
            const target = this.fanCurrentSpeed === 0 ? this.fanDefaultSpeed : this.fanCurrentSpeed;
            const payload = {
                [this.dpFanOn]: true,
                [this.dpRotationSpeed]: this.useStringsFan ? target.toString() : target
            };
            return this._writeFanState(payload);
        }
    }

    getSpeed() {
        return this.convertRotationSpeedFromTuyaToHomeKit(this.getStateAsync(this.dpRotationSpeed));
    }

    setSpeed(value) {
        if (this.useMultiState === false) {
            if (value === 0) {
                this.fanCurrentSpeed = 0;
                return this.setStateAsync(this.dpFanOn, false);
            }
            const tuya = this.convertRotationSpeedFromHomeKitToTuya(value);
            this.fanCurrentSpeed = tuya;
            const payload = {};
            if (!this._getFanOn(this.device.state[this.dpFanOn])) {
                payload[this.dpFanOn] = true;
            }
            if (this.dpFanMode && this.device.state[this.dpFanMode] && this.device.state[this.dpFanMode] !== this.fanModeNormalCommand) {
                payload[this.dpFanMode] = this.fanModeNormalCommand;
            }
            payload[this.dpRotationSpeed] = this.useStringsFan ? tuya.toString() : tuya;
            return this.setMultiStateAsync(payload);
        }
        if (value === 0) {
            const payload = {
                [this.dpFanOn]: false,
                [this.dpRotationSpeed]: this.useStringsFan ? this.fanDefaultSpeed.toString() : this.fanDefaultSpeed
            };
            return this._writeFanState(payload);
        } else {
            const tuya = this.convertRotationSpeedFromHomeKitToTuya(value);
            this.fanCurrentSpeed = tuya;
            const payload = {
                [this.dpFanOn]: true,
                [this.dpRotationSpeed]: this.useStringsFan ? tuya.toString() : tuya
            };
            if (this.dpFanMode && this.device.state[this.dpFanMode] && this.device.state[this.dpFanMode] !== this.fanModeNormalCommand) {
                payload[this.dpFanMode] = this.fanModeNormalCommand;
            }
            return this._writeFanState(payload);
        }
    }

    getFanDirection() {
        return this._getFanDirection(this.getStateAsync(this.dpFanDirection));
    }

    _getFanDirection(dp) {
        const {Characteristic} = this.hap;
        return dp === this.directionReverseCommand
            ? Characteristic.RotationDirection.COUNTER_CLOCKWISE
            : Characteristic.RotationDirection.CLOCKWISE;
    }

    setFanDirection(value) {
        const tuyaVal = (value === 1) ? this.directionReverseCommand : this.directionForwardCommand;
        return this.setStateAsync(this.dpFanDirection, tuyaVal);
    }

    getFanMode(mode) {
        return this._getFanMode(
            this.getStateAsync(this.dpFanOn),
            this.getStateAsync(this.dpFanMode),
            mode
        );
    }

    _getFanMode(fanOnDp, modeDp, mode) {
        return this._getFanOn(fanOnDp) && modeDp === mode;
    }

    setFanMode(mode, value) {
        if (!value) {
            // Only revert to Normal when turning off the currently active mode,
            // so a HomeKit scene that switches from one mode to another cannot
            // clobber the newly selected mode with Normal.
            if (this.device.state[this.dpFanMode] === mode) {
                return this.setStateAsync(this.dpFanMode, this.fanModeNormalCommand);
            }
            // Still ensure the device is reachable before reporting success to HomeKit.
            this.getStateAsync(this.dpFanMode);
            return Promise.resolve();
        }
        const payload = {};
        if (!this._getFanOn(this.device.state[this.dpFanOn])) {
            payload[this.dpFanOn] = true;
        }
        payload[this.dpFanMode] = mode;
        return this._writeFanState(payload);
    }

    getLightOn() {
        return this._getLightOn(this.getStateAsync(this.dpLightOn));
    }

    _getLightOn(dp) {
        if (this.lightUseEnum) return dp === this.lightOnCommand;
        return !!dp;
    }

    setLightOn(value) {
        if (this.lightUseEnum) {
            return this.setStateAsync(this.dpLightOn, value ? this.lightOnCommand : this.lightOffCommand);
        }
        return this.setStateAsync(this.dpLightOn, value);
    }

    getBrightness() {
        return this.convertBrightnessFromTuyaToHomeKit(this.getStateAsync(this.dpBrightness));
    }

    setBrightness(value) {
        if (this.brightnessSteps && value <= 0) {
            return this.setLightOn(false);
        }
        const tuya = this.convertBrightnessFromHomeKitToTuya(value);
        return this.setStateAsync(this.dpBrightness, this.useStringsLight ? tuya.toString() : tuya);
    }

    getColorTemp() {
        return this.convertColorTempFromTuyaToHomeKit(this.getStateAsync(this.dpColorTemp));
    }

    setColorTemp(value) {
        const tuya = this.convertColorTempFromHomeKitToTuya(value);
        if (this.colorTempValues && this.colorTempValues.length >= 2) {
            return this.setStateAsync(this.dpColorTemp, tuya);
        }
        return this.setStateAsync(this.dpColorTemp, this.useStringsLight ? tuya.toString() : tuya);
    }

    convertRotationSpeedFromTuyaToHomeKit(value) {
        const v = parseInt(value) || 0;
        if (v <= 0) return 0;
        return Math.min(100, Math.max(1, Math.round((v * 100) / this.maxSpeed)));
    }

    convertRotationSpeedFromHomeKitToTuya(value) {
        const v = parseInt(value) || 0;
        if (v <= 0) return 0;
        const tuya = Math.round((v * this.maxSpeed) / 100);
        return Math.min(this.maxSpeed, Math.max(1, tuya));
    }

    convertBrightnessFromTuyaToHomeKit(value) {
        if (this.brightnessSteps) {
            const v = parseInt(value) || 0;
            if (v <= 0) return 0;
            return Math.min(100, Math.max(1, Math.round((v * 100) / this.brightnessSteps)));
        }
        const min = this.brightnessMin ?? DEFAULT_MIN_BRIGHTNESS;
        const max = this.brightnessMax ?? DEFAULT_MAX_BRIGHTNESS;
        let v = parseInt(value);
        if (isNaN(v)) v = 0;
        v = Math.max(0, Math.min(max, v));
        const pct = Math.round(((v - min) * 100) / (max - min));
        return Math.max(0, Math.min(100, pct));
    }

    convertBrightnessFromHomeKitToTuya(value) {
        if (this.brightnessSteps) {
            const v = parseInt(value) || 0;
            if (v <= 0) return 0;
            const tuya = Math.round((v * this.brightnessSteps) / 100);
            return Math.min(this.brightnessSteps, Math.max(1, tuya));
        }
        const min = this.brightnessMin ?? DEFAULT_MIN_BRIGHTNESS;
        const max = this.brightnessMax ?? DEFAULT_MAX_BRIGHTNESS;
        let v = parseInt(value);
        if (isNaN(v)) v = 0;
        v = Math.max(0, Math.min(100, v));
        const tuya = Math.round(min + (v * (max - min)) / 100);
        return Math.max(min, Math.min(max, tuya));
    }

    convertColorTempFromTuyaToHomeKit(value) {
        const min = this.minWhiteColor ?? DEFAULT_MIN_WHITE_COLOR;
        const max = this.maxWhiteColor ?? DEFAULT_MAX_WHITE_COLOR;
        if (this.colorTempValues && this.colorTempValues.length >= 2) {
            const n = this.colorTempValues.length;
            const str = value == null ? '' : String(value);
            let idx = this.colorTempValues.indexOf(str);
            if (idx === -1) {
                const lower = str.toLowerCase();
                idx = this.colorTempValues.findIndex(item => item.toLowerCase() === lower);
            }
            if (idx === -1) return Math.round((min + max) / 2);
            const hk = Math.round(max - (idx * (max - min)) / (n - 1));
            return Math.max(min, Math.min(max, hk));
        }
        const scale = this.scaleWhiteColor ?? COLOR_TEMP_TUYA_SCALE;
        let v = parseInt(value);
        if (isNaN(v)) v = 0;
        v = Math.max(0, Math.min(scale, v));
        if (this.invertColorTemp) v = scale - v;
        // Invert: Tuya 0 (warm) -> max mireds (warm); Tuya scale (cool) -> min mireds (cool).
        const hk = Math.round(max - (v * (max - min)) / scale);
        return Math.max(min, Math.min(max, hk));
    }

    convertColorTempFromHomeKitToTuya(value) {
        const min = this.minWhiteColor ?? DEFAULT_MIN_WHITE_COLOR;
        const max = this.maxWhiteColor ?? DEFAULT_MAX_WHITE_COLOR;
        let v = parseInt(value);
        if (isNaN(v)) v = min;
        v = Math.max(min, Math.min(max, v));
        if (this.colorTempValues && this.colorTempValues.length >= 2) {
            const n = this.colorTempValues.length;
            const idx = Math.round(((max - v) * (n - 1)) / (max - min));
            return this.colorTempValues[Math.max(0, Math.min(n - 1, idx))];
        }
        const scale = this.scaleWhiteColor ?? COLOR_TEMP_TUYA_SCALE;
        // Invert: max mireds (warm) -> Tuya 0 (warm); min mireds (cool) -> Tuya scale (cool).
        const tuya = Math.max(0, Math.min(scale, Math.round(((max - v) * scale) / (max - min))));
        return this.invertColorTemp ? scale - tuya : tuya;
    }
}

module.exports = SimpleFanLightAccessory;
