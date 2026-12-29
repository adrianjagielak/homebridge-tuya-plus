const BaseAccessory = require('./BaseAccessory');
const {describeDp, describeDps} = require('./LogRedaction');

// Action
const GARAGE_DOOR_OPEN = 'open';
const GARAGE_DOOR_CLOSE = 'close';

// Status or state
// yes, 'openning' is not a mistake, that's the text from the Kogan opener
const GARAGE_DOOR_OPENED = 'opened';
const GARAGE_DOOR_CLOSED = 'closed';
const GARAGE_DOOR_OPENNING = 'openning';
const GARAGE_DOOR_OPENING = 'opening';
const GARAGE_DOOR_CLOSING = 'closing';

// For Daspi garage door
const GARAGE_DOOR_FULL_OPENED = 'full_opened';
const GARAGE_DOOR_FULL_CLOSED = 'full_closed';
const GARAGE_DOOR_OPEN_SOFTSTOP = 'open_softstop';
const GARAGE_DOOR_CLOSE_SOFTSTOP = 'close_softstop';
// Daspi garage door appears to have no stopped status

const GARAGE_DOOR_MANUFACTURER_KOGAN = 'Kogan';
const GARAGE_DOOR_MANUFACTURER_WOFEA = 'Wofea';
const GARAGE_DOOR_MANUFACTURER_DASPI = 'Daspi';

class GarageDoorAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.GARAGE_DOOR_OPENER;
    }

    constructor(...props) {
        super(...props);
    }

    _registerPlatformAccessory() {
        const {Service} = this.hap;

        this.accessory.addService(Service.GarageDoorOpener, this.device.context.name);

        super._registerPlatformAccessory();
    }

    _logPrefix() {
        return (this.manufacturer ? this.manufacturer + ' ' : '') + 'GarageDoor';
    }

    _alwaysLog(...args) { this.log.info(this._logPrefix(), ...args); }

    _debugLog(...args) {
        this.log.debug(this._logPrefix(), ...args);
    }

    _isKogan() {
        return this.manufacturer === GARAGE_DOOR_MANUFACTURER_KOGAN.trim();
    }

    _isWofea() {
        return this.manufacturer === GARAGE_DOOR_MANUFACTURER_WOFEA.trim();
    }

    _isDaspi() {
        return this.manufacturer === GARAGE_DOOR_MANUFACTURER_DASPI.trim();
    }

    // These values reach us as booleans or numbers from a hand-edited
    // config.json but as strings from the Homebridge UI, so 'true', 'false' and
    // numeric strings are read as what they spell.
    _configValue(value, defaultValue) {
        if (value === undefined || value === null) return defaultValue;
        if (typeof value !== 'string') return value;
        const trimmed = value.trim();
        if (trimmed === '') return defaultValue;
        if (/^true$/i.test(trimmed)) return true;
        if (/^false$/i.test(trimmed)) return false;
        if (!isNaN(Number(trimmed))) return Number(trimmed);
        return trimmed;
    }

    _registerCharacteristics(dps) {
        const {Service, Characteristic} = this.hap;
        const service = this.accessory.getService(Service.GarageDoorOpener);
        this._checkServiceName(service, this.device.context.name);

        const manufacturerRaw = this.device.context.manufacturer || '';

        if (manufacturerRaw.trim().toLowerCase() === GARAGE_DOOR_MANUFACTURER_KOGAN.trim().toLowerCase()) {
            this.manufacturer = GARAGE_DOOR_MANUFACTURER_KOGAN.trim();
        } else if (manufacturerRaw.trim().toLowerCase() === GARAGE_DOOR_MANUFACTURER_WOFEA.trim().toLowerCase()) {
            this.manufacturer = manufacturerRaw.trim();
        } else if (manufacturerRaw.trim().toLowerCase() === GARAGE_DOOR_MANUFACTURER_DASPI.trim().toLowerCase()) {
            this.manufacturer = GARAGE_DOOR_MANUFACTURER_DASPI.trim();
        } else {
            this.manufacturer = manufacturerRaw.trim();
        }

        // Status and action values for generic doors, for openers that don't
        // use true/false (e.g. 1/0, or a pulse relay that takes true for both).
        this.valOpen = this._configValue(this.device.context.statusOpen, true);
        this.valClosed = this._configValue(this.device.context.statusClosed, false);
        this.actionOpen = this._configValue(this.device.context.openActionValue, true);
        this.actionClosed = this._configValue(this.device.context.closedActionValue, false);

        if (this._isKogan()) {
            this._debugLog('_registerCharacteristics setting dpAction and dpStatus for ' + GARAGE_DOOR_MANUFACTURER_KOGAN + ' garage door');
            this.dpAction = this._getCustomDP(this.device.context.dpAction) || '101';
            this.dpStatus = this._getCustomDP(this.device.context.dpStatus) || '102';
        } else if (this._isWofea()) {
            this._debugLog('_registerCharacteristics setting dpAction and dpStatus for ' + GARAGE_DOOR_MANUFACTURER_WOFEA + ' garage door');
            this.dpAction = this._getCustomDP(this.device.context.dpAction) || '1';
            this.dpStatus = this._getCustomDP(this.device.context.dpStatus) || '101';
        } else if (this._isDaspi()) {
            this._debugLog('_registerCharacteristics setting dpAction and dpStatus for ' + GARAGE_DOOR_MANUFACTURER_DASPI + ' garage door');
            this.dpAction = this._getCustomDP(this.device.context.dpAction) || '1';
            this.dpStatus = this._getCustomDP(this.device.context.dpStatus) || '7';
        } else {
            this._debugLog('_registerCharacteristics setting dpAction and dpStatus for generic door');
            this.dpAction = this._getCustomDP(this.device.context.dpAction) || '1';
            this.dpStatus = this._getCustomDP(this.device.context.dpStatus) || this._getCustomDP(this.device.context.dpOpenClose) || '2';
        }

        this.currentOpen = Characteristic.CurrentDoorState.OPEN;
        this.currentOpening = Characteristic.CurrentDoorState.OPENING;
        this.currentClosing = Characteristic.CurrentDoorState.CLOSING;
        this.currentClosed = Characteristic.CurrentDoorState.CLOSED;
        this.currentStopped = Characteristic.CurrentDoorState.STOPPED;
        this.targetOpen = Characteristic.TargetDoorState.OPEN;
        this.targetClosed = Characteristic.TargetDoorState.CLOSED;
        if (this.device.context.flipState) {
            this.currentOpen = Characteristic.CurrentDoorState.CLOSED;
            this.currentOpening = Characteristic.CurrentDoorState.CLOSING;
            this.currentClosing = Characteristic.CurrentDoorState.OPENING;
            this.currentClosed = Characteristic.CurrentDoorState.OPEN;
            this.targetOpen = Characteristic.TargetDoorState.CLOSED;
            this.targetClosed = Characteristic.TargetDoorState.OPEN;
        }

        const characteristicTargetDoorState = this._showValue(service.getCharacteristic(Characteristic.TargetDoorState),
            this._getTargetDoorState(dps[this.dpStatus]), () => this.getTargetDoorState())
            .onSet(value => this.setTargetDoorState(value));

        const characteristicCurrentDoorState = this._showValue(service.getCharacteristic(Characteristic.CurrentDoorState),
            this._getCurrentDoorState(dps[this.dpStatus]), () => this.getCurrentDoorState());

        this.device.on('change', changes => {
            this._debugLog('changed:' + describeDps(changes, this.device));

            if (changes.hasOwnProperty(this.dpStatus)) {
                const newCurrentDoorState = this._getCurrentDoorState(changes[this.dpStatus]);
                this._debugLog('on change new and old CurrentDoorState ' + newCurrentDoorState + ' ' + characteristicCurrentDoorState.value);
                this._debugLog('on change old characteristicTargetDoorState ' + characteristicTargetDoorState.value);

                if (newCurrentDoorState == this.currentOpen && characteristicTargetDoorState.value !== this.targetOpen)
                    characteristicTargetDoorState.updateValue(this.targetOpen);

                if (newCurrentDoorState == this.currentClosed && characteristicTargetDoorState.value !== this.targetClosed)
                    characteristicTargetDoorState.updateValue(this.targetClosed);

                if (newCurrentDoorState !== undefined && characteristicCurrentDoorState.value !== newCurrentDoorState)
                    characteristicCurrentDoorState.updateValue(newCurrentDoorState);
            }
        });
    }

    getTargetDoorState() {
        const dp = this.getStateAsync(this.dpStatus);
        this._debugLog('getTargetDoorState dp ' + describeDp(dp, this.dpStatus, this.device));
        return this._getTargetDoorState(dp);
    }

    _getTargetDoorState(dp) {
        this._debugLog('_getTargetDoorState dp ' + describeDp(dp, this.dpStatus, this.device));

        if (this._isKogan()) {
            switch (dp) {
                case GARAGE_DOOR_OPENED:
                case GARAGE_DOOR_OPENNING:
                case GARAGE_DOOR_OPENING:
                    return this.targetOpen;

                case GARAGE_DOOR_CLOSED:
                case GARAGE_DOOR_CLOSING:
                    return this.targetClosed;

                default:
                    this._alwaysLog('_getTargetDoorState UNKNOWN STATE ' + describeDp(dp, this.dpStatus, this.device));
            }
        } else if (this._isDaspi()) {
            switch (String(dp).toLowerCase()) {
                case GARAGE_DOOR_OPEN:
                case GARAGE_DOOR_OPENING:
                case GARAGE_DOOR_OPEN_SOFTSTOP:
                case GARAGE_DOOR_FULL_OPENED:
                    return this.targetOpen;

                case GARAGE_DOOR_CLOSE:
                case GARAGE_DOOR_CLOSING:
                case GARAGE_DOOR_CLOSE_SOFTSTOP:
                case GARAGE_DOOR_FULL_CLOSED:
                    return this.targetClosed;

                default:
                    this._alwaysLog('_getTargetDoorState UNKNOWN STATE ' + describeDp(dp, this.dpStatus, this.device));
            }
        } else {
            // Generic garage door
            // Use loose equality (==) to handle config values like 1/0 vs boolean true/false
            if (dp == this.valOpen) {
                return this.targetOpen;
            } else if (dp == this.valClosed) {
                return this.targetClosed;
            } else {
                this._alwaysLog('_getTargetDoorState UNKNOWN STATE ' + describeDp(dp, this.dpStatus, this.device));
            }
        }
    }

    setTargetDoorState(value) {
        this._debugLog('setTargetDoorState value ' + value + ' targetOpen ' + this.targetOpen + ' targetClosed ' + this.targetClosed);
        let newValue = GARAGE_DOOR_CLOSE;

        if (this._isKogan() || this._isDaspi()) {
            // Daspi expects capitalized command strings ('Open'/'Close'); Kogan uses lowercase.
            switch (value) {
                case this.targetOpen:
                    newValue = this._isDaspi() ? 'Open' : GARAGE_DOOR_OPEN;
                    break;
                case this.targetClosed:
                    newValue = this._isDaspi() ? 'Close' : GARAGE_DOOR_CLOSE;
                    break;
                default:
                    this._alwaysLog('setTargetDoorState UNKNOWN STATE ' + JSON.stringify(value));
            }
        } else {
            switch (value) {
                case this.targetOpen:
                    newValue = this.actionOpen;
                    break;
                case this.targetClosed:
                    newValue = this.actionClosed;
                    break;
                default:
                    this._alwaysLog('setTargetDoorState UNKNOWN STATE ' + JSON.stringify(value));
            }
        }

        if (typeof this.device.state[this.dpAction] === 'boolean') {
            newValue = this._coerceBoolean(newValue);
        }

        // setStateAsync drops a write whose value the action DP already holds.
        // Openers that pulse the action DP, or leave it set after a remote or
        // keypad press, then never got the command while HomeKit showed success
        // (iRayanKhan/homebridge-tuya#452). Send it regardless whenever the door
        // isn't already where HomeKit wants it; a repeat for a door that is
        // already there stays a no-op so a pulse relay can't reverse it.
        const currentDoorState = this._getCurrentDoorState(this.device.state[this.dpStatus]);
        const alreadyThere = value === this.targetOpen
            ? currentDoorState === this.currentOpen
            : currentDoorState === this.currentClosed;
        if (!alreadyThere) return this.setMultiStateLegacyAsync({[this.dpAction]: newValue});

        return this.setStateAsync(this.dpAction, newValue);
    }

    getCurrentDoorState() {
        const dpStatusValue = this.getStateAsync(this.dpStatus);
        return this._getCurrentDoorState(dpStatusValue);
    }

    _getCurrentDoorState(dpStatusValue) {
        this._debugLog('_getCurrentDoorState dpStatusValue ' + describeDp(dpStatusValue, this.dpStatus, this.device));

        if (this._isKogan()) {
            switch (dpStatusValue) {
                case GARAGE_DOOR_OPENED:
                    return this.currentOpen;
                case GARAGE_DOOR_OPENNING:
                case GARAGE_DOOR_OPENING:
                    return this.currentOpening;
                case GARAGE_DOOR_CLOSING:
                    return this.currentClosing;
                case GARAGE_DOOR_CLOSED:
                    return this.currentClosed;
                default:
                    this._alwaysLog('_getCurrentDoorState UNKNOWN STATUS ' + describeDp(dpStatusValue, this.dpStatus, this.device));
            }
        } else if (this._isDaspi()) {
            switch (String(dpStatusValue).toLowerCase()) {
                case GARAGE_DOOR_FULL_OPENED:
                    return this.currentOpen;

                case GARAGE_DOOR_OPEN_SOFTSTOP:
                case GARAGE_DOOR_OPENING:
                    return this.currentOpening;

                case GARAGE_DOOR_CLOSE_SOFTSTOP:
                case GARAGE_DOOR_CLOSING:
                    return this.currentClosing;

                case GARAGE_DOOR_FULL_CLOSED:
                    return this.currentClosed;

                default:
                    this._alwaysLog('_getCurrentDoorState UNKNOWN STATUS ' + describeDp(dpStatusValue, this.dpStatus, this.device));
            }
        } else {
            // Generic garage door
            // Use loose equality (==) to handle config values like 1/0 vs boolean true/false
            if (dpStatusValue == this.valOpen) {
                return this.currentOpen;
            } else if (dpStatusValue == this.valClosed) {
                return this.currentClosed;
            } else {
                this._alwaysLog('_getCurrentDoorState UNKNOWN STATUS ' + describeDp(dpStatusValue, this.dpStatus, this.device));
            }
        }
    }
}

module.exports = GarageDoorAccessory;
