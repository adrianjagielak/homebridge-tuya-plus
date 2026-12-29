const BaseAccessory = require('./BaseAccessory');
const {describeData} = require('./LogRedaction');

class CustomMultiOutletAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.OUTLET;
    }

    static getGangKind() {
        return 'outlet';
    }

    static getGangs(config) {
        const channels = this.getChannelDefinitions(config);
        if (!Array.isArray(channels)) {
            throw new Error('The outlets definition is missing or is malformed: ' + describeData(channels));
        }

        return channels.map((outlet, i) => {
            if (!outlet || !outlet.hasOwnProperty('name') || !outlet.hasOwnProperty('dp') || !isFinite(outlet.dp))
                throw new Error(`The outlet definition #${i + 1} is missing or is malformed: ${describeData(outlet)}`);

            return {dp: String(outlet.dp), name: ((outlet.name || '').trim() || 'Unnamed') + ' - ' + config.name};
        });
    }

    static getChannelDefinitions({outlets}) {
        return outlets;
    }

    constructor(...props) {
        super(...props);
    }

    // The HomeKit service each channel is exposed as. CustomMultiLightAccessory
    // overrides this and getGangKind() to expose the same channels as Lightbulbs.
    // The kind starts the subtype, which is part of the service identity in
    // HomeKit, so changing it for an existing type would orphan paired channels.
    _channelService() {
        return this.hap.Service.Outlet;
    }

    _channelSubtypePrefix() {
        return this.constructor.getGangKind();
    }

    _registerPlatformAccessory() {
        this._verifyCachedPlatformAccessory();
        this._justRegistered = true;

        super._registerPlatformAccessory();
    }

    _verifyCachedPlatformAccessory() {
        if (this._justRegistered) return;

        const ChannelService = this._channelService();
        const prefix = this._channelSubtypePrefix();
        const _validServices = [];
        this.constructor.getGangs(this.device.context).forEach(({dp, name}) => {
            let service = this.accessory.getServiceById(ChannelService, prefix + ' ' + dp);
            if (service) this._checkServiceName(service, name);
            else service = this.accessory.addService(ChannelService, name, prefix + ' ' + dp);

            _validServices.push(service);
        });

        this.accessory.services
            .filter(service => service.UUID === ChannelService.UUID && !_validServices.includes(service))
            .forEach(service => {
                this.accessory.removeService(service);
            });
    }

    _registerCharacteristics(dps) {
        this._verifyCachedPlatformAccessory();

        const {Characteristic} = this.hap;
        const ChannelService = this._channelService();
        const subtypePattern = new RegExp('^' + this._channelSubtypePrefix() + ' (\\d+)$');

        const characteristics = {};
        this.accessory.services.forEach(service => {
            if (service.UUID !== ChannelService.UUID || !service.subtype) return false;

            let match;
            if ((match = service.subtype.match(subtypePattern)) === null) return;

            characteristics[match[1]] = service.getCharacteristic(Characteristic.On)
                .updateValue(dps[match[1]])
                .onGet(() => this.getPower(match[1]))
                .onSet(value => this.setPower(match[1], value));
        });

        this.device.on('change', (changes, state) => {
            Object.keys(changes).forEach(key => {
                if (characteristics[key] && characteristics[key].value !== changes[key]) characteristics[key].updateValue(changes[key]);
            });
        });
    }

    getPower(dp) {
        return this.getStateAsync(dp);
    }

    setPower(dp, value) {
        if (!this._canWrite()) throw this._commError();
        if (!this._pendingPower) {
            this._pendingPower = {props: {}, resolvers: []};
        }

        if (this._pendingPower.timer) clearTimeout(this._pendingPower.timer);
        this._pendingPower.props = {...this._pendingPower.props, ...{[dp]: value}};

        return new Promise(resolve => {
            this._pendingPower.resolvers.push({dp, resolve});

            this._pendingPower.timer = setTimeout(() => {
                const {props, resolvers} = this._pendingPower;
                this._pendingPower = null;
                // One gang that fails must not make the others look like they failed too.
                const writes = {};
                Object.keys(props).forEach(key => { writes[key] = this.setStateAsync(key, props[key]); });
                resolvers.forEach(({dp, resolve}) => resolve(writes[dp]));
            }, 500);
        });
    }
}

module.exports = CustomMultiOutletAccessory;
