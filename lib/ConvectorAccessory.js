const BaseAccessory = require('./BaseAccessory');

// How long after a power on a device switching oscillation off gets it switched back on (swingOnPowerOn).
const SWING_ON_POWER_ON_WINDOW = 5000;
// A power on this soon after HomeKit wrote a level comes from that write: powerOnModeValue leaves it alone.
const POWER_ON_LEVEL_GRACE = 3000;

class ConvectorAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.AIR_HEATER;
    }

    constructor(...props) {
        super(...props);
    }

    _registerPlatformAccessory() {
        const {Service} = this.hap;

        this.accessory.addService(Service.HeaterCooler, this.device.context.name);

        super._registerPlatformAccessory();
    }

    _registerCharacteristics(dps) {
        const {Service, Characteristic} = this.hap;
        const service = this.accessory.getService(Service.HeaterCooler);
        this._checkServiceName(service, this.device.context.name);

        this.dpActive = this._getCustomDP(this.device.context.dpActive) || '7';
        this.dpDesiredTemperature = this._getCustomDP(this.device.context.dpDesiredTemperature) || '2';
        this.dpCurrentTemperature = this._getCustomDP(this.device.context.dpCurrentTemperature) || '3';
        this.dpRotationSpeed = this._getCustomDP(this.device.context.dpRotationSpeed) || '4';
        this.dpChildLock = this._getCustomDP(this.device.context.dpChildLock) || '6';
        this.dpTemperatureDisplayUnits = this._getCustomDP(this.device.context.dpTemperatureDisplayUnits) || '19';
        this.dpSwing = this._getCustomDP(this.device.context.dpSwing);
        this.swingOnPowerOn = !!this.device.context.swingOnPowerOn;

        this.cmdLow = 'LOW';
        if (this.device.context.cmdLow) {
            if (/^[a-z0-9]+$/i.test(this.device.context.cmdLow)) this.cmdLow = ('' + this.device.context.cmdLow).trim();
            else throw new Error('The cmdLow doesn\'t appear to be valid: ' + this.device.context.cmdLow);
        }

        this.cmdHigh = 'HIGH';
        if (this.device.context.cmdHigh) {
            if (/^[a-z0-9]+$/i.test(this.device.context.cmdHigh)) this.cmdHigh = ('' + this.device.context.cmdHigh).trim();
            else throw new Error('The cmdHigh doesn\'t appear to be valid: ' + this.device.context.cmdHigh);
        }

        this.enableFlipSpeedSlider = !!this.device.context.enableFlipSpeedSlider;

        this._configureLevels();

        const minTemperature = this.device.context.minTemperature || 15;
        const maxTemperature = this.device.context.maxTemperature || 35;
        const minTemperatureSteps = this.device.context.minTemperatureSteps || 1;

        const characteristicActive = service.getCharacteristic(Characteristic.Active)
            .updateValue(this._getActive(dps[this.dpActive]))
            .onGet(() => this.getActive())
            .onSet(value => this.setActive(value));

        const characteristicCurrentHeaterCoolerState = service.getCharacteristic(Characteristic.CurrentHeaterCoolerState)
            .updateValue(this._getCurrentHeaterCoolerState(dps))
            .onGet(() => this.getCurrentHeaterCoolerState());

        const validTargetHeaterCoolerStates = this._getValidTargetHeaterCoolerStates();
        const characteristicTargetHeaterCoolerState = service.getCharacteristic(Characteristic.TargetHeaterCoolerState)
            .setProps({
                minValue: Math.min(...validTargetHeaterCoolerStates),
                maxValue: Math.max(...validTargetHeaterCoolerStates),
                validValues: validTargetHeaterCoolerStates
            })
            .updateValue(this._getTargetHeaterCoolerState(dps[this.dpRotationSpeed]))
            .onGet(() => this.getTargetHeaterCoolerState())
            .onSet(value => this.setTargetHeaterCoolerState(value));

        const characteristicCurrentTemperature = this._showValue(service.getCharacteristic(Characteristic.CurrentTemperature),
            dps[this.dpCurrentTemperature], () => this.getStateAsync(this.dpCurrentTemperature));

        const characteristicHeatingThresholdTemperature = service.getCharacteristic(Characteristic.HeatingThresholdTemperature)
            .setProps({
                minValue: minTemperature,
                maxValue: maxTemperature,
                minStep: minTemperatureSteps
            });
        this._showValue(characteristicHeatingThresholdTemperature, dps[this.dpDesiredTemperature], () => this.getStateAsync(this.dpDesiredTemperature))
            .onSet(value => this.setTargetThresholdTemperature(value));

        if (this.coolModeValue || this.autoModeValue) {
            // The Home app only draws the Cool and Auto modes (and shows no controls at all while the device is in
            // one of them) when a cooling threshold exists. Convectors have a single setpoint, so this threshold is
            // display-only: kept in memory, never sent to the device.
            this.coolingThresholdTemperature = Math.min(maxTemperature, (parseFloat(dps[this.dpDesiredTemperature]) || minTemperature) + 2);
            service.getCharacteristic(Characteristic.CoolingThresholdTemperature)
                .setProps({
                    minValue: minTemperature,
                    maxValue: maxTemperature,
                    minStep: minTemperatureSteps
                })
                .updateValue(this.coolingThresholdTemperature)
                .onGet(() => this.coolingThresholdTemperature)
                .onSet(value => { this.coolingThresholdTemperature = value; });
        } else this._removeCharacteristic(service, Characteristic.CoolingThresholdTemperature);

        let characteristicTemperatureDisplayUnits;
        if (!this.device.context.noTemperatureUnit) {
            characteristicTemperatureDisplayUnits = service.getCharacteristic(Characteristic.TemperatureDisplayUnits)
                .updateValue(this._getTemperatureDisplayUnits(dps[this.dpTemperatureDisplayUnits]))
                .onGet(() => this.getTemperatureDisplayUnits())
                .onSet(value => this.setTemperatureDisplayUnits(value));
        } else this._removeCharacteristic(service, Characteristic.TemperatureDisplayUnits);

        let characteristicLockPhysicalControls;
        if (!this.device.context.noChildLock) {
            characteristicLockPhysicalControls = service.getCharacteristic(Characteristic.LockPhysicalControls)
                .updateValue(this._getLockPhysicalControls(dps[this.dpChildLock]))
                .onGet(() => this.getLockPhysicalControls())
                .onSet(value => this.setLockPhysicalControls(value));
        } else this._removeCharacteristic(service, Characteristic.LockPhysicalControls);

        let characteristicSwingMode;
        if (this.dpSwing) {
            characteristicSwingMode = service.getCharacteristic(Characteristic.SwingMode)
                .updateValue(this._getSwingMode(dps[this.dpSwing]))
                .onGet(() => this.getSwingMode())
                .onSet(value => this.setSwingMode(value));
        } else this._removeCharacteristic(service, Characteristic.SwingMode);

        const characteristicRotationSpeed = service.getCharacteristic(Characteristic.RotationSpeed)
            .updateValue(this._getRotationSpeed(dps))
            .onGet(() => this.getRotationSpeed())
            .onSet(value => this.setRotationSpeed(value));

        this.characteristicActive = characteristicActive;
        this.characteristicHeatingThresholdTemperature = characteristicHeatingThresholdTemperature;
        this.characteristicRotationSpeed = characteristicRotationSpeed;

        this.device.on('change', (changes, state) => {
            if (changes.hasOwnProperty(this.dpActive)) {
                const newActive = this._getActive(changes[this.dpActive]);
                // `changes` only holds DPs whose value actually changed, so this is a real power on, whatever
                // turned the device on (HomeKit has already set Active by then when the request came from it).
                if (newActive === Characteristic.Active.ACTIVE) {
                    if (characteristicSwingMode && this.swingOnPowerOn) this._onPowerOnSwing(state);
                    if (this.powerOnModeValue) this._onPowerOnLevel(changes, state);
                }
                if (characteristicActive.value !== newActive) {
                    characteristicActive.updateValue(newActive);
                    if (!changes.hasOwnProperty(this.dpRotationSpeed)) characteristicRotationSpeed.updateValue(this._getRotationSpeed(state));
                }
            }

            if (changes.hasOwnProperty(this.dpActive) || changes.hasOwnProperty(this.dpRotationSpeed)) {
                const newCurrentHeaterCoolerState = this._getCurrentHeaterCoolerState(state);
                if (characteristicCurrentHeaterCoolerState.value !== newCurrentHeaterCoolerState)
                    characteristicCurrentHeaterCoolerState.updateValue(newCurrentHeaterCoolerState);

                const newTargetHeaterCoolerState = this._getTargetHeaterCoolerState(state[this.dpRotationSpeed]);
                if (characteristicTargetHeaterCoolerState.value !== newTargetHeaterCoolerState)
                    characteristicTargetHeaterCoolerState.updateValue(newTargetHeaterCoolerState);
            }

            if (characteristicLockPhysicalControls && changes.hasOwnProperty(this.dpChildLock)) {
                const newLockPhysicalControls = this._getLockPhysicalControls(changes[this.dpChildLock]);
                if (characteristicLockPhysicalControls.value !== newLockPhysicalControls) characteristicLockPhysicalControls.updateValue(newLockPhysicalControls);
            }

            if (characteristicSwingMode && changes.hasOwnProperty(this.dpSwing)) {
                // The device may only switch oscillation off a moment after powering on.
                if (!changes[this.dpSwing] && !changes.hasOwnProperty(this.dpActive) && Date.now() < this._swingOnPowerOnUntil) {
                    this._swingOnPowerOnUntil = 0;
                    this.setStateInBackground(this.dpSwing, true);
                }
                const newSwingMode = this._getSwingMode(changes[this.dpSwing]);
                if (characteristicSwingMode.value !== newSwingMode) characteristicSwingMode.updateValue(newSwingMode);
            }

            if (changes.hasOwnProperty(this.dpDesiredTemperature)) {
                if (characteristicHeatingThresholdTemperature.value !== changes[this.dpDesiredTemperature])
                    characteristicHeatingThresholdTemperature.updateValue(changes[this.dpDesiredTemperature]);
            }

            if (changes.hasOwnProperty(this.dpCurrentTemperature) && characteristicCurrentTemperature.value !== changes[this.dpCurrentTemperature])
                characteristicCurrentTemperature.updateValue(changes[this.dpCurrentTemperature]);

            if (characteristicTemperatureDisplayUnits && changes.hasOwnProperty(this.dpTemperatureDisplayUnits)) {
                const newTemperatureDisplayUnits = this._getTemperatureDisplayUnits(changes[this.dpTemperatureDisplayUnits]);
                if (characteristicTemperatureDisplayUnits.value !== newTemperatureDisplayUnits) characteristicTemperatureDisplayUnits.updateValue(newTemperatureDisplayUnits);
            }

            if (changes.hasOwnProperty(this.dpRotationSpeed)) {
                const newRotationSpeed = this._getRotationSpeed(state);
                if (characteristicRotationSpeed.value !== newRotationSpeed) characteristicRotationSpeed.updateValue(newRotationSpeed);
            }
        });
    }

    // The level data point (dpRotationSpeed) carries the heat levels, and on some devices also a fan-only and an
    // automatic setting. fanSpeedValues lists the heat levels for the slider; coolModeValue / autoModeValue
    // expose the other settings as HomeKit's Cool / Auto modes. All optional: without them the device keeps the
    // original cmdLow / cmdHigh slider and a Heat-only mode.
    _configureLevels() {
        const {context} = this.device;

        this.fanSpeedValues = Array.isArray(context.fanSpeedValues) && context.fanSpeedValues.length
            ? context.fanSpeedValues.map(value => ('' + value).trim())
            : null;

        this.coolModeValue = this._getLevelValue(context.coolModeValue);
        this.autoModeValue = this._getLevelValue(context.autoModeValue);
        this.powerOnModeValue = this._getLevelValue(context.powerOnModeValue);
        this.heatModeValue = this._getLevelValue(context.heatModeValue) ||
            (this.fanSpeedValues ? this.fanSpeedValues[this.fanSpeedValues.length - 1] : this.cmdHigh);
    }

    _getLevelValue(value) {
        if (value === undefined || value === null) return null;
        const trimmed = ('' + value).trim();
        return trimmed === '' ? null : trimmed;
    }

    getActive() {
        return this._getActive(this.getStateAsync(this.dpActive));
    }

    _getActive(dp) {
        const {Characteristic} = this.hap;
        return dp ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE;
    }

    setActive(value) {
        const {Characteristic} = this.hap;
        switch (value) {
            case Characteristic.Active.ACTIVE:
                return this.setStateAsync(this.dpActive, true);
            case Characteristic.Active.INACTIVE:
                return this.setStateAsync(this.dpActive, false);
        }
    }

    getLockPhysicalControls() {
        return this._getLockPhysicalControls(this.getStateAsync(this.dpChildLock));
    }

    _getLockPhysicalControls(dp) {
        const {Characteristic} = this.hap;
        return dp ? Characteristic.LockPhysicalControls.CONTROL_LOCK_ENABLED : Characteristic.LockPhysicalControls.CONTROL_LOCK_DISABLED;
    }

    setLockPhysicalControls(value) {
        const {Characteristic} = this.hap;
        switch (value) {
            case Characteristic.LockPhysicalControls.CONTROL_LOCK_ENABLED:
                return this.setStateAsync(this.dpChildLock, true);
            case Characteristic.LockPhysicalControls.CONTROL_LOCK_DISABLED:
                return this.setStateAsync(this.dpChildLock, false);
        }
    }

    getSwingMode() {
        return this._getSwingMode(this.getStateAsync(this.dpSwing));
    }

    _getSwingMode(dp) {
        const {Characteristic} = this.hap;
        return dp ? Characteristic.SwingMode.SWING_ENABLED : Characteristic.SwingMode.SWING_DISABLED;
    }

    // Turns the device on at a level, remembering when, so powerOnModeValue doesn't override that choice.
    _setActiveLevel(level) {
        this._levelWrittenAt = Date.now();
        return this.setMultiStateAsync({[this.dpActive]: true, [this.dpRotationSpeed]: level});
    }

    // powerOnModeValue: level to start in when the device is switched on, unless that power on came with a level
    // (a mode or speed picked in HomeKit, or a level the device reported along with the power on).
    _onPowerOnLevel(changes, state) {
        if (changes.hasOwnProperty(this.dpRotationSpeed)) return;
        if (this._levelWrittenAt && Date.now() - this._levelWrittenAt < POWER_ON_LEVEL_GRACE) return;
        if (('' + state[this.dpRotationSpeed]) === this.powerOnModeValue) return;
        this.setStateInBackground(this.dpRotationSpeed, this.powerOnModeValue);
    }

    // swingOnPowerOn: some devices switch oscillation off whenever they are powered on.
    _onPowerOnSwing(state) {
        if (!state[this.dpSwing]) {
            this._swingOnPowerOnUntil = 0;
            this.setStateInBackground(this.dpSwing, true);
        } else this._swingOnPowerOnUntil = Date.now() + SWING_ON_POWER_ON_WINDOW;
    }

    setSwingMode(value) {
        this._swingOnPowerOnUntil = 0;
        const {Characteristic} = this.hap;
        return this.setStateAsync(this.dpSwing, value === Characteristic.SwingMode.SWING_ENABLED);
    }

    getCurrentHeaterCoolerState() {
        return this._getCurrentHeaterCoolerState(this.getStateAsync([this.dpActive, this.dpRotationSpeed]));
    }

    _getCurrentHeaterCoolerState(dps) {
        const {Characteristic} = this.hap;
        if (!dps[this.dpActive]) return Characteristic.CurrentHeaterCoolerState.INACTIVE;
        if (this.coolModeValue && ('' + dps[this.dpRotationSpeed]) === this.coolModeValue) return Characteristic.CurrentHeaterCoolerState.COOLING;
        return Characteristic.CurrentHeaterCoolerState.HEATING;
    }

    _getValidTargetHeaterCoolerStates() {
        const {Characteristic} = this.hap;
        const states = [];
        if (this.autoModeValue) states.push(Characteristic.TargetHeaterCoolerState.AUTO);
        states.push(Characteristic.TargetHeaterCoolerState.HEAT);
        if (this.coolModeValue) states.push(Characteristic.TargetHeaterCoolerState.COOL);
        return states;
    }

    getTargetHeaterCoolerState() {
        return this._getTargetHeaterCoolerState(this.getStateAsync(this.dpRotationSpeed));
    }

    _getTargetHeaterCoolerState(level) {
        const {Characteristic} = this.hap;
        const value = '' + level;
        if (this.coolModeValue && value === this.coolModeValue) return Characteristic.TargetHeaterCoolerState.COOL;
        if (this.autoModeValue && value === this.autoModeValue) return Characteristic.TargetHeaterCoolerState.AUTO;
        return Characteristic.TargetHeaterCoolerState.HEAT;
    }

    setTargetHeaterCoolerState(value) {
        const {Characteristic} = this.hap;
        const currentLevel = '' + this.getStateAsync(this.dpRotationSpeed);

        let level = null;
        switch (value) {
            case Characteristic.TargetHeaterCoolerState.COOL:
                level = this.coolModeValue;
                break;
            case Characteristic.TargetHeaterCoolerState.AUTO:
                level = this.autoModeValue;
                break;
            case Characteristic.TargetHeaterCoolerState.HEAT:
                // Heating from Cool or Auto needs a heat level; otherwise keep the level the device already runs at.
                if (this._getTargetHeaterCoolerState(currentLevel) !== Characteristic.TargetHeaterCoolerState.HEAT) level = this.heatModeValue;
                break;
        }

        if (level && level !== currentLevel) return this._setActiveLevel(level);
        return this.setStateAsync(this.dpActive, true);
    }

    async setTargetThresholdTemperature(value) {
        await this.setStateAsync(this.dpDesiredTemperature, value);
        if (this.characteristicHeatingThresholdTemperature) {
            this.characteristicHeatingThresholdTemperature.updateValue(value);
        }
    }

    getTemperatureDisplayUnits() {
        return this._getTemperatureDisplayUnits(this.getStateAsync(this.dpTemperatureDisplayUnits));
    }

    _getTemperatureDisplayUnits(dp) {
        const {Characteristic} = this.hap;
        return dp === 'F' ? Characteristic.TemperatureDisplayUnits.FAHRENHEIT : Characteristic.TemperatureDisplayUnits.CELSIUS;
    }

    setTemperatureDisplayUnits(value) {
        const {Characteristic} = this.hap;
        return this.setStateAsync(this.dpTemperatureDisplayUnits, value === Characteristic.TemperatureDisplayUnits.FAHRENHEIT ? 'F' : 'C');
    }

    getRotationSpeed() {
        return this._getRotationSpeed(this.getStateAsync([this.dpActive, this.dpRotationSpeed]));
    }

    _getRotationSpeed(dps) {
        if (!dps[this.dpActive]) return 0;
        if (this._hkRotationSpeed) {
            const currntRotationSpeed = this.convertRotationSpeedFromHomeKitToTuya(this._hkRotationSpeed);
            return currntRotationSpeed === dps[this.dpRotationSpeed] ? this._hkRotationSpeed : this.convertRotationSpeedFromTuyaToHomeKit(dps[this.dpRotationSpeed]);
        }
        return this._hkRotationSpeed = this.convertRotationSpeedFromTuyaToHomeKit(dps[this.dpRotationSpeed]);
    }

    setRotationSpeed(value) {
        if (!this._canWrite()) throw this._commError();
        const {Characteristic} = this.hap;
        if (value === 0) {
            return this.setActive(Characteristic.Active.INACTIVE);
        } else if (this.fanSpeedValues) {
            return this._setFanSpeedValue(value);
        } else {
            this._hkRotationSpeed = value;
            const newSpeed = this.convertRotationSpeedFromHomeKitToTuya(value);
            const currentSpeed = this.convertRotationSpeedFromHomeKitToTuya(this.characteristicRotationSpeed.value);
            if (this.enableFlipSpeedSlider) this._hkRotationSpeed = this.convertRotationSpeedFromTuyaToHomeKit(newSpeed);

            if (newSpeed !== currentSpeed) {
                this.characteristicRotationSpeed.updateValue(this._hkRotationSpeed);
                return this._setActiveLevel(newSpeed);
            } else {
                if (this.enableFlipSpeedSlider) {
                    process.nextTick(() => { this.characteristicRotationSpeed.updateValue(this._hkRotationSpeed); });
                }
            }
        }
    }

    _setFanSpeedValue(value) {
        const level = this.convertRotationSpeedFromHomeKitToTuya(value);
        this._hkRotationSpeed = this.convertRotationSpeedFromTuyaToHomeKit(level);
        process.nextTick(() => { this.characteristicRotationSpeed.updateValue(this._hkRotationSpeed); });

        // Compare with the device rather than the slider: the slider reads 0 while the device runs a level that
        // isn't in fanSpeedValues (e.g. its Cool or Auto mode), so the slider alone can't tell whether to write.
        const dps = this.getStateAsync([this.dpActive, this.dpRotationSpeed]);
        if (dps[this.dpActive] && ('' + dps[this.dpRotationSpeed]) === level) return;
        return this._setActiveLevel(level);
    }

    convertRotationSpeedFromTuyaToHomeKit(value) {
        if (this.fanSpeedValues) {
            const index = this.fanSpeedValues.indexOf('' + value);
            return index === -1 ? 0 : Math.ceil(((index + 1) * 100) / this.fanSpeedValues.length);
        }
        // A level outside cmdLow / cmdHigh (e.g. a fan-only or auto setting) has no slider position.
        return {[this.cmdLow]: 1, [this.cmdHigh]: 100}[value] || 0;
    }

    convertRotationSpeedFromHomeKitToTuya(value) {
        if (this.fanSpeedValues) {
            const count = this.fanSpeedValues.length;
            return this.fanSpeedValues[Math.min(Math.max(Math.floor((value - 1) * count / 100), 0), count - 1)];
        }
        return value < 50 ? this.cmdLow : this.cmdHigh;
    }
}

module.exports = ConvectorAccessory;
