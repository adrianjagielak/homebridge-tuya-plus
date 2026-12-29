const TuyaAccessory = require('./lib/TuyaAccessory');
const TuyaDevice = require('./lib/TuyaDevice');
const TuyaGateway = require('./lib/TuyaGateway');
const TuyaDiscovery = require('./lib/TuyaDiscovery');
const TuyaCloudApi = require('./lib/TuyaCloudApi');
const TuyaCloudMessaging = require('./lib/TuyaCloudMessaging');
const {
  redactText,
  describeError,
  describeStack,
} = require('./lib/LogRedaction');

const OutletAccessory = require('./lib/OutletAccessory');
const OccupancySensorAccessory = require('./lib/OccupancySensorAccessory');
const SimpleLightAccessory = require('./lib/SimpleLightAccessory');
const MultiOutletAccessory = require('./lib/MultiOutletAccessory');
const CustomMultiOutletAccessory = require('./lib/CustomMultiOutletAccessory');
const CustomMultiLightAccessory = require('./lib/CustomMultiLightAccessory');
const MultiLightAccessory = require('./lib/MultiLightAccessory');
const SeparateGangsAccessory = require('./lib/SeparateGangsAccessory');
const RGBTWLightAccessory = require('./lib/RGBTWLightAccessory');
const RGBTWOutletAccessory = require('./lib/RGBTWOutletAccessory');
const TWLightAccessory = require('./lib/TWLightAccessory');
const AirConditionerAccessory = require('./lib/AirConditionerAccessory');
const AirPurifierAccessory = require('./lib/AirPurifierAccessory');
const DehumidifierAccessory = require('./lib/DehumidifierAccessory');
const ConvectorAccessory = require('./lib/ConvectorAccessory');
const GarageDoorAccessory = require('./lib/GarageDoorAccessory');
const SimpleGarageDoorAccessory = require('./lib/SimpleGarageDoorAccessory');
const WledDimmerAccessory = require('./lib/WledDimmerAccessory');
const SimpleDimmerAccessory = require('./lib/SimpleDimmerAccessory');
const SimpleDimmer2Accessory = require('./lib/SimpleDimmer2Accessory');
const SimpleBlindsAccessory = require('./lib/SimpleBlindsAccessory');
const SimpleHeaterAccessory = require('./lib/SimpleHeaterAccessory');
const SimpleFanAccessory = require('./lib/SimpleFanAccessory');
const SimpleFanLightAccessory = require('./lib/SimpleFanLightAccessory');
const SwitchAccessory = require('./lib/SwitchAccessory');
const ValveAccessory = require('./lib/ValveAccessory');
const IrrigationSystemAccessory = require('./lib/IrrigationSystemAccessory');
const OilDiffuserAccessory = require('./lib/OilDiffuserAccessory');
const DoorbellAccessory = require('./lib/DoorbellAccessory');
const VerticalBlindsWithTilt = require('./lib/VerticalBlindsWithTilt');
const PercentBlindsAccessory = require('./lib/PercentBlindsAccessory');
const ContactSensorAccessory = require('./lib/ContactSensorAccessory');
const SmokeSensorAccessory = require('./lib/SmokeSensorAccessory');
const LeakSensorAccessory = require('./lib/LeakSensorAccessory');
const IRBlasterAccessory = require('./lib/IRBlasterAccessory');
const IRAirConditionerAccessory = require('./lib/IRAirConditionerAccessory');

const PLUGIN_NAME = 'homebridge-tuya-plus';
// Must remain 'TuyaLan', the name homebridge-tuya registers. Homebridge hands a
// plugin's cached accessories over to its successor by platform name; under any
// other name it removes them as orphaned when a user switches to this plugin.
const PLATFORM_NAME = 'TuyaLan';
// Seed used to derive accessory UUIDs. Must remain 'homebridge-tuya' so that
// devices already paired with HomeKit keep their existing identity (names,
// rooms, automations).
const UUID_SEED = 'homebridge-tuya';
const DEFAULT_DISCOVER_TIMEOUT = 60000;
const CLOUD_CREDENTIALS = [
  'accessId',
  'accessKey',
  'username',
  'password',
  'countryCode',
];

// Services that HAP and its camera controller answer themselves, by their name in
// HAP. They don't depend on what a device reports.
const HAP_SERVICES = [
  'AccessoryInformation',
  'CameraRTPStreamManagement',
  'Microphone',
  'Speaker',
];

// Characteristics that say what an accessory is, not what its device is doing. They
// can always be read: HAP would replace failed ones with their defaults when HomeKit
// asks for all accessories, which makes a zone a nameless valve that isn't set up.
const DESCRIPTIONS = ['ConfiguredName', 'IsConfigured', 'ValveType'];

