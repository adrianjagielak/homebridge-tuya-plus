const BaseAccessory = require('./BaseAccessory');

/*
 * The temperature and humidity sensor built into many Tuya Wi-Fi IR blasters
 * (category wnykq, such as the S06 and S09 hubs). The blaster reports both over
 * the LAN, so they reach HomeKit without the cloud.
 */
class IRBlasterAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.SENSOR;
    }

    _registerPlatformAccessory() {
        const {Service} = this.hap;
        this.accessory.addService(Service.TemperatureSensor, this.device.context.name);
        super._registerPlatformAccessory();
    }

    _registerCharacteristics(dps) {
        const {Service, Characteristic} = this.hap;
        const context = this.device.context;

        this.dpTemperature = this._getCustomDP(context.dpCurrentTemperature) || '101';
        this.dpHumidity = this._getCustomDP(context.dpCurrentHumidity) || '102';
        this.temperatureDivisor = this._coerceNumber(context.currentTemperatureDivisor, 10) || 1;

        const temperatureService = this.accessory.getService(Service.TemperatureSensor);
        this._checkServiceName(temperatureService, context.name);
        const characteristicTemperature = temperatureService.getCharacteristic(Characteristic.CurrentTemperature)
            .setProps({minValue: -40, maxValue: 100});
        this._bindReading(characteristicTemperature, this.dpTemperature, () => this._getTemperature(this.device.state), dps);

        const humidityService = this._reconcileHumidityService(!this._coerceBoolean(context.noHumidity, false));
        if (humidityService) {
            this._bindReading(humidityService.getCharacteristic(Characteristic.CurrentRelativeHumidity),
                this.dpHumidity, () => this._getHumidity(this.device.state), dps);
        }
    }

    // A reading the blaster hasn't sent (or sent garbled) answers HomeKit with
    // "No Response" instead of a made-up value, and never reaches an event
    // handler as a throw.
    _bindReading(characteristic, dp, read, dps) {
        characteristic.onGet(() => {
            const value = read();
            if (value === undefined) throw this._commError();
            return value;
        });
        const push = () => {
            const value = read();
            if (value !== undefined) characteristic.updateValue(value);
        };
        if (dps.hasOwnProperty(dp)) push();
        this.device.on('change', changes => {
            if (changes.hasOwnProperty(dp)) push();
        });
    }

    // Add or remove the humidity sensor so turning noHumidity on or off takes
    // effect on an accessory that's already paired.
    _reconcileHumidityService(wanted) {
        const {Service} = this.hap;
        const name = this.device.context.name + ' Humidity';
        let service = this.accessory.getService(Service.HumiditySensor);
        if (!wanted) {
            if (service) this.accessory.removeService(service);
            return null;
        }
        if (!service) service = this.accessory.addService(Service.HumiditySensor, name);
        this._checkServiceName(service, name);
        return service;
    }

    _getTemperature(state) {
        const value = this._reading(state, this.dpTemperature);
        return value === undefined ? undefined : Math.round(value / this.temperatureDivisor * 10) / 10;
    }

    _getHumidity(state) {
        const value = this._reading(state, this.dpHumidity);
        return value === undefined ? undefined : Math.max(0, Math.min(100, value));
    }

    _reading(state, dp) {
        if (state[dp] === undefined || state[dp] === null || state[dp] === '') return undefined;
        const value = Number(state[dp]);
        return Number.isFinite(value) ? value : undefined;
    }
}

module.exports = IRBlasterAccessory;
