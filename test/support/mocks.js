'use strict';

// HomeKit characteristic/service constant values (from HAP spec)
const HAP = {
    Characteristic: {
        On: { UUID: 'B0' },
        Brightness: { UUID: 'B3' },
        ColorTemperature: { UUID: 'CE' },
        Hue: { UUID: '13' },
        Saturation: { UUID: 'BF' },
        Name: { UUID: '23' },
        Active: { INACTIVE: 0, ACTIVE: 1, UUID: 'B0' },
        CurrentDoorState: { OPEN: 0, CLOSED: 1, OPENING: 2, CLOSING: 3, STOPPED: 4 },
        TargetDoorState: { OPEN: 0, CLOSED: 1 },
        CurrentHeaterCoolerState: { INACTIVE: 0, IDLE: 1, HEATING: 2, COOLING: 3 },
        TargetHeaterCoolerState: { AUTO: 0, HEAT: 1, COOL: 2 },
        PositionState: { DECREASING: 0, INCREASING: 1, STOPPED: 2 },
        CurrentPosition: { UUID: '6D' },
        TargetPosition: { UUID: '7C' },
        LockPhysicalControls: { CONTROL_LOCK_DISABLED: 0, CONTROL_LOCK_ENABLED: 1 },
        TemperatureDisplayUnits: { CELSIUS: 0, FAHRENHEIT: 1 },
        SwingMode: { SWING_DISABLED: 0, SWING_ENABLED: 1 },
        AirQuality: { UNKNOWN: 0, EXCELLENT: 1, GOOD: 2, FAIR: 3, INFERIOR: 4, POOR: 5 },
        CurrentAirPurifierState: { INACTIVE: 0, IDLE: 1, PURIFYING_AIR: 2 },
        TargetAirPurifierState: { MANUAL: 0, AUTO: 1 },
        CurrentHumidifierDehumidifierState: { INACTIVE: 0, IDLE: 1, HUMIDIFYING: 2, DEHUMIDIFYING: 3 },
        TargetHumidifierDehumidifierState: { HUMIDIFIER_OR_DEHUMIDIFIER: 0, HUMIDIFIER: 1, DEHUMIDIFIER: 2 },
        LockTargetState: { UNSECURED: 0, SECURED: 1 },
        LockCurrentState: { UNSECURED: 0, SECURED: 1, JAMMED: 2, UNKNOWN: 3 },
        RotationDirection: { CLOCKWISE: 0, COUNTER_CLOCKWISE: 1 },
        RotationSpeed: { UUID: '29' },
        ValveType: { UUID: 'D5', GENERIC_VALVE: 0, IRRIGATION: 1, SHOWER_HEAD: 2, WATER_FAUCET: 3 },
        InUse: { UUID: 'D2', NOT_IN_USE: 0, IN_USE: 1 },
        SetDuration: { UUID: 'D3' },
        RemainingDuration: { UUID: 'D4' },
        ProgramMode: { UUID: 'D1', NO_PROGRAM_SCHEDULED: 0, PROGRAM_SCHEDULED: 1, PROGRAM_SCHEDULED_MANUAL_MODE: 2 },
        IsConfigured: { UUID: 'D6', NOT_CONFIGURED: 0, CONFIGURED: 1 },
        ServiceLabelIndex: { UUID: 'CB' },
        ServiceLabelNamespace: { UUID: 'CD', DOTS: 0, ARABIC_NUMERALS: 1 },
        ConfiguredName: { UUID: 'E3' },
        BatteryLevel: { UUID: '68' },
        StatusLowBattery: { UUID: '79', BATTERY_LEVEL_NORMAL: 0, BATTERY_LEVEL_LOW: 1 },
        ChargingState: { UUID: '8F', NOT_CHARGING: 0, CHARGING: 1, NOT_CHARGEABLE: 2 },
        ContactSensorState: { UUID: '6A', CONTACT_DETECTED: 0, CONTACT_NOT_DETECTED: 1 },
        OccupancyDetected: { UUID: '71', OCCUPANCY_NOT_DETECTED: 0, OCCUPANCY_DETECTED: 1 },
        CurrentAmbientLightLevel: { UUID: '6B' },
        LeakDetected: { UUID: '70', LEAK_NOT_DETECTED: 0, LEAK_DETECTED: 1 },
        SmokeDetected: { UUID: '76', SMOKE_NOT_DETECTED: 0, SMOKE_DETECTED: 1 },
        HeatingThresholdTemperature: { UUID: '12' },
        CoolingThresholdTemperature: { UUID: '0D' },
        CurrentTemperature: { UUID: '11' },
        CurrentRelativeHumidity: { UUID: '10' },
        RelativeHumidityDehumidifierThreshold: { UUID: 'C9' },
        WaterLevel: { UUID: 'B5' },
        ProgrammableSwitchEvent: { SINGLE_PRESS: 0 },
        PM2_5Density: { UUID: 'C1' },
    },
    Service: {
        Lightbulb: { UUID: '43' },
        Outlet: { UUID: '47' },
        Switch: { UUID: '49' },
        Fan: { UUID: 'B7' },
        GarageDoorOpener: { UUID: '41' },
        WindowCovering: { UUID: '8C' },
        HeaterCooler: { UUID: '7B' },
        AirPurifier: { UUID: 'BB' },
        AirQualitySensor: { UUID: '8D' },
        HumidifierDehumidifier: { UUID: 'BD' },
        HumiditySensor: { UUID: '82' },
        TemperatureSensor: { UUID: '8A' },
        LockMechanism: { UUID: '45' },
        Valve: { UUID: 'D0' },
        IrrigationSystem: { UUID: 'CF' },
        ServiceLabel: { UUID: 'CC' },
        Battery: { UUID: '96' },
        ContactSensor: { UUID: '80' },
        OccupancySensor: { UUID: '86' },
        LightSensor: { UUID: '84' },
        LeakSensor: { UUID: '83' },
        SmokeSensor: { UUID: '87' },
        Doorbell: { UUID: '41' },
        AccessoryInformation: { UUID: '3E' },
        CameraRTPStreamManagement: { UUID: '110' },
        Microphone: { UUID: '112' },
        Speaker: { UUID: '113' },
    },
    Formats: { FLOAT: 'float', UINT32: 'uint32', UINT16: 'uint16' },
    // Homebridge 2 removed the READ/WRITE aliases, so they are left out here too.
    Perms: { PAIRED_READ: 'pr', PAIRED_WRITE: 'pw', NOTIFY: 'ev' },
    // Subset of hap-nodejs HAPStatus + the HapStatusError class, so accessories
    // can signal "No Response" the proper way (throw a HapStatusError from a
    // get/set handler) and tests can assert on it.
    HAPStatus: { SUCCESS: 0, SERVICE_COMMUNICATION_FAILURE: -70402 },
    HapStatusError: class HapStatusError extends Error {
        constructor(hapStatus) {
            super('HapStatusError: ' + hapStatus);
            this.name = 'HapStatusError';
            this.hapStatus = hapStatus;
        }
    },
    // Mirrors hap-nodejs Categories. Intentionally kept faithful to the real
    // enum (no FANLIGHT, no bare DEHUMIDIFIER) so getCategory() regressions are
    // caught here instead of in production (see issue #45).
    Categories: {
        OTHER: 1, BRIDGE: 2, FAN: 3, GARAGE_DOOR_OPENER: 4, LIGHTBULB: 5,
        DOOR_LOCK: 6, OUTLET: 7, SWITCH: 8, THERMOSTAT: 9, SENSOR: 10,
        ALARM_SYSTEM: 11, SECURITY_SYSTEM: 11, DOOR: 12, WINDOW: 13,
        WINDOW_COVERING: 14, PROGRAMMABLE_SWITCH: 15, RANGE_EXTENDER: 16,
        CAMERA: 17, IP_CAMERA: 17, VIDEO_DOORBELL: 18, AIR_PURIFIER: 19,
        AIR_HEATER: 20, AIR_CONDITIONER: 21, AIR_HUMIDIFIER: 22,
        AIR_DEHUMIDIFIER: 23, APPLE_TV: 24, HOMEPOD: 25, SPEAKER: 26,
        AIRPORT: 27, SPRINKLER: 28, FAUCET: 29, SHOWER_HEAD: 30,
        TELEVISION: 31, TARGET_CONTROLLER: 32, ROUTER: 33, AUDIO_RECEIVER: 34,
        TV_SET_TOP_BOX: 35, TV_STREAMING_STICK: 36,
    },
};

