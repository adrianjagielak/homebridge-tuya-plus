const MultiOutletAccessory = require('./MultiOutletAccessory');

const GANG_SERVICES = {light: 'Lightbulb', outlet: 'Outlet', switch: 'Switch'};

// Shows each gang of a multi-gang device as an accessory of its own, so that
// every gang can have its own name and room in HomeKit. There is still one
// instance of this class per device: its gangs share the device's connection
// and the batch of pending writes inherited from MultiOutletAccessory.
class SeparateGangsAccessory extends MultiOutletAccessory {
    // Lists the gangs of an Accessory class with getGangs() and getGangKind().
    //
    // The kind and data point are the gang's identity in HomeKit, so they must
    // not change. For lights they match homebridge-tuya-community, whose users
    // keep their rooms and automations when they switch to this plugin.
    static listGangs(Accessory, config, deviceUUID, uuid) {
        const kind = Accessory.getGangKind();
        const gangs = new Map();
        Accessory.getGangs(config).forEach(({dp, name}) => {
            gangs.set(dp, {dp, name, kind, UUID: uuid.generate(`${deviceUUID}:${kind}:${dp}`)});
        });
        if (!gangs.size) throw new Error('No gangs are configured');
        return [...gangs.values()];
    }

    // `gangs` comes from listGangs(), with each gang's `accessory` and `isNew` added.
    constructor(platform, gangs, device) {
        super(platform, gangs, device);
    }

    // BaseAccessory stores what it is given as `accessory`.
    get gangs() {
        return this.accessory;
    }

    _listenForIdentify() {
        this.gangs.forEach(({accessory, name}) => {
            accessory.on('identify', (paired, callback) => {
                this.log('%s - identify', name);
                callback();
            });
        });
    }

    _registerPlatformAccessory() {
        this.gangs.forEach(gang => {
            const GangService = this.hap.Service[GANG_SERVICES[gang.kind]];
            gang.service = gang.accessory.getService(GangService) || gang.accessory.addService(GangService, gang.name);
            this._checkServiceName(gang.service, gang.name);
        });

        const newAccessories = this.gangs.filter(({isNew}) => isNew).map(({accessory}) => accessory);
        if (newAccessories.length) this.platform.registerPlatformAccessories(newAccessories);
    }

    _registerCharacteristics(dps) {
        const {Characteristic} = this.hap;

        const characteristics = {};
        this.gangs.forEach(({dp, service}) => {
            characteristics[dp] = service.getCharacteristic(Characteristic.On)
                .updateValue(dps[dp])
                .onGet(() => this.getPower(dp))
                .onSet(value => this.setPower(dp, value));
        });

        this.device.on('change', changes => {
            Object.keys(changes).forEach(dp => {
                if (characteristics[dp] && characteristics[dp].value !== changes[dp]) characteristics[dp].updateValue(changes[dp]);
            });
        });
    }
}

module.exports = SeparateGangsAccessory;
