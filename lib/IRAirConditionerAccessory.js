const fs = require('fs');
const path = require('path');
const JSON5 = require('json5');
const IRBlasterAccessory = require('./IRBlasterAccessory');
const IrCodeTable = require('./IrCodeTable');

// HomeKit often sets Active, mode and temperature in one burst; coalesce them
// into a single IR frame (each frame carries the whole state anyway).
const SEND_DEBOUNCE_MS = 250;
const HVAC_MODES = ['auto', 'heat', 'cool'];

/*
 * An air conditioner driven by a Tuya Wi-Fi IR blaster (category wnykq, e.g.
 * the S06/S09 hubs), plus the blaster's own temperature/humidity sensor.
 *
 * HomeKit's HeaterCooler only knows auto/heat/cool, so the AC's other modes get
 * their own services: a Fan for fan-only and a HumidifierDehumidifier for dry
 * (which also carries the humidity reading). They are mutually exclusive views
 * of one AC: switching one on selects its mode, switching the active one off
 * powers the AC off.
 *
 * The IR codes come from a table learned from the AC's remote (see
 * IrCodeTable and the tuya-lan-ir-learn CLI). The modes, fan speeds and
 * temperature range offered in HomeKit are the ones the table covers.
 *
 * IR is one-way, so the AC's state is assumed: whatever HomeKit last asked for,
 * kept in the accessory context so it survives restarts. Using the physical
 * remote makes HomeKit's view drift until the next change from HomeKit.
 */
class IRAirConditionerAccessory extends IRBlasterAccessory {
    static getCategory(Categories) {
        return Categories.AIR_CONDITIONER;
    }

    _getMainServiceType() {
        return this.hap.Service.HeaterCooler;
    }

    _registerCharacteristics() {
        const {Service} = this.hap;
        const name = this.device.context.name;
        const isHidden = option => this._coerceBoolean(option);

        this.dpIrSend = this._getCustomDP(this.device.context.dpIrSend) || '201';
        this.codes = this._readCodes();
        this.hvacModes = HVAC_MODES.filter(mode => this.codes.modes.includes(mode)
            && !(mode === 'auto' && isHidden(this.device.context.noAuto))
            && !(mode === 'heat' && isHidden(this.device.context.noHeat)));
        if (!this.hvacModes.length) throw new Error('its IR codes need at least one of cool, heat or auto that isn\'t hidden');

        const useFanMode = this.codes.modes.includes('fan') && !isHidden(this.device.context.noFanMode);
        const useDryMode = this.codes.modes.includes('dry') && !isHidden(this.device.context.noDryMode);
        this.modes = [...this.hvacModes, ...(useFanMode ? ['fan'] : []), ...(useDryMode ? ['dry'] : [])];
        this._setTemperatureRange();
        this._restoreState();

        this._assumedCharacteristics = [];
        this._registerHeaterCooler();

        const fanService = this._reconcileService(Service.Fan, name + ' Fan', useFanMode);
        if (fanService) this._registerFanMode(fanService);

        const dryService = this._reconcileService(Service.HumidifierDehumidifier, name + ' Dry', useDryMode);
        if (dryService) this._registerDryMode(dryService);

        const useHumiditySensor = !useDryMode && !isHidden(this.device.context.noHumidity);
        const humidityService = this._reconcileService(Service.HumiditySensor, name + ' Humidity', useHumiditySensor);
        if (humidityService) this._bindHumidity(humidityService);
    }

    _registerHeaterCooler() {
        const {Service, Characteristic} = this.hap;
        const {Active, TargetHeaterCoolerState} = Characteristic;
        const service = this.accessory.getService(Service.HeaterCooler);
        this._checkServiceName(service, this.device.context.name);

        this._bindAssumed(service.getCharacteristic(Active), () => this._getHvacActive())
            .onSet(value => this._setModeActive(this.accessory.context.irHvacMode, value === Active.ACTIVE));

        this._bindAssumed(service.getCharacteristic(Characteristic.CurrentHeaterCoolerState), () => this._getCurrentHeaterCoolerState());

        const targetByMode = {auto: TargetHeaterCoolerState.AUTO, heat: TargetHeaterCoolerState.HEAT, cool: TargetHeaterCoolerState.COOL};
        this._bindAssumed(
            service.getCharacteristic(TargetHeaterCoolerState).setProps({validValues: this.hvacModes.map(mode => targetByMode[mode])}),
            () => targetByMode[this.accessory.context.irHvacMode]
        ).onSet(value => this._setHvacMode(this.hvacModes.find(mode => targetByMode[mode] === value) || this.hvacModes[0]));

        this._bindTemperature(service);

        // One setpoint on the AC, shown through both thresholds.
        const thresholds = [Characteristic.CoolingThresholdTemperature];
        if (this.hvacModes.includes('heat')) thresholds.push(Characteristic.HeatingThresholdTemperature);
        else this._removeCharacteristic(service, Characteristic.HeatingThresholdTemperature);
        thresholds.forEach(type => this._bindAssumed(
            service.getCharacteristic(type).setProps({minValue: this.minTemp, maxValue: this.maxTemp, minStep: 1}),
            () => this.accessory.context.irState.temp
        ).onSet(value => this._set({temp: value})));

        this._registerRotationSpeed(service);
    }

