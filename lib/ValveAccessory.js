const BaseAccessory = require('./BaseAccessory');
const ValveRun = require('./ValveRun');

class ValveAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.FAUCET;
    }

    constructor(...props) {
        super(...props);
    }

    _registerPlatformAccessory() {
        const {Service} = this.hap;

        this.accessory.addService(Service.Valve, this.device.context.name);

        super._registerPlatformAccessory();
    }

    _registerCharacteristics(dps) {
        const {Service, Characteristic} = this.hap;
        const service = this.accessory.getService(Service.Valve);
        this._checkServiceName(service, this.device.context.name);
        this.setDuration = this.device.context.defaultDuration || 600;
        this.noTimer = this.device.context.noTimer;

        switch (this.device.context.valveType) {
            case 'IRRIGATION':
                service.getCharacteristic(Characteristic.ValveType).updateValue(1);
                break;
            case 'SHOWER_HEAD':
                service.getCharacteristic(Characteristic.ValveType).updateValue(2);
                break;
            case 'WATER_FAUCET':
                service.getCharacteristic(Characteristic.ValveType).updateValue(3);
                break;
            default:
                service.getCharacteristic(Characteristic.ValveType).updateValue(0);
                break;
        }

        this.dpPower = this._getCustomDP(this.device.context.dpPower) || '1';
        this.dpCountdown = this._getCustomDP(this.device.context.dpCountdown);

        if (this.dpCountdown && !this.noTimer) {
            this._registerNativeCountdown(service, dps);
            return;
        }

        if (this.noTimer) this._registerWithoutTimer(service, dps);
        else this._registerSoftwareTimer(service);
    }

    _registerWithoutTimer(service, dps) {
        const {Characteristic} = this.hap;

        const characteristicActive = this._showValue(service.getCharacteristic(Characteristic.Active), dps[this.dpPower], () => this.getStateAsync(this.dpPower))
            .onSet(value => this.setStateAsync(this.dpPower, value));

        const characteristicInUse = service.getCharacteristic(Characteristic.InUse)
            .onGet(() => { if (!this.device.connected) throw this._commError(); return characteristicActive.value; });

        this.device.on('change', changes => {
            if (changes.hasOwnProperty(this.dpPower) && characteristicActive.value !== changes[this.dpPower]) characteristicActive.updateValue(changes[this.dpPower]);
            if (changes.hasOwnProperty(this.dpPower) && characteristicInUse.value !== changes[this.dpPower]) characteristicInUse.setValue(changes[this.dpPower]);
        });
    }

    // Homebridge runs the timer. HomeKit only shows what the run says: reading or
    // updating a characteristic must never start or stop anything.
    _registerSoftwareTimer(service) {
        const {Characteristic} = this.hap;
        const getShown = characteristic => {
            if (!this._canRead(this.dpPower)) throw this._commError();
            return characteristic.value;
        };

        const characteristicActive = service.getCharacteristic(Characteristic.Active);
        const characteristicInUse = service.getCharacteristic(Characteristic.InUse);
        const characteristicRemaining = service.getCharacteristic(Characteristic.RemainingDuration);

        this._lastCommand = Promise.resolve();
        this.run = new ValveRun({
            device: this.device,
            dp: this.dpPower,
            log: this.log,
            label: 'the valve',
            getDuration: () => this.setDuration,
            write: () => this._writeOff(),
            show: (active, inUse, remaining) => {
                characteristicActive.updateValue(active ? 1 : 0);
                characteristicInUse.updateValue(inUse ? 1 : 0);
                characteristicRemaining.updateValue(remaining);
            }
        });

        characteristicActive
            .onGet(() => getShown(characteristicActive))
            .onSet(value => this._setActive(value));

        characteristicInUse
            .onGet(() => getShown(characteristicInUse));

        characteristicRemaining
            .onGet(() => {
                if (!this.device.connected) throw this._commError();
                return this.run.remaining;
            });

        service.getCharacteristic(Characteristic.SetDuration)
            .onGet(() => { if (!this.device.connected) throw this._commError(); return this.setDuration; })
            .on('change', (data) => {
                if (Number(data.newValue) === Number(this.setDuration)) return; // it was only read
                this.log.debug('Water Valve Time Duration Set to: ' + data.newValue / 60 + ' Minutes');
                this.setDuration = data.newValue;
                if (this.run.isRunning) this.run.restart();
            });
    }

    // One command at a time: one that is still on its way over the cloud must not
    // arrive after a newer one sent over the LAN.
    _inTurn(send) {
        const result = this._lastCommand.then(send);
        this._lastCommand = result.catch(() => {});
        return result;
    }

    _setActive(value) {
        const request = this._lastRequest = {};
        return this._inTurn(async () => {
            if (request !== this._lastRequest) return; // HomeKit has changed its mind since
            try {
                await this.setStateAsync(this.dpPower, value);
            } catch (ex) {
                if (!value && this.run.isRunning) this.run.stop(false);
                throw ex;
            }
            if (!value) {
                if (this.run.isRunning) this.run.stop(true);
            } else if (!this.run.isRunning) {
                this.run.start();
                this.run.startAnswered(true);
            }
        });
    }

    // In the type the device reports, because the cloud can be strict about it.
    _writeOff() {
        return this._inTurn(async () => {
            if (!this.run.isClosing) return false;
            const off = typeof this.device.state[this.dpPower] === 'boolean' ? false : 0;
            await this.setMultiStateLegacyAsync({[this.dpPower]: off});
            return true;
        }).catch(() => false);
    }

    // The device's own countdown data-point is the single source of truth: a run
    // started from HomeKit writes it (so the device shows it and turns off by
    // itself, even if Homebridge is down), and a countdown set from the Tuya app
    // or the device is mirrored into RemainingDuration. No software timer.
    _registerNativeCountdown(service, dps) {
        const {Characteristic} = this.hap;
        const maxDuration = this._coerceNumber(this.device.context.maxDuration, 3600);
        const clampDuration = seconds => Math.min(maxDuration, Math.max(0, Math.round(Number(seconds) || 0)));

        const savedDuration = this.accessory.context.setDuration;
        this.setDuration = clampDuration(savedDuration !== undefined ? savedDuration : this._coerceNumber(this.device.context.defaultDuration, 600));
        this.countdownEndsAt = null;

        const characteristicActive = service.getCharacteristic(Characteristic.Active);
        const characteristicInUse = service.getCharacteristic(Characteristic.InUse);
        const characteristicSetDuration = service.getCharacteristic(Characteristic.SetDuration).setProps({maxValue: maxDuration});
        const characteristicRemaining = service.getCharacteristic(Characteristic.RemainingDuration).setProps({maxValue: maxDuration});

        const remainingSeconds = () => this.countdownEndsAt ? clampDuration((this.countdownEndsAt - Date.now()) / 1000) : 0;

        const reflectState = state => {
            const isOn = !!state[this.dpPower];
            const countdown = isOn ? this._coerceNumber(state[this.dpCountdown], 0) : 0;
            this.countdownEndsAt = countdown > 0 ? Date.now() + countdown * 1000 : null;
            characteristicActive.updateValue(isOn ? 1 : 0);
            characteristicInUse.updateValue(isOn ? 1 : 0);
            characteristicRemaining.updateValue(remainingSeconds());
        };

        // Power and countdown go out in one command, so the device never runs
        // without the countdown. Legacy writes, because the countdown can equal a
        // stale reported value and setMultiStateAsync would skip it.
        const writeAndReflect = async writes => {
            await this.setMultiStateLegacyAsync(writes);
            reflectState({...this.device.state, ...writes});
        };

        characteristicActive
            .onGet(() => this._replaceMissing(characteristicActive, this.getStateAsync(this.dpPower)))
            .onSet(value => {
                if (!value) return writeAndReflect({[this.dpPower]: false});
                const writes = {[this.dpPower]: true};
                if (this.setDuration > 0) writes[this.dpCountdown] = this.setDuration;
                return writeAndReflect(writes);
            });

        characteristicInUse
            .onGet(() => { if (!this.device.connected) throw this._commError(); return characteristicActive.value; });

        // Changing the duration mid-run restarts the run with the new duration,
        // matching what the software-timer mode has always done.
        characteristicSetDuration
            .onGet(() => this.setDuration)
            .onSet(value => {
                this.setDuration = clampDuration(value);
                this.accessory.context.setDuration = this.setDuration;
                if (this.device.state[this.dpPower] && this.setDuration > 0) {
                    return writeAndReflect({[this.dpCountdown]: this.setDuration});
                }
            });

        characteristicRemaining
            .onGet(() => { if (!this.device.connected) throw this._commError(); return remainingSeconds(); });

        reflectState(dps);

        this.device.on('change', changes => {
            if (changes.hasOwnProperty(this.dpPower) || changes.hasOwnProperty(this.dpCountdown)) {
                reflectState({...this.device.state, ...changes});
            }
        });
    }
}

module.exports = ValveAccessory;
