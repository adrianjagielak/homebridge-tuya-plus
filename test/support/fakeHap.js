'use strict';

// A HAP that answers requests the way HAP-NodeJS does (the same from Homebridge 1.8 to
// 2.6), for tests that check what HomeKit gets: which handler wins, what a failed
// request leaves behind, and the characteristics every service comes with.

const EventEmitter = require('events');
const { HAP } = require('./mocks');

const { NOTIFY, PAIRED_READ, PAIRED_WRITE } = HAP.Perms;
const CONSTANT = [PAIRED_READ];
const READING = [NOTIFY, PAIRED_READ];
const CONTROL = [NOTIFY, PAIRED_READ, PAIRED_WRITE];

// UUID, permissions, starting value and range
const CHARACTERISTICS = {
    Name: ['23', CONSTANT, ''],
    Manufacturer: ['20', CONSTANT, 'Default-Manufacturer'],
    Model: ['21', CONSTANT, 'Default-Model'],
    SerialNumber: ['30', CONSTANT, 'Default-SerialNumber'],
    FirmwareRevision: ['52', CONSTANT, '0.0.0'],
    ServiceLabelIndex: ['CB', CONSTANT, 1, [1, 255]],
    ServiceLabelNamespace: ['CD', CONSTANT, 0, [0, 1]],
    SupportedCharacteristicValueTransitionConfiguration: ['144', CONSTANT, ''],
    AirQuality: ['95', READING, 0, [0, 5]],
    BatteryLevel: ['68', READING, 0, [0, 100]],
    CharacteristicValueActiveTransitionCount: ['24B', READING, 0],
    ChargingState: ['8F', READING, 0, [0, 2]],
    ContactSensorState: ['6A', READING, 0, [0, 1]],
    CurrentAirPurifierState: ['A9', READING, 0, [0, 2]],
    CurrentAmbientLightLevel: ['6B', READING, 0.0001, [0.0001, 100000]],
    CurrentDoorState: ['E', READING, 0, [0, 4]],
    CurrentHeaterCoolerState: ['B1', READING, 0, [0, 3]],
    CurrentHorizontalTiltAngle: ['6C', READING, -90, [-90, 90]],
    CurrentHumidifierDehumidifierState: ['B3', READING, 0, [0, 3]],
    CurrentPosition: ['6D', READING, 0, [0, 100]],
    CurrentRelativeHumidity: ['10', READING, 0, [0, 100]],
    CurrentTemperature: ['11', READING, 0, [-270, 100]],
    InUse: ['D2', READING, 0, [0, 1]],
    LeakDetected: ['70', READING, 0, [0, 1]],
    LockCurrentState: ['1D', READING, 0, [0, 3]],
    ObstructionDetected: ['24', READING, false],
    OccupancyDetected: ['71', READING, 0, [0, 1]],
    PM2_5Density: ['C6', READING, 0, [0, 1000]],
    PositionState: ['72', READING, 0, [0, 2]],
    ProgrammableSwitchEvent: ['73', READING, 0, [0, 2]],
    ProgramMode: ['D1', READING, 0, [0, 2]],
    RemainingDuration: ['D4', READING, 0, [0, 3600]],
    SmokeDetected: ['76', READING, 0, [0, 1]],
    StatusLowBattery: ['79', READING, 0, [0, 1]],
    StreamingStatus: ['120', READING, ''],
    ValveType: ['D5', READING, 0, [0, 3]],
    WaterLevel: ['B5', READING, 0, [0, 100]],
    Active: ['B0', CONTROL, 0, [0, 1]],
    Brightness: ['8', CONTROL, 0, [0, 100]],
    ColorTemperature: ['CE', CONTROL, 140, [140, 500]],
    ConfiguredName: ['E3', CONTROL, ''],
    CoolingThresholdTemperature: ['D', CONTROL, 10, [10, 35]],
    HeatingThresholdTemperature: ['12', CONTROL, 0, [0, 25]],
    Hue: ['13', CONTROL, 0, [0, 360]],
    IsConfigured: ['D6', CONTROL, 0, [0, 1]],
    LockPhysicalControls: ['A7', CONTROL, 0, [0, 1]],
    LockTargetState: ['1E', CONTROL, 0, [0, 1]],
    Mute: ['11A', CONTROL, false],
    On: ['25', CONTROL, false],
    RelativeHumidityDehumidifierThreshold: ['C9', CONTROL, 0, [0, 100]],
    RotationDirection: ['28', CONTROL, 0, [0, 1]],
    RotationSpeed: ['29', CONTROL, 0, [0, 100]],
    Saturation: ['2F', CONTROL, 0, [0, 100]],
    SetDuration: ['D3', CONTROL, 0, [0, 3600]],
    SwingMode: ['B6', CONTROL, 0, [0, 1]],
    TargetAirPurifierState: ['A8', CONTROL, 0, [0, 1]],
    TargetDoorState: ['32', CONTROL, 0, [0, 1]],
    TargetHeaterCoolerState: ['B2', CONTROL, 0, [0, 2]],
    TargetHorizontalTiltAngle: ['7B', CONTROL, -90, [-90, 90]],
    TargetHumidifierDehumidifierState: ['B4', CONTROL, 0, [0, 2]],
    TargetPosition: ['7C', CONTROL, 0, [0, 100]],
    TemperatureDisplayUnits: ['36', CONTROL, 0, [0, 1]],
    CharacteristicValueTransitionControl: ['143', [PAIRED_READ, PAIRED_WRITE, 'wr'], ''],
    SetupEndpoints: ['118', [PAIRED_READ, PAIRED_WRITE], ''],
};

