const SeparateGangsAccessory = require('./SeparateGangsAccessory');

// Multi-gang light switches with sequential data points, configured the way
// homebridge-tuya-community does it. Unlike the other multi-gang types, each
// gang is always an accessory of its own.
class MultiLightAccessory extends SeparateGangsAccessory {
    static getCategory(Categories) {
        return Categories.LIGHTBULB;
    }

    static getGangKind() {
        return 'light';
    }

    static getGangs({name, lightCount}) {
        return this.getNumberedGangs(name, lightCount);
    }
}

module.exports = MultiLightAccessory;