const CLASS_DEF = {
  occupancysensor: OccupancySensorAccessory,
  outlet: OutletAccessory,
  simplelight: SimpleLightAccessory,
  rgbtwlight: RGBTWLightAccessory,
  rgbtwoutlet: RGBTWOutletAccessory,
  twlight: TWLightAccessory,
  multioutlet: MultiOutletAccessory,
  custommultioutlet: CustomMultiOutletAccessory,
  custommultilight: CustomMultiLightAccessory,
  multilight: MultiLightAccessory,
  airconditioner: AirConditionerAccessory,
  irairconditioner: IRAirConditionerAccessory,
  airpurifier: AirPurifierAccessory,
  dehumidifier: DehumidifierAccessory,
  convector: ConvectorAccessory,
  garagedoor: GarageDoorAccessory,
  simplegaragedoor: SimpleGarageDoorAccessory,
  simpledimmer: SimpleDimmerAccessory,
  wleddimmer: WledDimmerAccessory,
  simpledimmer2: SimpleDimmer2Accessory,
  simpleblinds: SimpleBlindsAccessory,
  simpleheater: SimpleHeaterAccessory,
  switch: SwitchAccessory,
  fan: SimpleFanAccessory,
  fanlight: SimpleFanLightAccessory,
  watervalve: ValveAccessory,
  irrigationsystem: IrrigationSystemAccessory,
  oildiffuser: OilDiffuserAccessory,
  doorbell: DoorbellAccessory,
  verticalblindswithtilt: VerticalBlindsWithTilt,
  percentblinds: PercentBlindsAccessory,
  contactsensor: ContactSensorAccessory,
  smokesensor: SmokeSensorAccessory,
  leaksensor: LeakSensorAccessory,
  irblaster: IRBlasterAccessory,
};

let Characteristic,
  Formats,
  Perms,
  Categories,
  PlatformAccessory,
  Service,
  AdaptiveLightingController,
  HapStatusError,
  HAPStatus,
  UUID;

// Lenient boolean coercion for platform-level config flags, mirroring
// BaseAccessory._coerceBoolean so the same true / 'true' / 1 spellings users
// already use on device options are accepted on top-level options too.
function coerceBoolean(value, defaultValue) {
  const df = defaultValue || false;
  return typeof value === 'boolean'
    ? value
    : typeof value === 'string'
      ? value.toLowerCase().trim() === 'true'
      : typeof value === 'number'
        ? value !== 0
        : df;
}

// The gangs a device shows as accessories of their own, or null when the whole
// device is one accessory. Throws when its type or gangs are not valid.
function getSeparateGangs(device, deviceUUID) {
  const Accessory = CLASS_DEF[('' + device.type).trim().toLowerCase()];
  if (!Accessory) throw new Error(`Unknown device type ${device.type}`);
  if (!Accessory.getGangs) return null;
  if (
    Accessory !== MultiLightAccessory &&
    !coerceBoolean(device.separateAccessories)
  )
    return null;
  return SeparateGangsAccessory.listGangs(Accessory, device, deviceUUID, UUID);
}

// Config text for an AccessoryInformation field, or '' when it is missing or too
// short: HAP-NodeJS refuses a model or serial number under two characters.
function toInfoText(value, minLength = 1) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).trim();
  return text.length >= minLength ? text : '';
}

// Return a drop-in replacement for the Homebridge logger whose .debug() emits
// at info level instead, leaving every other method (and the callable form)
// untouched. Wrapping the platform's logger once and threading it down to every
// device/accessory/cloud component promotes the plugin's whole debug stream to
// info, so users can capture its verbose protocol/state logging without turning
// on Homebridge's global debug mode (debug.logDebugAsInfo).
function promoteDebugToInfo(log) {
  const wrapped = (...args) => log(...args);
  for (const key of ['info', 'warn', 'error', 'log']) {
    if (typeof log[key] === 'function')
      wrapped[key] = (...args) => log[key](...args);
  }
  wrapped.debug = (...args) => log.info(...args);
  if ('prefix' in log) wrapped.prefix = log.prefix;
  return wrapped;
}

module.exports = function (homebridge) {
  ({
    platformAccessory: PlatformAccessory,
    hap: {
      Characteristic,
      Formats,
      Perms,
      Categories,
      Service,
      AdaptiveLightingController,
      HapStatusError,
      HAPStatus,
      uuid: UUID,
    },
  } = homebridge);

  homebridge.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, TuyaLan, true);
};

// For the tests that compare the device types with config.schema.json.
module.exports.CLASS_DEF = CLASS_DEF;

