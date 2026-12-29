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

    _getMainServiceType() {
        return this.hap.Service.TemperatureSensor;
    }

    _registerPlatformAccessory() {
        this.accessory.addService(this._getMainServiceType(), this.device.context.name);
        super._registerPlatformAccessory();
    }

    _registerCharacteristics() {
        const {Service} = this.hap;
        const name = this.device.context.name;

        const temperatureService = this.accessory.getService(this._getMainServiceType());
        this._checkServiceName(temperatureService, name);
        this._bindTemperature(temperatureService);

        const humidityService = this._reconcileService(Service.HumiditySensor, name + ' Humidity', !this._coerceBoolean(this.device.context.noHumidity));
        if (humidityService) this._bindHumidity(humidityService);
    }

    // Add or remove an optional service, so a config change takes effect on an
    // accessory that's already paired. Returns the service when it's wanted.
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

    _bindTemperature(service) {
        const {Characteristic} = this.hap;
        const dp = this._getCustomDP(this.device.context.dpCurrentTemperature) || '101';
        const divisor = this._coerceNumber(this.device.context.currentTemperatureDivisor, 10) || 1;
        const characteristic = service.getCharacteristic(Characteristic.CurrentTemperature)
            .setProps({minValue: -40, maxValue: 100});
        this._bindReading(characteristic, dp, value => Math.round(value / divisor * 10) / 10);
    }

    _bindHumidity(service) {
        const {Characteristic} = this.hap;
        const dp = this._getCustomDP(this.device.context.dpCurrentHumidity) || '102';
        this._bindReading(service.getCharacteristic(Characteristic.CurrentRelativeHumidity), dp, value => Math.max(0, Math.min(100, value)));
    }

    // Without a usable reading, a read answers "No Response" instead of a
    // made-up value, and nothing is pushed to HomeKit.
    _bindReading(characteristic, dp, convert) {
        const push = state => {
            const value = parseFloat(state[dp]);
            if (isFinite(value)) characteristic.updateValue(convert(value));
        };

        characteristic.onGet(() => {
            const value = parseFloat(this.getStateAsync(dp));
            if (!isFinite(value)) throw this._commError();
            return convert(value);
        });
        push(this.device.state);
        this.device.on('change', changes => push(changes));
    }
}

module.exports = IRBlasterAccessory;