    _registerFanMode(service) {
        const {Characteristic} = this.hap;
        this._bindAssumed(service.getCharacteristic(Characteristic.On), () => this._isMode('fan'))
            .onSet(value => this._setModeActive('fan', !!value));
        this._registerRotationSpeed(service);
    }

    _registerDryMode(service) {
        const {Active, CurrentHumidifierDehumidifierState, TargetHumidifierDehumidifierState} = this.hap.Characteristic;
        this._bindAssumed(service.getCharacteristic(Active), () => this._isMode('dry') ? Active.ACTIVE : Active.INACTIVE)
            .onSet(value => this._setModeActive('dry', value === Active.ACTIVE));
        this._bindAssumed(service.getCharacteristic(CurrentHumidifierDehumidifierState),
            () => this._isMode('dry') ? CurrentHumidifierDehumidifierState.DEHUMIDIFYING : CurrentHumidifierDehumidifierState.INACTIVE);
        this._bindAssumed(
            service.getCharacteristic(TargetHumidifierDehumidifierState).setProps({validValues: [TargetHumidifierDehumidifierState.DEHUMIDIFIER]}),
            () => TargetHumidifierDehumidifierState.DEHUMIDIFIER
        );
        this._bindHumidity(service);
    }

    _registerRotationSpeed(service) {
        const {Characteristic} = this.hap;
        const fanSpeeds = this.codes.fanSpeeds;
        if (!fanSpeeds.length) return this._removeCharacteristic(service, Characteristic.RotationSpeed);
        const fanStep = 100 / fanSpeeds.length;
        this._bindAssumed(
            service.getCharacteristic(Characteristic.RotationSpeed).setProps({minValue: 0, maxValue: 100, minStep: fanStep}),
            () => this._getRotationSpeed()
        ).onSet(value => {
            if (!this._canWrite()) throw this._commError();
            // HomeKit sends 0 when the AC is switched off from the fan slider.
            if (value <= 0) return;
            const index = Math.min(fanSpeeds.length, Math.max(1, Math.round(value / fanStep))) - 1;
            this._set({fan: fanSpeeds[index]});
        });
    }

    // A characteristic that shows the assumed state. It's known even while the
    // blaster is unreachable, but nothing can be controlled then, so reads
    // answer "No Response" like the writes do.
    _bindAssumed(characteristic, get) {
        this._assumedCharacteristics.push([characteristic, get]);
        return characteristic.updateValue(get()).onGet(() => {
            if (!this.device.connected) throw this._commError();
            return get();
        });
    }

    // Keep every service in step with the assumed state, so the tiles that
    // share the AC flip together.
    _refresh() {
        this._assumedCharacteristics.forEach(([characteristic, get]) => characteristic.updateValue(get()));
    }

    // The codes are kept out of config.json: there can be hundreds, and saving
    // the settings form in the Homebridge UI would delete them from there.
    _readCodes() {
        const irCodesFile = this.device.context.irCodesFile;
        if (!irCodesFile) throw new Error('irCodesFile isn\'t set; learn the remote with tuya-lan-ir-learn first');
        const file = path.resolve(this.platform.api.user.storagePath(), String(irCodesFile).trim());
        let table;
        try {
            table = JSON5.parse(fs.readFileSync(file, 'utf8'));
        } catch (ex) {
            throw new Error(`can't read the IR codes in ${file} (${ex.code || ex.message})`);
        }
        return new IrCodeTable(table);
    }