class TuyaLan {
  constructor(...props) {
    [this.log, this.config, this.api] = [...props];

    // Apply before anything logs so the very first lines already honour it.
    if (this.config && coerceBoolean(this._debugConfig().logDebugAsInfo)) {
      this.log = promoteDebugToInfo(this.log);
      this.log.info(
        'debug.logDebugAsInfo is set: routing all debug logging to info.',
      );
    }

    this.cachedAccessories = new Map();
    // The PlatformAccessories of each device; more than one for separate gangs.
    this._accessoriesByDevice = new WeakMap();
    // One TuyaDevice per configured device, keyed by Tuya id, so discovery can
    // hand each its LAN target once it's found on the network.
    this.tuyaDevices = new Map();
    // Gateways from the optional top-level `gateways` list, keyed by Tuya id.
    // Each owns the one LAN connection its sub-devices share.
    this.gateways = new Map();
    // A SINGLE shared Tuya Cloud session (OpenAPI token + realtime MQTT) for the
    // whole platform — the global fallback every device can lean on. Stays null
    // unless cloud credentials are configured.
    this.cloudApi = null;
    this.cloudMessaging = null;
    // Kept on the platform, not api.hap: HAP-NodeJS 2.3.0 (Homebridge 2.5)
    // made the hap export non-extensible, so assigning to it throws on startup.
    this.EnergyCharacteristics = require('./lib/EnergyCharacteristics')(
      this.api.hap,
    );

    if (!this.config || !this.config.devices) {
      this.log(
        'No devices found. Check that you have specified them in your config.json file.',
      );
      return false;
    }

    this._setExpectedAccessories();

    this.api.on('didFinishLaunching', () => {
      this.discoverDevices();
    });
  }

  // Every other cached accessory is removed, and HomeKit then forgets its room
  // and automations. A mistake in a device's settings must not cost the user
  // that, so while there is one, all of the device's accessories are kept.
  _setExpectedAccessories() {
    this._expectedUUIDs = [];
    this._unusableDeviceUUIDs = [];
    const seenUUIDs = new Set(); // discoverDevices() ignores duplicates as well

    this.config.devices.forEach((device) => {
      // Trimmed like in discoverDevices(), or a space pasted along with the ID
      // would get the device's accessories removed on every restart.
      const deviceId = ('' + device.id).trim();
      const deviceUUID = UUID.generate(
        UUID_SEED + (device.fake ? ':fake:' : ':') + deviceId,
      );
      if (seenUUIDs.has(deviceUUID)) return;
      seenUUIDs.add(deviceUUID);

      let gangs = null;
      try {
        gangs = getSeparateGangs(device, deviceUUID);
      } catch (ex) {
        this._unusableDeviceUUIDs.push(deviceUUID);
      }
      if (gangs) this._expectedUUIDs.push(...gangs.map((gang) => gang.UUID));
      else this._expectedUUIDs.push(deviceUUID);
    });
  }

  _isExpected(accessory) {
    // also checks null objects or empty config - this._expectedUUIDs
    if (!(accessory instanceof PlatformAccessory) || !this._expectedUUIDs)
      return false;
    return (
      this._expectedUUIDs.includes(accessory.UUID) ||
      this._unusableDeviceUUIDs.includes(accessory.context?.deviceUUID)
    );
  }