function makeMockCharacteristic(initialValue = null) {
    const char = {
        value: initialValue,
        props: { perms: [] },
        updateValue: jest.fn().mockImplementation(function(v) { this.value = v; return this; }),
        onGet: jest.fn().mockReturnThis(),
        onSet: jest.fn().mockReturnThis(),
        on: jest.fn().mockReturnThis(),
        setProps: jest.fn().mockReturnThis(),
        setValue: jest.fn().mockImplementation(function(v) { this.value = v; return this; }),
        addCharacteristic: jest.fn().mockReturnThis(),
    };
    return char;
}

function makeMockService(uuid = 'test-uuid') {
    const char = makeMockCharacteristic();
    return {
        UUID: uuid,
        subtype: null,
        displayName: 'Test Service',
        characteristics: [],
        getCharacteristic: jest.fn().mockReturnValue(char),
        addCharacteristic: jest.fn().mockReturnValue(char),
        addOptionalCharacteristic: jest.fn(),
        removeCharacteristic: jest.fn(),
        updateCharacteristic: jest.fn(),
        setPrimaryService: jest.fn(),
        _mockChar: char,
    };
}

function makeMockAccessory() {
    const service = makeMockService();
    return {
        UUID: 'test-accessory-uuid',
        displayName: 'Test Device',
        category: null,
        services: [],
        context: {},
        on: jest.fn(),
        addService: jest.fn().mockReturnValue(service),
        getService: jest.fn().mockReturnValue(service),
        getServiceById: jest.fn().mockReturnValue(null),
        removeService: jest.fn(),
        configureController: jest.fn(),
        _mockService: service,
    };
}

