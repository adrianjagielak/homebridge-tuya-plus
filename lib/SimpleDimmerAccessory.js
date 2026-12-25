const BaseAccessory = require('./BaseAccessory');

class SimpleDimmerAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.LIGHTBULB;
    }

    constructor(...props) {
        super(...props);
    }

    _registerPlatformAccessory() {
        const {Service} = this.hap;

        this.accessory.addService(Service.Lightbulb, this.device.context.name);

        super._registerPlatformAccessory();
    }

    _registerCharacteristics(dps) {
        const {Service, Characteristic} = this.hap;
        const service = this.accessory.getService(Service.Lightbulb);
        this._checkServiceName(service, this.device.context.name);

        this.dpPower = this._getCustomDP(this.device.context.dpPower) || '1';
        this.dpBrightness = this._getCustomDP(this.device.context.dpBrightness) || this._getCustomDP(this.device.context.dp) || '2';

        this._characteristicOn = service.getCharacteristic(Characteristic.On)
            .updateValue(dps[this.dpPower])
            .onGet(() => this.getStateAsync(this.dpPower))
            .onSet(value => this.setPower(value));

        this._characteristicBrightness = service.getCharacteristic(Characteristic.Brightness)
            .updateValue(this.convertBrightnessFromTuyaToHomeKit(dps[this.dpBrightness]))
            .onGet(() => this.getBrightness())
            .onSet(value => this.setBrightness(value));

        this._registerChangeListener();
    }

    _registerChangeListener() {
        this.device.on('change', changes => {
            if (changes.hasOwnProperty(this.dpPower) && this._characteristicOn.value !== changes[this.dpPower]) this._characteristicOn.updateValue(changes[this.dpPower]);
            if (changes.hasOwnProperty(this.dpBrightness) && this.convertBrightnessFromHomeKitToTuya(this._characteristicBrightness.value) !== changes[this.dpBrightness])
                this._characteristicBrightness.updateValue(this.convertBrightnessFromTuyaToHomeKit(changes[this.dpBrightness]));
        });
    }

    // Some dimmers don't reliably report their power DP, so the cached state goes
    // stale and the usual unchanged-value check drops a write the device needs
    // (see issue #152). forcePowerWrite always sends it.
    setPower(value) {
        if (this._coerceBoolean(this.device.context.forcePowerWrite, false))
            return this.setMultiStateLegacyAsync({[this.dpPower]: value});
        return this.setStateAsync(this.dpPower, value);
    }

    getBrightness() {
        return this.convertBrightnessFromTuyaToHomeKit(this.getStateAsync(this.dpBrightness));
    }

    setBrightness(value) {
        return this.setStateAsync(this.dpBrightness, this.convertBrightnessFromHomeKitToTuya(value));
    }
}

module.exports = SimpleDimmerAccessory;