  discoverDevices() {
    // Bring up the single shared cloud session first, so every device that opts
    // into (or falls back to) the cloud shares one token and one MQTT stream.
    this._setupCloudSession();

    this._setupGateways();

    const lanDeviceIds = []; // ids we still want to find on the LAN
    const subDeviceIds = []; // ids reached through a gateway
    const connectedDevices = []; // ids discovered on the LAN
    const fakeDevices = [];
    const seenUUIDs = new Set(); // accessory UUIDs already configured this run

    this.config.devices.forEach((device) => {
      try {
        device.id = ('' + device.id).trim();
        // Cloud-only devices don't need a local key; only trim when present.
        if (device.key != null) device.key = ('' + device.key).trim();
        if (device.gatewayId != null)
          device.gatewayId = ('' + device.gatewayId).trim();
        if (device.cid != null) device.cid = ('' + device.cid).trim();
        device.type = ('' + device.type).trim();

        device.ip = ('' + (device.ip || '')).trim();
      } catch (ex) {}

      if (!device.type)
        return this.log.error(
          "%s (%s) doesn't have a type defined.",
          device.name || 'Unnamed device',
          device.id,
        );
      if (!CLASS_DEF[device.type.toLowerCase()])
        return this.log.error(
          "%s (%s) doesn't have a valid type defined.",
          device.name || 'Unnamed device',
          device.id,
        );

      // Two config entries that resolve to the same accessory UUID (the same
      // Tuya id, real or fake) make addAccessory process that UUID twice. The
      // second pass reads back the accessory wrapper the first pass cached
      // instead of a PlatformAccessory and crashes the child bridge while
      // trying to unregister it. Keep the first entry; skip the rest.
      const uuid = UUID.generate(
        UUID_SEED + (device.fake ? ':fake:' : ':') + device.id,
      );
      if (seenUUIDs.has(uuid))
        return this.log.warn(
          '%s (%s) is configured more than once; ignoring the duplicate entry.',
          device.name || 'Unnamed device',
          device.id,
        );
      seenUUIDs.add(uuid);

      if (device.fake) {
        fakeDevices.push({ name: device.id.slice(8), ...device });
        return;
      }

      const tuyaDevice = this._createDevice({
        name: device.id.slice(8),
        ...device,
      });
      this.tuyaDevices.set(device.id, tuyaDevice);
      this.addAccessory(tuyaDevice);

      // The config UI can save untouched fields as empty strings, so blank means
      // not set. A leftover cid (the UI hides it without a gatewayId) must not
      // take a device with its own key off the LAN either.
      if (device.gatewayId || (device.cid && !device.key)) {
        if (this._attachToGateway(device, tuyaDevice))
          subDeviceIds.push(device.id);
        return;
      }

      // A device with a local key can be reached on the LAN, so it wants
      // discovery; the cloud, when configured, is its fallback. A device with
      // no key is cloud-only (e.g. a battery-powered "sleepy" unit) and relies
      // on the cloud session to be reachable at all.
      if (device.key) lanDeviceIds.push(device.id);
      else if (!this.cloudApi)
        this.log.error(
          '%s (%s) has no local key and no Tuya Cloud session is configured, so it can\'t be reached. Add a key for LAN control, or a top-level "cloud" block.',
          tuyaDevice.context.name,
          device.id,
        );
    });

    fakeDevices.forEach((config) => {
      this.log.info('Adding fake device: %s', config.name);
      this.addAccessory(
        new TuyaAccessory({
          ...config,
          log: this.log,
          UUID: UUID.generate(UUID_SEED + ':fake:' + config.id),
          connect: false,
        }),
      );
    });

    const gatewayIds = [...this.gateways.values()]
      .filter((gateway) => gateway.subDevices.size)
      .map((gateway) => gateway.context.id);

    // A gateway can be an accessory as well (e.g. a hub with a siren). It accepts
    // a single local connection, so that device uses the gateway's.
    const ownConnectionIds = lanDeviceIds.filter((deviceId) => {
      if (!gatewayIds.includes(deviceId)) return true;
      this.gateways
        .get(deviceId)
        .shareConnection(this.tuyaDevices.get(deviceId));
      return false;
    });

    if (lanDeviceIds.length === 0 && gatewayIds.length === 0) {
      if (this.tuyaDevices.size === 0 && fakeDevices.length === 0)
        this.log.error('No valid configured devices found.');
      return; // cloud-only (or empty) configuration: nothing to discover over the LAN
    }

    // Debug switch: pretend LAN discovery fails for every device so the whole
    // platform runs over the Tuya Cloud fallback — a way to exercise the cloud
    // path end-to-end without taking devices off the LAN. We simply never start
    // discovery (and never attach a LAN backend), leaving the cloud session each
    // device was already wired with as its only transport. Useless without a
    // configured cloud session — the affected devices then have no transport at
    // all, so say so per device rather than failing silently.
    if (coerceBoolean(this._debugConfig().forceCloudFallback)) {
      this.log.warn(
        'debug.forceCloudFallback is set: skipping LAN discovery; every device is forced onto the Tuya Cloud fallback.',
      );
      [...lanDeviceIds, ...subDeviceIds].forEach((deviceId) => {
        const tuyaDevice = this.tuyaDevices.get(deviceId);
        if (!tuyaDevice) return;
        if (tuyaDevice.cloud) {
          this.log.info(
            'Forcing %s (%s) onto the Tuya Cloud fallback (debug.forceCloudFallback).',
            tuyaDevice.context.name,
            deviceId,
          );
        } else {
          this.log.error(
            'debug.forceCloudFallback is set but %s (%s) has no Tuya Cloud session, so it can\'t be reached.',
            tuyaDevice.context.name,
            deviceId,
          );
        }
      });
      return;
    }

    this.log.info('Starting discovery...');

    TuyaDiscovery.start({
      ids: [...ownConnectionIds, ...gatewayIds],
      log: this.log,
    }).on(
      'discover',
      (config) => {
        if (!config || !config.id) return;
        const gateway = this.gateways.get(config.id);
        if (gatewayIds.includes(config.id)) {
          if (connectedDevices.includes(config.id)) return;
          connectedDevices.push(config.id);
          this.log.info(
            'Discovered gateway %s (%s, %s) for %d sub-device(s).',
            gateway.context.name,
            config.id,
            config.version,
            gateway.subDevices.size,
          );
          gateway.start({ ip: config.ip, version: config.version });
          return;
        }
        const tuyaDevice = this.tuyaDevices.get(config.id);
        if (!tuyaDevice) {
          if (!gateway) this._warnUnconfiguredDevice(config);
          return;
        }
        if (connectedDevices.includes(config.id)) return;

        connectedDevices.push(config.id);

        this.log.info(
          'Discovered %s (%s) identified as %s (%s)',
          tuyaDevice.context.name,
          config.id,
          tuyaDevice.context.type,
          config.version,
        );

        // The version broadcast by the device wins over a configured `version`,
        // but `forceVersion` overrides everything; attachLan applies that order.
        tuyaDevice.attachLan({ ip: config.ip, version: config.version });
      },
    );

    setTimeout(() => {
      gatewayIds.forEach((gatewayId) => {
        if (connectedDevices.includes(gatewayId)) return;
        const gateway = this.gateways.get(gatewayId);
        if (gateway.context.ip) {
          this.log.info(
            'Failed to discover gateway %s (%s) in time but will connect via %s.',
            gateway.context.name,
            gatewayId,
            redactText(gateway.context.ip),
          );
          gateway.start();
        } else if (this.cloudApi) {
          this.log.info(
            'Failed to discover gateway %s (%s) on the LAN; its sub-devices will run over the Tuya Cloud fallback.',
            gateway.context.name,
            gatewayId,
          );
        } else {
          this.log.warn(
            'Failed to discover gateway %s (%s) in time but will keep looking.',
            gateway.context.name,
            gatewayId,
          );
        }
      });

      ownConnectionIds.forEach((deviceId) => {
        if (connectedDevices.includes(deviceId)) return;

        const tuyaDevice = this.tuyaDevices.get(deviceId);
        if (!tuyaDevice) return;

        if (tuyaDevice.context.ip) {
          this.log.info(
            'Failed to discover %s (%s) in time but will connect via %s.',
            tuyaDevice.context.name,
            deviceId,
            redactText(tuyaDevice.context.ip),
          );
          tuyaDevice.attachLan({ ip: tuyaDevice.context.ip });
        } else if (tuyaDevice.cloud) {
          this.log.info(
            'Failed to discover %s (%s) on the LAN; it will run over the Tuya Cloud fallback.',
            tuyaDevice.context.name,
            deviceId,
          );
        } else {
          this.log.warn(
            'Failed to discover %s (%s) in time but will keep looking.',
            tuyaDevice.context.name,
            deviceId,
          );
        }
      });
    }, this.config.discoverTimeout ?? DEFAULT_DISCOVER_TIMEOUT);
  }

