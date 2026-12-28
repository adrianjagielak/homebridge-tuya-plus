const fs = require('fs');
const path = require('path');
const JSON5 = require('json5');
const BaseAccessory = require('./BaseAccessory');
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
class IRAirConditionerAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.AIR_CONDITIONER;
    }

    _registerPlatformAccessory() {
        const {Service} = this.hap;
        this.accessory.addService(Service.HeaterCooler, this.device.context.name);
        super._registerPlatformAccessory();
    }

    _registerCharacteristics(dps) {
        const {Service, Characteristic} = this.hap;
        const context = this.device.context;

        try {
            this.codes = this._createCodeSource(context);
        } catch (ex) {
            this.log.error(`${context.name}: ${ex.message}; the air conditioner is disabled.`);
            return;
        }
        this.hvacModes = HVAC_MODES.filter(mode => this.codes.modes.includes(mode)
            && !(mode === 'auto' && this._coerceBoolean(context.noAuto, false))
            && !(mode === 'heat' && this._coerceBoolean(context.noHeat, false)));
        if (!this.hvacModes.length) {
            this.log.error(`${context.name}: the IR codes need at least one of cool, heat or auto; the air conditioner is disabled.`);
            return;
        }

        this.dpIrSend = this._getCustomDP(context.dpIrSend) || '201';
        this.dpTemperature = this._getCustomDP(context.dpCurrentTemperature) || '101';
        this.dpHumidity = this._getCustomDP(context.dpCurrentHumidity) || '102';
        this.temperatureDivisor = this._coerceNumber(context.currentTemperatureDivisor, 10) || 1;
        this.minTemp = Math.max(this.codes.minTemp, this._coerceNumber(context.minTemperature, this.codes.minTemp));
        this.maxTemp = Math.min(this.codes.maxTemp, this._coerceNumber(context.maxTemperature, this.codes.maxTemp));
        if (this.maxTemp <= this.minTemp) [this.minTemp, this.maxTemp] = [this.codes.minTemp, this.codes.maxTemp];

        this.accessory.context.irState = this.codes.normalizeState({
            mode: 'cool', temp: Math.min(Math.max(24, this.minTemp), this.maxTemp), ...this.accessory.context.irState
        });
        if (!this.hvacModes.includes(this.accessory.context.irHvacMode)) {
            const {mode} = this.accessory.context.irState;
            this.accessory.context.irHvacMode = this.hvacModes.includes(mode) ? mode : (this.hvacModes.includes('cool') ? 'cool' : this.hvacModes[0]);
        }

        const useFanMode = this.codes.modes.includes('fan') && !this._coerceBoolean(context.noFanMode, false);
        const useDryMode = this.codes.modes.includes('dry') && !this._coerceBoolean(context.noDryMode, false);
        const useHumiditySensor = !useDryMode && !this._coerceBoolean(context.noHumidity, false);

        this._characteristics = [];
        const watch = (characteristic, get) => {
            this._characteristics.push([characteristic, get]);
            return characteristic.updateValue(get()).onGet(get);
        };

        // --- Heater/cooler: auto, heat, cool ---
        const service = this.accessory.getService(Service.HeaterCooler);
        this._checkServiceName(service, context.name);

        watch(service.getCharacteristic(Characteristic.Active), () => this._getHvacActive())
            .onSet(value => this._setModeActive(this.accessory.context.irHvacMode, value === Characteristic.Active.ACTIVE));

        watch(service.getCharacteristic(Characteristic.CurrentHeaterCoolerState), () => this._getCurrentHeaterCoolerState());

        const modeByTarget = {
            [Characteristic.TargetHeaterCoolerState.AUTO]: 'auto',
            [Characteristic.TargetHeaterCoolerState.HEAT]: 'heat',
            [Characteristic.TargetHeaterCoolerState.COOL]: 'cool'
        };
        const targetByMode = {auto: Characteristic.TargetHeaterCoolerState.AUTO, heat: Characteristic.TargetHeaterCoolerState.HEAT, cool: Characteristic.TargetHeaterCoolerState.COOL};
        const validTargets = this.hvacModes.map(mode => targetByMode[mode]);
        watch(service.getCharacteristic(Characteristic.TargetHeaterCoolerState).setProps({validValues: validTargets}),
            () => this._getTargetHeaterCoolerState())
            .onSet(value => this._setHvacMode(this.hvacModes.includes(modeByTarget[value]) ? modeByTarget[value] : this.hvacModes[0]));

        const characteristicCurrentTemperature = service.getCharacteristic(Characteristic.CurrentTemperature)
            .updateValue(this._getCurrentTemperature(dps))
            .onGet(() => this._getCurrentTemperature(this.device.state));

        // One setpoint on the AC, shown through both thresholds.
        const thresholds = [Characteristic.CoolingThresholdTemperature];
        if (validTargets.includes(Characteristic.TargetHeaterCoolerState.HEAT)) thresholds.push(Characteristic.HeatingThresholdTemperature);
        else this._removeCharacteristic(service, Characteristic.HeatingThresholdTemperature);
        thresholds.forEach(type => watch(
            service.getCharacteristic(type).setProps({minValue: this.minTemp, maxValue: this.maxTemp, minStep: 1}),
            () => this.accessory.context.irState.temp
        ).onSet(value => this._set({temp: Math.min(Math.max(value, this.minTemp), this.maxTemp)})));

        this._registerRotationSpeed(service, watch);

        // --- Fan-only mode ---
        const fanService = this._reconcileService(Service.Fan, context.name + ' Fan', useFanMode);
        if (fanService) {
            watch(fanService.getCharacteristic(Characteristic.On), () => this._isMode('fan'))
                .onSet(value => this._setModeActive('fan', !!value));
            this._registerRotationSpeed(fanService, watch);
        }

        // --- Dry mode, with the blaster's humidity reading ---
        let characteristicHumidity = null;
        const dryService = this._reconcileService(Service.HumidifierDehumidifier, context.name + ' Dry', useDryMode);
        if (dryService) {
            const {CurrentHumidifierDehumidifierState, TargetHumidifierDehumidifierState} = Characteristic;
            watch(dryService.getCharacteristic(Characteristic.Active),
                () => this._isMode('dry') ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE)
                .onSet(value => this._setModeActive('dry', value === Characteristic.Active.ACTIVE));
            watch(dryService.getCharacteristic(CurrentHumidifierDehumidifierState),
                () => this._isMode('dry') ? CurrentHumidifierDehumidifierState.DEHUMIDIFYING : CurrentHumidifierDehumidifierState.INACTIVE);
            dryService.getCharacteristic(TargetHumidifierDehumidifierState)
                .setProps({validValues: [TargetHumidifierDehumidifierState.DEHUMIDIFIER]})
                .updateValue(TargetHumidifierDehumidifierState.DEHUMIDIFIER)
                .onGet(() => TargetHumidifierDehumidifierState.DEHUMIDIFIER)
                .onSet(() => {});
            characteristicHumidity = dryService.getCharacteristic(Characteristic.CurrentRelativeHumidity);
        }

        const humidityService = this._reconcileService(Service.HumiditySensor, context.name + ' Humidity', useHumiditySensor);
        if (humidityService) characteristicHumidity = humidityService.getCharacteristic(Characteristic.CurrentRelativeHumidity);
        if (characteristicHumidity) {
            characteristicHumidity.updateValue(this._getHumidity(dps)).onGet(() => this._getHumidity(this.device.state));
        }

        this.device.on('change', changes => {
            if (changes.hasOwnProperty(this.dpTemperature)) {
                characteristicCurrentTemperature.updateValue(this._getCurrentTemperature(this.device.state));
            }
            if (characteristicHumidity && changes.hasOwnProperty(this.dpHumidity)) {
                characteristicHumidity.updateValue(this._getHumidity(this.device.state));
            }
        });
    }

    // Add or remove an optional service so a config change takes effect on an
    // existing accessory; returns the service when it's wanted.
    _reconcileService(type, name, wanted) {
        let service = this.accessory.getService(type);
        if (!wanted) {
            if (service) this.accessory.removeService(service);
            return null;
        }
        if (!service) service = this.accessory.addService(type, name);
        this._checkServiceName(service, name);
        return service;
    }

    _registerRotationSpeed(service, watch) {
        const {Characteristic} = this.hap;
        const fanSpeeds = this.codes.fanSpeeds;
        if (!fanSpeeds.length) return this._removeCharacteristic(service, Characteristic.RotationSpeed);
        const fanStep = 100 / fanSpeeds.length;
        watch(service.getCharacteristic(Characteristic.RotationSpeed).setProps({minValue: 0, maxValue: 100, minStep: fanStep}),
            () => this._getRotationSpeed())
            .onSet(value => {
                // HomeKit sends 0 when the AC is switched off from the fan slider.
                if (value <= 0) return;
                const index = Math.min(fanSpeeds.length, Math.max(1, Math.round(value / fanStep))) - 1;
                return this._set({fan: fanSpeeds[index]});
            });
    }

    // Where the AC's IR codes come from: a table learned from its remote, inline
    // as irCodes or in a JSON file named by irCodesFile (relative paths are
    // taken from the Homebridge storage directory, next to config.json).
    _createCodeSource(context) {
        let table = context.irCodes;
        if (context.irCodesFile) {
            const user = this.platform.api && this.platform.api.user;
            const file = path.resolve(user ? user.storagePath() : process.cwd(), String(context.irCodesFile));
            try {
                table = JSON5.parse(fs.readFileSync(file, 'utf8'));
            } catch (ex) {
                throw new Error(`can't read the IR codes in ${file} (${ex.code || ex.message})`);
            }
        }
        if (!table) throw new Error('set irCodes or irCodesFile to the codes learned from the remote');
        return new IrCodeTable(table);
    }

    _isMode(mode) {
        const {power, mode: current} = this.accessory.context.irState;
        return power && current === mode;
    }

    _getHvacActive() {
        const {Characteristic} = this.hap;
        const {power, mode} = this.accessory.context.irState;
        return power && HVAC_MODES.includes(mode) ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE;
    }

    _getCurrentHeaterCoolerState() {
        const {CurrentHeaterCoolerState} = this.hap.Characteristic;
        if (this._getHvacActive() !== this.hap.Characteristic.Active.ACTIVE) return CurrentHeaterCoolerState.INACTIVE;
        const {mode} = this.accessory.context.irState;
        if (mode === 'cool') return CurrentHeaterCoolerState.COOLING;
        if (mode === 'heat') return CurrentHeaterCoolerState.HEATING;
        return CurrentHeaterCoolerState.IDLE;
    }

    _getTargetHeaterCoolerState() {
        const {TargetHeaterCoolerState} = this.hap.Characteristic;
        const mode = this.accessory.context.irHvacMode;
        if (mode === 'auto') return TargetHeaterCoolerState.AUTO;
        if (mode === 'heat') return TargetHeaterCoolerState.HEAT;
        return TargetHeaterCoolerState.COOL;
    }

    _getRotationSpeed() {
        const fanSpeeds = this.codes.fanSpeeds;
        const index = fanSpeeds.indexOf(this.accessory.context.irState.fan);
        return Math.round((index + 1) * 10000 / fanSpeeds.length) / 100;
    }

    _getCurrentTemperature(state) {
        const value = Number(state[this.dpTemperature]);
        if (!Number.isFinite(value)) return this.accessory.context.irState.temp;
        return Math.round(value / this.temperatureDivisor * 10) / 10;
    }

    _getHumidity(state) {
        const value = Number(state[this.dpHumidity]);
        return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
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
        if (!this.device.connected) throw this._commError();
    }

    // Picking auto/heat/cool is remembered even while the AC is off or in
    // another mode, and applied right away while it's running one of them.
    _setHvacMode(mode) {
        this.accessory.context.irHvacMode = mode;
        const {power, mode: current} = this.accessory.context.irState;
        if (power && HVAC_MODES.includes(current)) return this._set({mode});
        if (!this.device.connected) throw this._commError();
        this._refresh();
    }

    // Update the assumed state and schedule one IR frame carrying all of it.
    _set(changes) {
        if (!this.device.connected) throw this._commError();
        this.accessory.context.irState = this.codes.normalizeState({...this.accessory.context.irState, ...changes});
        if (HVAC_MODES.includes(this.accessory.context.irState.mode)) this.accessory.context.irHvacMode = this.accessory.context.irState.mode;
        this._refresh();
        if (this._sendTimer) clearTimeout(this._sendTimer);
        this._sendTimer = setTimeout(() => this._sendState(), SEND_DEBOUNCE_MS);
    }

    // Keep every service in step with the assumed state, so the tiles that
    // share the AC flip together.
    _refresh() {
        (this._characteristics || []).forEach(([characteristic, get]) => characteristic.updateValue(get()));
    }

    _sendState() {
        this._sendTimer = null;
        const state = this.accessory.context.irState;
        this.log.debug(`${this.device.context.name}: sending IR ${JSON.stringify(state)}`);
        // The legacy write always sends: the blaster echoes ir_send back into
        // the device state, so a repeated command would otherwise be skipped.
        this.setMultiStateLegacyAsync({[this.dpIrSend]: this.codes.irSendCommand(state)})
            .catch(() => this.log.warn(`${this.device.context.name}: the IR command didn't reach the blaster.`));
    }
}

module.exports = IRAirConditionerAccessory;
