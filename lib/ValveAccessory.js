const BaseAccessory = require('./BaseAccessory');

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
        this.lastActivationTime = null;
        this.timer = null;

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

        const characteristicActive = service.getCharacteristic(Characteristic.Active)
            .updateValue(dps[this.dpPower])
            .onGet(() => this.getStateAsync(this.dpPower))
            .onSet(value => this.setStateAsync(this.dpPower, value));

        const characteristicInUse = service.getCharacteristic(Characteristic.InUse)
            .onGet(() => { if (!this.device.connected) throw this._commError(); return characteristicActive.value; });

        if (!this.noTimer) {
            service.getCharacteristic(Characteristic.SetDuration)
                .onGet(() => { if (!this.device.connected) throw this._commError(); return this.setDuration; })
                .on('change', (data) => {
                    this.log.debug('Water Valve Time Duration Set to: ' + data.newValue / 60 + ' Minutes');
                    this.setDuration = data.newValue;

                    if (service.getCharacteristic(Characteristic.InUse).value) {
                        this.lastActivationTime = (new Date()).getTime();
                        service.getCharacteristic(Characteristic.RemainingDuration)
                            .updateValue(data.newValue);

                        clearTimeout(this.timer);
                        this.timer = setTimeout(() => {
                            this.log.debug('Water Valve Timer Expired. Shutting OFF Valve');
                            this.setStateInBackground(this.dpPower, 0);
                            service.getCharacteristic(Characteristic.Active).updateValue(0);
                            service.getCharacteristic(Characteristic.InUse).updateValue(0);
                            this.lastActivationTime = null;
                        }, (data.newValue * 1000));
                    }
                });

            service.getCharacteristic(Characteristic.RemainingDuration)
                .onGet(() => {
                    if (!this.device.connected) throw this._commError();
                    let remainingTime = this.setDuration - Math.floor(((new Date()).getTime() - this.lastActivationTime) / 1000);
                    return (remainingTime && remainingTime > 0) ? remainingTime : 0;
                });

            service.getCharacteristic(Characteristic.InUse)
                .on('change', (data) => {
                    switch (data.newValue) {
                        case 0:
                            this.lastActivationTime = null;
                            service.getCharacteristic(Characteristic.RemainingDuration).updateValue(0);
                            service.getCharacteristic(Characteristic.Active).updateValue(0);
                            clearTimeout(this.timer);
                            this.log.debug('Water Valve is OFF!');
                            break;
                        case 1:
                            this.lastActivationTime = (new Date()).getTime();
                            service.getCharacteristic(Characteristic.RemainingDuration).updateValue(this.setDuration);
                            service.getCharacteristic(Characteristic.Active).updateValue(1);
                            this.log.debug('Water Valve Turning ON with Timer Set to: ' + this.setDuration / 60 + ' Minutes');
                            clearTimeout(this.timer);
                            this.timer = setTimeout(() => {
                                this.log.debug('Water Valve Timer Expired. Shutting OFF Valve');
                                this.setStateInBackground(this.dpPower, 0);
                                service.getCharacteristic(Characteristic.Active).updateValue(0);
                                service.getCharacteristic(Characteristic.InUse).updateValue(0);
                                this.lastActivationTime = null;
                            }, (this.setDuration * 1000));
                            break;
                    }
                });

            if (dps[this.dpPower]) {
                this.lastActivationTime = (new Date()).getTime();
                service.getCharacteristic(Characteristic.RemainingDuration).updateValue(this.setDuration);
                service.getCharacteristic(Characteristic.Active).updateValue(1);
                service.getCharacteristic(Characteristic.InUse).updateValue(1);
                this.log.debug('Water Valve is ON After Restart. Setting Timer to: ' + this.setDuration / 60 + ' Minutes');
                clearTimeout(this.timer);
                this.timer = setTimeout(() => {
                    this.log.debug('Water Valve Timer Expired. Shutting OFF Valve');
                    this.setStateInBackground(this.dpPower, 0);
                    service.getCharacteristic(Characteristic.Active).updateValue(0);
                    this.lastActivationTime = null;
                }, (this.setDuration * 1000));
            }
        }

        this.device.on('change', changes => {
            if (changes.hasOwnProperty(this.dpPower) && characteristicActive.value !== changes[this.dpPower]) characteristicActive.updateValue(changes[this.dpPower]);
            if (changes.hasOwnProperty(this.dpPower) && characteristicInUse.value !== changes[this.dpPower]) characteristicInUse.setValue(changes[this.dpPower]);

            if (!this.noTimer) {
                if (changes.hasOwnProperty(this.dpPower) && !changes[this.dpPower]) {
                    this.lastActivationTime = null;
                    service.getCharacteristic(Characteristic.RemainingDuration).updateValue(0);
                    clearTimeout(this.timer);
                }
            }
        });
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
            .onGet(() => this.getStateAsync(this.dpPower))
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