  // The optional top-level `gateways` list: hubs (Bluetooth mesh, Zigbee) whose
  // sub-devices are reached through the gateway's own LAN connection. An entry
  // here only carries the connection details; it doesn't create an accessory.
  _setupGateways() {
    const gateways = Array.isArray(this.config.gateways)
      ? this.config.gateways
      : [];
    gateways.forEach((config) => {
      if (!config || typeof config !== 'object') return;
      const id = ('' + (config.id || '')).trim();
      const key = ('' + (config.key || '')).trim();
      const name = ('' + (config.name || '')).trim() || 'Gateway ' + id.slice(-4);
      if (!id || !key)
        return this.log.error(
          'Gateway %s needs both an id and a local key; its sub-devices will use the Tuya Cloud fallback if configured.',
          id || config.name || '(unnamed)',
        );
      if (this.gateways.has(id))
        return this.log.warn(
          'Gateway %s is configured more than once; ignoring the duplicate entry.',
          id,
        );
      this.gateways.set(
        id,
        new TuyaGateway({
          id,
          key,
          name,
          ip: ('' + (config.ip || '')).trim(),
          version: config.version,
          forceVersion: config.forceVersion,
          log: this.log,
        }),
      );
    });
  }

  // Returns true when the device now reaches the LAN through its gateway.
  _attachToGateway(device, tuyaDevice) {
    const name = tuyaDevice.context.name;
    const gatewayId = ('' + (device.gatewayId || '')).trim();
    const gateway = this.gateways.get(gatewayId);
    let problem;
    if (!gatewayId || !TuyaGateway.normalizeCid(device.cid))
      problem = 'needs both gatewayId and cid to be reached through a gateway';
    else if (!gateway)
      problem = `uses gateway ${gatewayId}, which is missing or incomplete in the "gateways" list`;

    let subDevice = null;
    if (!problem) {
      subDevice = gateway.addSubDevice({ cid: device.cid, name });
      if (!subDevice)
        problem = `shares cid ${device.cid} with another device on gateway ${gatewayId}`;
    }

    if (problem) {
      this.log.error(
        '%s (%s) %s.%s',
        name,
        device.id,
        problem,
        tuyaDevice.cloud ? ' It will use the Tuya Cloud fallback.' : '',
      );
      return false;
    }

    tuyaDevice.attachSubDevice(subDevice);
    return true;
  }

  // The undocumented top-level `debug` block holds switches that only matter
  // when developing or testing the plugin (e.g. forcing the Tuya Cloud path).
  // config.schema.json lists each switch, since the Homebridge UI deletes what it
  // doesn't know when it saves, but shows it only when the config already has it.
  // Always returns an object so callers can read a flag without first guarding
  // for the block's presence.
  _debugConfig() {
    return this.config.debug && typeof this.config.debug === 'object'
      ? this.config.debug
      : {};
  }

  // A device showed up on the LAN that isn't in the user's config. When the
  // optional cloud session is available we look the device up there first, so
  // the warning can name it (and hint at its product/category) and the user
  // can tell which physical device still needs configuring — far more useful
  // than a bare id@ip. If there's no cloud session, or the lookup fails (the
  // device belongs to another account, the device-management API isn't
  // authorised, the network is down, …), fall back to the plain warning.
  // Never throws: enrichment is best-effort and must not disrupt discovery.
  async _warnUnconfiguredDevice(config) {
    const bareWarning = () =>
      this.log.warn(
        'Discovered a device that has not been configured yet (%s@%s).',
        config.id,
        redactText(config.ip),
      );

    if (!this.cloudApi) return bareWarning();

    let info;
    try {
      info = await this.cloudApi.getDeviceInfo(config.id);
    } catch (ex) {
      this.log.debug(
        'Tuya Cloud lookup for unconfigured device %s failed: %s',
        config.id,
        describeError(ex),
      );
    }
    if (!info || !info.name) return bareWarning();

    const details = [];
    if (info.product_name) details.push(info.product_name);
    if (info.category) details.push(`category ${info.category}`);

    this.log.warn(
      'Discovered a device that has not been configured yet: %s%s (%s@%s).',
      `"${info.name}"`,
      details.length ? ` — ${details.join(', ')}` : '',
      config.id,
      redactText(config.ip),
    );
  }