// UUID and the characteristics it always has, next to its name
const SERVICES = {
    AccessoryInformation: ['3E', ['Manufacturer', 'Model', 'SerialNumber', 'FirmwareRevision']],
    AirPurifier: ['BB', ['Active', 'CurrentAirPurifierState', 'TargetAirPurifierState']],
    AirQualitySensor: ['8D', ['AirQuality']],
    Battery: ['96', ['StatusLowBattery']],
    CameraRTPStreamManagement: ['110', ['SetupEndpoints', 'StreamingStatus']],
    ContactSensor: ['80', ['ContactSensorState']],
    Doorbell: ['121', ['ProgrammableSwitchEvent']],
    Fan: ['40', ['On']],
    GarageDoorOpener: ['41', ['CurrentDoorState', 'TargetDoorState', 'ObstructionDetected']],
    HeaterCooler: ['BC', ['Active', 'CurrentHeaterCoolerState', 'TargetHeaterCoolerState', 'CurrentTemperature']],
    HumidifierDehumidifier: ['BD', ['Active', 'CurrentHumidifierDehumidifierState', 'TargetHumidifierDehumidifierState', 'CurrentRelativeHumidity']],
    HumiditySensor: ['82', ['CurrentRelativeHumidity']],
    IrrigationSystem: ['CF', ['Active', 'ProgramMode', 'InUse']],
    LeakSensor: ['83', ['LeakDetected']],
    Lightbulb: ['43', ['On']],
    LightSensor: ['84', ['CurrentAmbientLightLevel']],
    LockMechanism: ['45', ['LockCurrentState', 'LockTargetState']],
    Microphone: ['112', ['Mute']],
    OccupancySensor: ['86', ['OccupancyDetected']],
    Outlet: ['47', ['On']],
    ServiceLabel: ['CC', ['ServiceLabelNamespace']],
    SmokeSensor: ['87', ['SmokeDetected']],
    Speaker: ['113', ['Mute']],
    Switch: ['49', ['On']],
    TemperatureSensor: ['8A', ['CurrentTemperature']],
    Valve: ['D0', ['Active', 'InUse', 'ValveType']],
    WindowCovering: ['8C', ['CurrentPosition', 'PositionState', 'TargetPosition']],
};

const byName = (definitions, constants) => Object.fromEntries(
    Object.entries(definitions).map(([name, [UUID]]) => [name, { ...constants[name], UUID }]));

// A class, because EnergyCharacteristics extends it.
const Characteristic = Object.assign(class {}, byName(CHARACTERISTICS, HAP.Characteristic));
const Service = byName(SERVICES, HAP.Service);

class FakeCharacteristic extends EventEmitter {
    constructor(type) {
        super();
        const name = Object.keys(Characteristic).find(key => Characteristic[key] === type);
        // The energy characteristics are the plugin's own.
        const [, perms, value, [minValue, maxValue] = []] = name ? CHARACTERISTICS[name] : [null, READING, 0];
        Object.assign(this, { UUID: type.UUID, type, displayName: name || type.UUID, props: { perms: [...perms], minValue, maxValue }, value });
        this.format = typeof value;
        this.statusCode = 0; // of the last request or update
        this.changes = []; // what HomeKit is told about, as [oldValue, newValue]
        this.warnings = []; // values that HAP logs a warning for, with a stack trace
        this.updates = 0;
    }

    onGet(handler) { this.getHandler = handler; return this; }
    onSet(handler) { this.setHandler = handler; return this; }
    removeOnGet() { this.getHandler = undefined; }
    removeOnSet() { this.setHandler = undefined; }
    setProps(props) {
        Object.assign(this.props, props);
        this.value = this._limit(this.value);
        return this;
    }

    updateValue(value) {
        this.updates++;
        if (value instanceof Error) this._fail(value);
        else this._store(value);
        return this;
    }

    // Runs the handlers, like in HAP-NodeJS.
    setValue(value) {
        this.write(value).catch(() => {});
        return this;
    }

    async read() {
        if (!this.getHandler && !this.listenerCount('get')) {
            if (this.statusCode) throw new HAP.HapStatusError(this.statusCode);
            return this.value;
        }
        await this._request(this.getHandler, 'get', [], value => this._store(value, value !== this.value));
        return this.value;
    }

    async write(value) {
        this.statusCode = 0;
        if (!this.setHandler && !this.listenerCount('set')) return this._store(value);
        await this._request(this.setHandler, 'set', [value], () => this._store(value));
    }

