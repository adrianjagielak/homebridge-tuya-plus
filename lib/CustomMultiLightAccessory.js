const CustomMultiOutletAccessory = require('./CustomMultiOutletAccessory');

// Multi-gang on/off light controllers (e.g. 2-gang wall switches) with the same
// `outlets` channel config as CustomMultiOutlet, but each channel exposed as a
// Lightbulb: Outlets show a plug icon and are left out of Siri's "turn on the
// lights" and the Home app's Lights group.
class CustomMultiLightAccessory extends CustomMultiOutletAccessory {
    static getCategory(Categories) {
        return Categories.LIGHTBULB;
    }

    _channelService() {
        return this.hap.Service.Lightbulb;
    }

    _channelSubtypePrefix() {
        return 'light';
    }

    // homebridge-tuya-community has a CustomMultiLight too, but calls this list
    // `lights`. Without the alias, a config brought over from it throws during
    // startup and takes every other device down with it.
    _channelDefinitions() {
        const {outlets, lights} = this.device.context;
        const hasOutlets = Array.isArray(outlets) && outlets.length > 0;
        return !hasOutlets && Array.isArray(lights) ? lights : outlets;
    }
}

module.exports = CustomMultiLightAccessory;