  /* ------------------------------------------------------------------ *
   *  Tuya Cloud — a single, global fallback session.
   *
   *  This plugin stays LAN-first: every device is controlled locally when it
   *  can be. When a top-level `cloud` block is configured, the plugin keeps one
   *  shared Tuya Cloud session alive in the background, and every device gains a
   *  transparent cloud fallback for the moments the LAN can't be reached (a
   *  flaky connection, or a battery-powered "sleepy" device that never appears
   *  on the LAN at all). It's all opt-in — without `cloud`, nothing here runs.
   * ------------------------------------------------------------------ */

  _setupCloudSession() {
    const cloudCfg =
      this.config.cloud && typeof this.config.cloud === 'object'
        ? this.config.cloud
        : null;
    if (!cloudCfg) return; // no cloud block: the plugin runs purely on the LAN
    // The Homebridge UI's settings form saves the default region and app even
    // when nobody set up the cloud. That isn't a half-finished cloud setup.
    if (!CLOUD_CREDENTIALS.some((key) => cloudCfg[key])) return;

    if (!cloudCfg.accessId || !cloudCfg.accessKey) {
      return this.log.error(
        'A "cloud" block is present but is missing accessId/accessKey, so the Tuya Cloud fallback is disabled. See the wiki: Tuya Cloud Setup.',
      );
    }

    this.cloudApi = new TuyaCloudApi({
      ...cloudCfg,
      log: this.log,
      logHttp: coerceBoolean(this._debugConfig().logCloudHttp),
    });
    this.cloudMessaging = new TuyaCloudMessaging({
      api: this.cloudApi,
      log: this.log,
    });

    this.log.info(
      'Tuya Cloud fallback enabled via %s.',
      redactText(this.cloudApi.endpoint),
    );
  }

  _createDevice(device) {
    // The one shared cloud session, when configured, backs every device as its
    // fallback. There is no per-device cloud configuration.
    const usesCloud = !!this.cloudApi;
    return new TuyaDevice({
      ...device,
      cloudApi: usesCloud ? this.cloudApi : undefined,
      messaging: usesCloud ? this.cloudMessaging : undefined,
      cloudStartDelay: usesCloud ? this._nextCloudStartDelay() : 0,
      logStateChanges: coerceBoolean(this._debugConfig().logStateChanges),
      log: this.log,
      UUID: UUID.generate(UUID_SEED + ':' + device.id),
      connect: false,
    });
  }

  // Spread the cloud devices' first reads over a few seconds so a large install
  // doesn't fire dozens of OpenAPI calls at once and trip Tuya's per-second rate
  // limit at startup.
  _nextCloudStartDelay() {
    this._cloudStartCount = (this._cloudStartCount || 0) + 1;
    return Math.min(15000, (this._cloudStartCount - 1) * 300);
  }

  registerPlatformAccessories(platformAccessories) {
    const accessories = Array.isArray(platformAccessories)
      ? platformAccessories
      : [platformAccessories];
    accessories.forEach((accessory) => this._answerNoResponse(accessory));
    this.api.registerPlatformAccessories(
      PLUGIN_NAME,
      PLATFORM_NAME,
      accessories,
    );
  }

  configureAccessory(accessory) {
    if (this._isExpected(accessory)) {
      this.cachedAccessories.set(accessory.UUID, accessory);
      this._repairEnergyPermissions(accessory);
      this._answerNoResponse(accessory);
      this.log.debug(
        '%s answers "No Response" until its device has reported its state',
        accessory.displayName,
      );
    } else {
      /*
       * Irrespective of this unregistering, Homebridge continues
       * to "_prepareAssociatedHAPAccessory" and "addBridgedAccessory".
       * This timeout will hopefully remove the accessory after that has happened.
       */
      setTimeout(() => {
        this.removeAccessory(accessory);
      }, 1000);
    }
  }

  // An accessory sets its handlers with the first report of its device. Without them,
  // HAP answers reads with old or default values and accepts commands that go nowhere,
  // such as switching off a heater that isn't connected yet. So until then these
  // placeholders answer "No Response". They stay if the device never comes back or
  // can't be set up.
  _answerNoResponse(accessory) {
    const noResponse = () => {
      throw this._noResponseError();
    };
    this._getDeviceCharacteristics(accessory).forEach((characteristic) => {
      characteristic.onGet(
        this._isDescription(characteristic)
          ? () => characteristic.value
          : noResponse,
      );
      if (characteristic.props.perms.includes(Perms.PAIRED_WRITE))
        characteristic.onSet(noResponse);
    });
  }