    // A handler wins over listeners.
    async _request(handler, event, args, succeed) {
        try {
            succeed(handler ? await handler(...args) : await new Promise((resolve, reject) => {
                this.emit(event, ...args, (error, value) => error ? reject(error) : resolve(value));
            }));
        } catch (error) {
            this._fail(error);
            throw error;
        }
    }

    _fail(error) {
        this.statusCode = error.hapStatus || HAP.HAPStatus.SERVICE_COMMUNICATION_FAILURE;
    }

    // HAP takes numbers and booleans in other forms too, and logs a warning for the rest.
    // It makes "off" out of a missing boolean, but keeps the old value instead of null or
    // a missing number.
    _validate(value) {
        if (this.format === 'string') return value;
        const warn = replacement => {
            this.warnings.push(value);
            return replacement;
        };
        if (value === null) return warn(this.value);
        if (this.format === 'boolean') {
            if (typeof value === 'boolean') return value;
            return ['number', 'string'].includes(typeof value) ? [1, '1', 'true'].includes(value) : warn(false);
        }
        const number = typeof value === 'boolean' ? Number(value) : parseFloat(value);
        if (Number.isNaN(number)) return warn(this.value);
        const limited = this._limit(number);
        return limited === number ? number : warn(limited);
    }

    _limit(value) {
        const { minValue = -Infinity, maxValue = Infinity } = this.props;
        return typeof value === 'number' ? Math.min(Math.max(value, minValue), maxValue) : value;
    }

    _store(newValue, isChange = true) {
        const oldValue = this.value;
        newValue = this._validate(newValue);
        this.statusCode = 0;
        this.value = newValue;
        if (newValue !== oldValue) this.changes.push([oldValue, newValue]);
        if (isChange) this.emit('change', { oldValue, newValue });
    }
}

class FakeService {
    constructor(type, displayName, subtype) {
        const name = Object.keys(Service).find(key => Service[key] === type);
        Object.assign(this, { UUID: type.UUID, type, name, displayName, subtype, characteristics: [] });
        this.getCharacteristic(Characteristic.Name).value = displayName;
        SERVICES[name][1].forEach(key => this.getCharacteristic(Characteristic[key]));
    }
    getCharacteristic(type) {
        let characteristic = this.characteristics.find(({ UUID }) => UUID === type.UUID);
        if (!characteristic) this.characteristics.push(characteristic = new FakeCharacteristic(type));
        return characteristic;
    }
    addOptionalCharacteristic() {}
    removeCharacteristic(characteristic) { this.characteristics.splice(this.characteristics.indexOf(characteristic), 1); }
    setCharacteristic(type, value) { this.getCharacteristic(type).setValue(value); return this; }
    updateCharacteristic(type, value) { this.getCharacteristic(type).updateValue(value); return this; }
    setPrimaryService() {}
    addLinkedService() {}
}

class PlatformAccessory extends EventEmitter {
    constructor(displayName, UUID, category) {
        super();
        Object.assign(this, { displayName, UUID, category, context: {}, services: [] });
        this.addService(Service.AccessoryInformation, displayName);
    }
    getService(type) { return this.services.find(({ UUID }) => UUID === type.UUID); }
    getServiceById(type, id) { return this.services.find(({ UUID, subtype }) => UUID === type.UUID && subtype === id); }
    addService(type, name, subtype) {
        this.services.push(new FakeService(type, name, subtype));
        return this.services.at(-1);
    }
    removeService(service) { this.services.splice(this.services.indexOf(service), 1); }
    configureController(controller) { controller.configure(this); }

    // What is left of an accessory when Homebridge restarts: its values, but no handlers.
    restore() {
        const restored = Object.assign(new PlatformAccessory(this.displayName, this.UUID, this.category), { context: { ...this.context } });
        restored.services = this.services.map(service => {
            const copy = new FakeService(service.type, service.displayName, service.subtype);
            copy.characteristics = service.characteristics.map(({ type, value, props }) =>
                Object.assign(new FakeCharacteristic(type), { value, props: { ...props, perms: [...props.perms] } }));
            return copy;
        });
        return restored;
    }
}

class AdaptiveLightingController {
    constructor(service) { this.service = service; }
    configure() {
        this.service.getCharacteristic(Characteristic.SupportedCharacteristicValueTransitionConfiguration).onGet(() => '');
        this.service.getCharacteristic(Characteristic.CharacteristicValueTransitionControl).onGet(() => '').onSet(() => {});
        this.service.getCharacteristic(Characteristic.CharacteristicValueActiveTransitionCount);
    }
}

class CameraController {
    configure(accessory) {
        [Service.CameraRTPStreamManagement, Service.Microphone, Service.Speaker].forEach(type => {
            if (!accessory.getService(type)) accessory.addService(type, '');
        });
    }
}

const hap = {
    ...HAP, Characteristic, Service, AdaptiveLightingController, CameraController,
    uuid: { generate: text => 'uuid:' + text },
    SRTPCryptoSuites: {}, H264Profile: {}, H264Level: {}, AudioStreamingCodecType: {}, AudioStreamingSamplerate: {},
};

module.exports = { hap, PlatformAccessory };
