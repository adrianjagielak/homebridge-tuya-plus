const EventEmitter = require('events');
const TuyaAccessory = require('./TuyaAccessory');

// Gateways answer state queries one at a time; a burst of queries for every
// sub-device right after connecting gets some of them dropped.
const QUERY_SPACING_MS = 250;

const isPlainObject = o => !!o && typeof o === 'object' && !Array.isArray(o);

/*
 * A Tuya gateway (Bluetooth mesh / Zigbee hub) and the sub-devices it relays.
 *
 * Sub-devices have no LAN presence of their own: the gateway is the only thing
 * on the network, and like every Tuya device it accepts a single local
 * connection. So there is exactly one TuyaAccessory per gateway, and each
 * sub-device is a lightweight backend (TuyaSubDevice) that sends and receives
 * through it, addressed by its node id ("cid").
 */
class TuyaGateway {
    constructor(props = {}) {
        this.log = props.log;
        this.context = {...props};
        delete this.context.log;

        this.subDevices = new Map(); // cid -> TuyaSubDevice
        this.connection = null;
        this._device = null; // the gateway's own TuyaDevice, when it's an accessory too
        this._stopped = false;
        this._queryTimers = [];
    }

    get connected() {
        return !!(this.connection && this.connection.connected);
    }

    // Returns null for a cid that is already taken, so two config entries can't
    // fight over the same sub-device's reports.
    addSubDevice({cid, name}) {
        const key = TuyaGateway.normalizeCid(cid);
        if (!key || this.subDevices.has(key)) return null;
        const subDevice = new TuyaSubDevice({cid: key, name, gateway: this, log: this.log});
        this.subDevices.set(key, subDevice);
        return subDevice;
    }

    // The gateway is also configured as a device: that device gets this connection
    // instead of opening a second one the gateway would refuse. Its options (ip,
    // version, data points, ping settings) apply wherever the gateway entry
    // doesn't set its own.
    shareConnection(device) {
        this._device = device;
        const own = Object.entries(this.context).filter(([, value]) => value != null && value !== '');
        this.context = {...device.context, ...Object.fromEntries(own)};
    }

    // Bring up the shared connection once the gateway's IP is known. Version
    // precedence matches TuyaDevice.attachLan: the broadcast wins over a
    // configured version, and forceVersion wins over both.
    start(target = {}) {
        if (this._stopped || this.connection) return;
        const ip = target.ip || this.context.ip;
        if (!ip) return;

        let version = this.context.version;
        if (target.version) version = target.version;
        if (this.context.forceVersion) version = this.context.forceVersion;

        this.connection = new TuyaAccessory({
            ...this.context,
            ip,
            version,
            log: this.log,
            isGateway: true,
            connect: false
        });
        // Fires again after every reconnect, so sub-devices resync after the
        // gateway recycles its socket.
        this.connection.on('connect', () => this._queryAll());
        this.connection.on('subdevice-change', (cid, dps) => this._route(cid, dps));
        if (this._device) this._device.attachGatewayConnection(this.connection);
        this.connection._connect();
    }

    query(cid) {
        return this.connected ? this.connection.querySubDevice(cid) : false;
    }

    send(cid, dps) {
        return this.connected ? this.connection.updateSubDevice(cid, dps) : false;
    }

    _queryAll() {
        this._clearQueryTimers();
        // Queries left over from a dropped connection must not reach the next one
        // while it negotiates its key (3.4+). They are all sent again after that.
        const sessionKey = this.connection.session_key;
        [...this.subDevices.keys()].forEach((cid, index) => {
            const timer = setTimeout(() => {
                if (this.connection.session_key === sessionKey) this.query(cid);
            }, index * QUERY_SPACING_MS);
            timer.unref?.();
            this._queryTimers.push(timer);
        });
    }

    _route(cid, dps) {
        const subDevice = this.subDevices.get(TuyaGateway.normalizeCid(cid));
        if (subDevice) subDevice._onDps(dps);
        else if (this.log) this.log.debug(`${this.context.name}: report for unconfigured sub-device ${cid}.`);
    }

    _clearQueryTimers() {
        this._queryTimers.forEach(timer => clearTimeout(timer));
        this._queryTimers = [];
    }

    stop() {
        this._stopped = true;
        this._clearQueryTimers();
        this.subDevices.forEach(subDevice => subDevice.stop());
    }

    static normalizeCid(cid) {
        return cid == null ? '' : String(cid).trim().toLowerCase();
    }
}

/*
 * The LAN backend of one gateway sub-device. It has the surface TuyaDevice
 * expects from a LAN backend (connected, state, update, 'connect'/'report'/'change'), so
 * accessories, the cloud fallback and HomeKit identity work exactly as they do
 * for a device with its own connection.
 */
class TuyaSubDevice extends EventEmitter {
    constructor({cid, name, gateway, log}) {
        super();
        this.setMaxListeners(0);
        this.context = {cid, name};
        this.log = log;
        this.state = {};
        this._gateway = gateway;
        this._hasState = false;
        this._stopped = false;
    }

    // Only reachable once the gateway has reported this sub-device; until then a
    // write would go nowhere useful.
    get connected() {
        return this._gateway.connected && this._hasState;
    }

    _connect() {
        if (this._gateway.connected) this._gateway.query(this.context.cid);
    }

    _onDps(dps) {
        if (this._stopped || !isPlainObject(dps)) return;
        this.emit('report', dps);

        const changes = {};
        Object.keys(dps).forEach(key => {
            if (dps[key] !== this.state[key]) changes[key] = dps[key];
        });
        this.state = {...this.state, ...dps};

        if (!this._hasState) {
            this._hasState = true;
            this.emit('connect');
            this.emit('change', changes, this.state);
        } else if (Object.keys(changes).length) {
            this.emit('change', changes, this.state);
        }
    }

    // Like TuyaAccessory.update: data points are sent, and a call without any
    // numeric data point asks for the current state instead.
    update(o) {
        const hasDataPoint = !!o && Object.keys(o).some(key => !isNaN(key));
        if (!hasDataPoint) return this._gateway.query(this.context.cid);
        return this._gateway.send(this.context.cid, o);
    }

    stop() {
        this._stopped = true;
    }
}

module.exports = TuyaGateway;
module.exports.TuyaSubDevice = TuyaSubDevice;