  // Has to be called before the accessory listens for the first change itself, so that
  // the placeholders are gone when it sets its own handlers. One that is left would win
  // over what an accessory adds with on('get') or on('set').
  //
  // With the cloud as a fallback, a device that is out of reach has a first change too,
  // just without any state (see TuyaDevice). From then on it's the accessory's handlers
  // that answer "No Response", as they do whenever the device can't be reached.
  _removePlaceholdersOnFirstReport(device, accessories) {
    this._accessoriesByDevice.set(device, accessories);
    device.once('change', () => {
      const characteristics = accessories.flatMap((accessory) =>
        this._getDeviceCharacteristics(accessory),
      );
      const readings = characteristics.filter(
        ({ props }) => !props.perms.includes(Perms.PAIRED_WRITE),
      );
      const mainControls = accessories
        .flatMap(({ services }) => services)
        .map((service) =>
          service.characteristics.find(
            (characteristic) =>
              characteristics.includes(characteristic) &&
              !readings.includes(characteristic),
          ),
        );

      characteristics.forEach((characteristic) => {
        characteristic.removeOnGet();
        characteristic.removeOnSet();
        // A failed request leaves its error on a characteristic until that gets a
        // value or a handler. The accessory doesn't give one to all of them, such as
        // the obstruction sensor of a garage door or what an option that is off now
        // has added, so the error is cleared here. Only a service whose main control
        // isn't handled either has nothing behind it, and keeps it.
        const keepsError =
          mainControls.includes(characteristic) ||
          (!device.connected && readings.includes(characteristic));
        characteristic.updateValue(
          keepsError ? this._noResponseError() : characteristic.value,
        );
      });
      if (device.connected) return;

      // The readings nothing sets have to wait until the state is known to be current.
      const events = ['change', 'readable', 'reachable'];
      const showReadings = () => {
        if (!device.connected) return;
        events.forEach((event) => device.removeListener(event, showReadings));
        // The value has stayed, so that a different one still counts as a change.
        readings.forEach((reading) => reading.updateValue(reading.value));
      };
      events.forEach((event) => device.on(event, showReadings));
    });
  }

