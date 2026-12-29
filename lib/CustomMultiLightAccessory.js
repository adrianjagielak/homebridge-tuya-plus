const CustomMultiOutletAccessory = require('./CustomMultiOutletAccessory');

// Multi-gang on/off light controllers (e.g. 2-gang wall switches) with the same
// `outlets` channel config as CustomMultiOutlet, but each channel exposed as a
// Lightbulb: Outlets show a plug icon and are left out of Siri's "turn on the
// lights" and the Home app's Lights group.
class CustomMultiLightAccessory extends CustomMultiOutletAccessory {
    static getCategory(Categories) {
        return Categories.LIGHTBULB;
    }

    static getGangKind() {
        return 'light';
    }

    _channelService() {
        return this.hap.Service.Lightbulb;
    }

    // homebridge-tuya-community has a CustomMultiLight too, but calls this list
    // `lights`. Without the alias, a config brought over from it throws during
    // startup and takes every other device down with it.
    static getChannelDefinitions({outlets, lights}) {
        const hasOutlets = Array.isArray(outlets) && outlets.length > 0;
        return !hasOutlets && Array.isArray(lights) ? lights : outlets;
    }
}

module.exports = CustomMultiLightAccessory;