function makeMockDevice(state = {}, context = {}) {
    const device = {
        connected: true,
        state: { ...state },
        context: {
            name: 'Test Device',
            manufacturer: 'Generic',
            model: 'Generic',
            type: 'simplelight',
            version: '3.3',
            id: '12345678abcdef',
            ...context,
        },
        _connect: jest.fn(),
        once: jest.fn(),
        on: jest.fn(),
        update: jest.fn().mockReturnValue(true),
    };
    return device;
}

function makeMockPlatform() {
    const log = jest.fn();
    log.info = jest.fn();
    log.warn = jest.fn();
    log.error = jest.fn();
    log.debug = jest.fn();

    return {
        log,
        api: {
            hap: HAP,
            versionGreaterOrEqual: jest.fn().mockReturnValue(false),
        },
        registerPlatformAccessories: jest.fn(),
    };
}

// Give the accessory one mock service per HAP service type, each with its own
// characteristics that remember their handlers. `types` are the services it
// already has. Returns a lookup for a characteristic, undefined while its
// service isn't on the accessory.
function mockServicesByType(accessory, types) {
    const services = new Map();
    const addService = type => {
        const characteristics = new Map();
        const service = makeMockService(type.UUID);
        service.getCharacteristic = jest.fn(c => {
            if (!characteristics.has(c)) {
                const characteristic = makeMockCharacteristic(undefined);
                characteristic.onGet = jest.fn(function(fn) { this.get = fn; return this; });
                characteristic.onSet = jest.fn(function(fn) { this.set = fn; return this; });
                characteristics.set(c, characteristic);
            }
            return characteristics.get(c);
        });
        services.set(type, service);
        return service;
    };
    types.forEach(addService);
    accessory.getService = jest.fn(type => services.get(type));
    accessory.addService = jest.fn(addService);
    accessory.removeService = jest.fn(service => {
        for (const [type, s] of services) if (s === service) services.delete(type);
    });
    return (type, characteristic) => services.get(type) && services.get(type).getCharacteristic(characteristic);
}

// Build a BaseAccessory (or subclass) instance without triggering the device lifecycle.
// Pass isNew=false so _registerPlatformAccessory is skipped.
// The device.once/on calls are recorded but not triggered.
function makeInstance(AccessoryClass, deviceState = {}, deviceContext = {}) {
    const platform = makeMockPlatform();
    const accessory = makeMockAccessory();
    const device = makeMockDevice(deviceState, deviceContext);
    const instance = new AccessoryClass(platform, accessory, device, false);
    return { instance, platform, accessory, device };
}

module.exports = { HAP, makeInstance, mockServicesByType, makeMockPlatform, makeMockAccessory, makeMockDevice, makeMockCharacteristic, makeMockService };