  _noResponseError() {
    return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  _isDescription({ UUID: uuid }) {
    return DESCRIPTIONS.some((name) => Characteristic[name].UUID === uuid);
  }

  // Everything that shows or controls the state of a device. That leaves out what
  // never changes, such as the name of a service, and the button of a doorbell:
  // updating its event, even with the same value, would ring it.
  _getDeviceCharacteristics(accessory) {
    const hapServiceUUIDs = HAP_SERVICES.map((name) => Service[name].UUID);
    return accessory.services
      .filter((service) => !hapServiceUUIDs.includes(service.UUID))
      .flatMap((service) => service.characteristics)
      .filter(
        ({ UUID: uuid, props }) =>
          uuid !== Characteristic.ProgrammableSwitchEvent.UUID &&
          Array.isArray(props?.perms) &&
          (props.perms.includes(Perms.NOTIFY) ||
            props.perms.includes(Perms.PAIRED_WRITE)),
      );
  }

  // On Homebridge 2, versions up to 4.16.0 declared the energy characteristics
  // with the removed Perms.READ, and the accessory cache kept the resulting null.
  // Homebridge 2.5+ hides an accessory with such a permission from HomeKit, so
  // it has to be corrected on the restored accessory as well.
  _repairEnergyPermissions(accessory) {
    const energyUUIDs = Object.values(this.EnergyCharacteristics).map(
      (energyCharacteristic) => energyCharacteristic.UUID,
    );
    accessory.services.forEach((service) => {
      service.characteristics
        .filter((characteristic) => energyUUIDs.includes(characteristic.UUID))
        .forEach((characteristic) =>
          characteristic.setProps({ perms: [Perms.PAIRED_READ, Perms.NOTIFY] }),
        );
    });
  }

  addAccessory(device) {
    const deviceConfig = device.context;
    const Accessory = CLASS_DEF[(deviceConfig.type || '').toLowerCase()];
    const category = Accessory.getCategory(Categories);
    const info = this._getAccessoryInformation(deviceConfig);

    try {
      const gangs = getSeparateGangs(deviceConfig, deviceConfig.UUID);
      if (gangs) return this._addSeparateGangs(device, gangs, category, info);

      const { accessory, isNew } = this._restoreOrCreateAccessory(
        deviceConfig,
        category,
        info,
      );
      this._removePlaceholdersOnFirstReport(device, [accessory]);
      this.cachedAccessories.set(
        deviceConfig.UUID,
        new Accessory(this, accessory, device, isNew),
      );
    } catch (ex) {
      this.reportSetupFailure(device, ex);
    }
  }

  _addSeparateGangs(device, gangs, category, info) {
    gangs.forEach((gang) => {
      const serialNumber = `${info.serialNumber}-${gang.dp}`;
      const { accessory, isNew } = this._restoreOrCreateAccessory(
        gang,
        category,
        { ...info, serialNumber },
      );
      // How _isExpected() recognises the gangs of a misconfigured device.
      accessory.context.deviceUUID = device.context.UUID;
      Object.assign(gang, { accessory, isNew });
    });

    this._removePlaceholdersOnFirstReport(
      device,
      gangs.map(({ accessory }) => accessory),
    );
    const separateGangs = new SeparateGangsAccessory(this, gangs, device);
    gangs.forEach((gang) => {
      this.cachedAccessories.set(gang.UUID, separateGangs);
    });
  }

  // `config` holds the accessory's configured name and its UUID.
  _restoreOrCreateAccessory(config, expectedCategory, info) {
    let accessory = this.cachedAccessories.get(config.UUID),
      isNew = false;

    // Only treat a cached accessory as a "different type" when we actually
    // have a category to compare against. If getCategory() resolves to
    // undefined (e.g. an unknown HAP category constant), HomeKit stores the
    // accessory as Categories.OTHER, so an undefined expectation would never
    // match and we would needlessly unregister & recreate the accessory on
    // every restart — wiping its HomeKit identity (name, room, automations).
    if (
      accessory &&
      expectedCategory !== undefined &&
      accessory.category !== expectedCategory
    ) {
      this.log.info(
        '%s has a different type (%s vs %s)',
        accessory.displayName,
        accessory.category,
        expectedCategory,
      );
      this.removeAccessory(accessory);
      accessory = null;
    }

    if (!accessory) {
      accessory = new PlatformAccessory(
        config.name,
        config.UUID,
        expectedCategory,
      );
      isNew = true;
    }

    this._updateAccessoryInformation(accessory, info);

    if (accessory.displayName !== config.name) {
      this.log.info(
        'Configuration name %s differs from cached displayName %s. Updating cached displayName to %s ',
        config.name,
        accessory.displayName,
        config.name,
      );
      accessory.displayName = config.name;
    }

    return { accessory, isNew };
  }

  // Accessories throw when a device's settings can't be used. Left uncaught, one
  // such device would stop Homebridge, and every other accessory with it.
  reportSetupFailure(device, ex) {
    // The accessory is only half built, so it must not act on state reports or
    // answer HomeKit.
    device.removeAllListeners('change');
    (this._accessoriesByDevice.get(device) || []).forEach((accessory) =>
      this._answerNoResponse(accessory),
    );
    this.log.error(
      '%s (%s) could not be set up, so it will not work in HomeKit: %s',
      device.context.name,
      device.context.id,
      describeError(ex),
    );
    this.log.debug(describeStack(ex));
  }

  _getAccessoryInformation(deviceConfig) {
    const { id, manufacturer, model, serialNumber, firmwareVersion } =
      deviceConfig;

    // HomeKit expects x[.y[.z]], but HAP-NodeJS passes on any string unchecked.
    // A "v" prefix is dropped, as versions are often written that way.
    const firmwareText = toInfoText(firmwareVersion);
    const [, firmwareRevision] =
      /^v?(\d+(?:\.\d+){0,2})$/i.exec(firmwareText) || [];
    if (firmwareText && !firmwareRevision)
      this.log.warn(
        '%s: ignoring firmwareVersion "%s"; HomeKit needs a version number like 1.2.3.',
        deviceConfig.name,
        firmwareText,
      );

    return {
      manufacturer: toInfoText(manufacturer) || 'Unknown',
      model: toInfoText(model, 2) || 'Unknown',
      serialNumber:
        toInfoText(serialNumber, 2) ||
        toInfoText(id.slice(8), 2) ||
        'Default-SerialNumber',
      firmwareRevision,
    };
  }

  // Runs on every start, not only for new accessories: a cached accessory would
  // otherwise never pick up config changes, and Homebridge resets the cached
  // firmware revision at startup (which is also what undoes a removed option).
  _updateAccessoryInformation(accessory, info) {
    const service = accessory
      .getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, info.manufacturer)
      .setCharacteristic(Characteristic.Model, info.model)
      .setCharacteristic(Characteristic.SerialNumber, info.serialNumber);
    if (info.firmwareRevision)
      service.setCharacteristic(
        Characteristic.FirmwareRevision,
        info.firmwareRevision,
      );
  }

  removeAccessory(homebridgeAccessory) {
    if (!homebridgeAccessory) return;

    // Only real PlatformAccessory instances can be unregistered. cachedAccessories
    // also holds accessory wrappers (set by addAccessory), and Homebridge throws a
    // fatal TypeError when handed anything else, taking down the whole child bridge.
    // Guard against it rather than trust every caller.
    if (!(homebridgeAccessory instanceof PlatformAccessory)) {
      return this.log.warn(
        'Skipped unregistering %s: not a PlatformAccessory.',
        homebridgeAccessory.displayName,
      );
    }

    this.log.warn('Unregistering', homebridgeAccessory.displayName);

    this.cachedAccessories.delete(homebridgeAccessory.UUID);
    this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [
      homebridgeAccessory,
    ]);
  }

  removeAccessoryByUUID(uuid) {
    if (uuid) this.removeAccessory(this.cachedAccessories.get(uuid));
  }
}