    // The learned range, narrowed by the settings unless they leave nothing.
    _setTemperatureRange() {
        const {minTemp, maxTemp} = this.codes;
        this.minTemp = Math.max(minTemp, this._coerceNumber(this.device.context.minTemperature, minTemp));
        this.maxTemp = Math.min(maxTemp, this._coerceNumber(this.device.context.maxTemperature, maxTemp));
        if (this.maxTemp < this.minTemp) Object.assign(this, {minTemp, maxTemp});
    }

    _restoreState() {
        const {context} = this.accessory;
        context.irState = this._normalizeState({...context.irState});
        // A mode hidden since the last start has no service left to switch it
        // off with, so the AC counts as off: an off is then always sent.
        if (!this.modes.includes(context.irState.mode)) {
            Object.assign(context.irState, {power: false, mode: this.hvacModes.includes('cool') ? 'cool' : this.hvacModes[0]});
        }
        if (this.hvacModes.includes(context.irState.mode)) context.irHvacMode = context.irState.mode;
        else if (!this.hvacModes.includes(context.irHvacMode)) context.irHvacMode = this.hvacModes.includes('cool') ? 'cool' : this.hvacModes[0];
    }

    _normalizeState(state) {
        const normalized = this.codes.normalizeState(state);
        return {...normalized, temp: Math.min(Math.max(normalized.temp, this.minTemp), this.maxTemp)};
    }

    _isMode(mode) {
        const {power, mode: current} = this.accessory.context.irState;
        return power && current === mode;
    }

    _getHvacActive() {
        const {Active} = this.hap.Characteristic;
        return HVAC_MODES.some(mode => this._isMode(mode)) ? Active.ACTIVE : Active.INACTIVE;
    }

    _getCurrentHeaterCoolerState() {
        const {Active, CurrentHeaterCoolerState} = this.hap.Characteristic;
        if (this._getHvacActive() !== Active.ACTIVE) return CurrentHeaterCoolerState.INACTIVE;
        if (this._isMode('cool')) return CurrentHeaterCoolerState.COOLING;
        if (this._isMode('heat')) return CurrentHeaterCoolerState.HEATING;
        return CurrentHeaterCoolerState.IDLE;
    }

    _getRotationSpeed() {
        const fanSpeeds = this.codes.fanSpeeds;
        const index = fanSpeeds.indexOf(this.accessory.context.irState.fan);
        return Math.round((index + 1) * 10000 / fanSpeeds.length) / 100;
    }

    // Switching a mode's service on selects that mode; switching the active
    // mode's service off powers the AC off. Turning off a service whose mode
    // isn't active (HomeKit does this for the other tiles) leaves a running AC
    // alone. While the AC is believed to be off, an off is sent anyway: the
    // remote may have switched it on, which HomeKit can't know, and "turn off
    // the AC" must still reach it.
    _setModeActive(mode, on) {
        if (on) return this._set({power: true, mode});
        if (this._isMode(mode) || !this.accessory.context.irState.power) return this._set({power: false});
        if (!this._canWrite()) throw this._commError();
    }

    // Picking auto/heat/cool is remembered even while the AC is off or in
    // another mode, and applied right away while it's running one of them.
    _setHvacMode(mode) {
        if (!this._canWrite()) throw this._commError();
        if (HVAC_MODES.some(current => this._isMode(current))) return this._set({mode});
        this.accessory.context.irHvacMode = mode;
        this._refresh();
    }

    // Update the assumed state and schedule one IR frame carrying all of it.
    _set(changes) {
        if (!this._canWrite()) throw this._commError();
        const {context} = this.accessory;
        context.irState = this._normalizeState({...context.irState, ...changes});
        if (this.hvacModes.includes(context.irState.mode)) context.irHvacMode = context.irState.mode;
        this._refresh();

        // A new temperature or fan speed waits until the AC is switched on.
        // All there is to send for an AC that's off is the off code, and that
        // would stop one that was started with its own remote.
        if (!context.irState.power && !('power' in changes)) return;
        clearTimeout(this._sendTimer);
        this._sendTimer = setTimeout(() => this._sendState(), SEND_DEBOUNCE_MS);
    }

    _sendState() {
        const state = this.accessory.context.irState;
        this.log.debug(`${this.device.context.name}: sending IR ${JSON.stringify(state)}`);
        // The legacy write always sends: the blaster echoes ir_send back into
        // the device state, so a repeated command would otherwise be skipped.
        this.setMultiStateLegacyAsync({[this.dpIrSend]: this.codes.irSendCommand(state)})
            .catch(() => this.log.warn(`${this.device.context.name}: the IR command didn't reach the blaster.`));
    }
}

module.exports = IRAirConditionerAccessory;
