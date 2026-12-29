const BaseAccessory = require('./BaseAccessory');
const ValveRun = require('./ValveRun');
const {describeData} = require('./LogRedaction');

/**
 * IrrigationSystemAccessory
 *
 * A fully-fledged HomeKit irrigation controller for Tuya multi-valve devices
 * (e.g. the 4-zone faucet/valve timers that expose `switch_1..switch_n` and a
 * `battery_percentage`).
 *
 * HomeKit modelling (one bridged accessory, category SPRINKLER):
 *
 *   IrrigationSystem  (primary service — the "system" tile + master on/off)
 *     ├─ Valve  "Zone A"   (linked, ValveType=IRRIGATION, ServiceLabelIndex 1)
 *     ├─ Valve  "Zone B"   (linked, ServiceLabelIndex 2)
 *     ├─ ...
 *   ServiceLabel       (labels the multi-valve collection so the Home app nests
 *                       the zones under the system tile; added when >1 valve)
 *   Battery            (BatteryLevel + StatusLowBattery)
 *
 * Each Valve carries its own SetDuration/RemainingDuration so the Home app shows
 * the familiar per-zone "Duration" picker and a live countdown. A zone whose
 * duration is 0 runs indefinitely (until it is turned off again) — handy for
 * long manual watering tasks. All writes are coalesced into a single Tuya
 * command (the device is a laggy, battery-powered Wi-Fi unit), so turning the
 * whole system on/off — or running a scene that toggles several zones at once —
 * results in one network round-trip rather than a burst of them.
 *
 * Auto-shutoff is enforced two ways. HomeKit always gets a live software
 * countdown (RemainingDuration) and a local timer that closes the zone when it
 * expires. On top of that, when the device exposes Tuya's per-zone countdown
 * data-points (countdown_1..n, DP 17.. by default), switching a zone ON also
 * sends the run length (whole minutes, in the SAME command as the switch) to the
 * device's own countdown, so the valve still closes on schedule even if
 * Homebridge or the network drops out mid-run. The two mechanisms are
 * complementary: the software timer drives the UI and the precise (sub-minute)
 * close while connected; the hardware countdown is the offline safety net. An
 * "off" that doesn't get through is sent again until the zone is closed, or until
 * the hardware countdown must have closed it (see ValveRun).
 *
 * IMPORTANT: on these controllers the countdown dp is NOT a passive "duration"
 * setting — writing it STARTS a run and switches the zone ON. It is therefore
 * written only together with a switch-on, or to re-base/repair a zone that is
 * already running; never while a zone is off, on connect, or merely because the
 * Duration was edited. (An earlier version wrote it on connect to "fix" zones
 * reading 0 and opened every valve at once — see the regression tests.)
 *
 * The countdown is (re)written on EVERY switch-on, in the SAME command as the
 * switch — we do not rely on the device persisting it (it appears to reset once a
 * run finishes), so each run carries its own fresh countdown matching the zone's
 * current Duration (0 = indefinite). A zone opened at the device instead
 * (physical button / Tuya app) is caught by the change handler, which gives it a
 * countdown too when it comes up without a usable one.
 */
class IrrigationSystemAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.SPRINKLER;
    }

    constructor(...props) {
        super(...props);
    }

    /* ------------------------------------------------------------------ *
     *  Configuration helpers
     * ------------------------------------------------------------------ */

    // Resolve the list of valves/zones from the device config. Defaults to the
    // 4-zone A/B/C/D layout of the reference device (switch_1..switch_4 on
    // DP 1..4). A `valves` array lets non-sequential / custom devices map their
    // own data-points and names.
    _getValveConfigs() {
        // Self-contained (no reliance on instance state) so it is safe to call
        // both during early service reconciliation and later when wiring
        // characteristics.
        const defaultDuration = isFinite(this.device.context.defaultDuration) ? parseInt(this.device.context.defaultDuration) : 600;

        if (Array.isArray(this.device.context.valves) && this.device.context.valves.length) {
            return this.device.context.valves.map((valve, i) => {
                // A data-point may be a numeric id (1, 2, …) or a Tuya code
                // (e.g. "switch_1"); both resolve over either transport. Only an
                // empty value is invalid.
                const dp = (valve && valve.dp !== undefined && valve.dp !== null) ? ('' + valve.dp).trim() : '';
                if (!dp) {
                    throw new Error(`The valve definition #${i + 1} is missing a 'dp': ${describeData(valve)}`);
                }
                const dpCountdownExplicit = (valve && valve.dpCountdown !== undefined && valve.dpCountdown !== null) ? ('' + valve.dpCountdown).trim() : '';
                return {
                    dp,
                    name: (('' + (valve.name || '')).trim()) || ('Zone ' + (i + 1)),
                    index: i + 1,
                    duration: isFinite(valve.defaultDuration) ? parseInt(valve.defaultDuration) : defaultDuration,
                    dpCountdown: dpCountdownExplicit || this._defaultCountdownDP(dp),
                    countdownConfigured: dpCountdownExplicit !== ''
                };
            });
        }

        const count = Math.max(1, parseInt(this.device.context.valveCount) || 4);
        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        const configs = [];
        for (let i = 0; i < count; i++) {
            const dp = String(i + 1);
            configs.push({
                dp,
                name: 'Valve ' + (letters[i] || (i + 1)),
                index: i + 1,
                duration: defaultDuration,
                dpCountdown: this._defaultCountdownDP(dp),
                countdownConfigured: false
            });
        }
        return configs;
    }

    // Default countdown data-point for a zone. On these devices the per-zone
    // countdown timers sit 16 ids above the switches (switch_1=DP 1 → countdown_1
    // =DP 17, … switch_4=DP 4 → countdown_4=DP 20), so derive it from a numeric
    // switch dp. A code-addressed switch (e.g. "switch_1") has no derivable
    // numeric neighbour — the user must set `dpCountdown` explicitly for those —
    // so return '' (native countdown stays off for that zone unless configured).
    _defaultCountdownDP(switchDp) {
        const trimmed = ('' + switchDp).trim();
        const n = parseInt(trimmed, 10);
        return (isFinite(n) && String(n) === trimmed) ? String(n + 16) : '';
    }

    // Resolve a configurable data-point (a numeric id or a Tuya code), trimming and
    // falling back to a default when it isn't set.
    _resolveDP(value, fallback) {
        const v = (value === undefined || value === null) ? '' : ('' + value).trim();
        return v !== '' ? v : fallback;
    }

    _hasBattery() {
        return !this._coerceBoolean(this.device.context.noBattery, false);
    }

    /* ------------------------------------------------------------------ *
     *  Service registration / cache reconciliation
     * ------------------------------------------------------------------ */

    _registerPlatformAccessory() {
        this._verifyCachedPlatformAccessory();
        this._justRegistered = true;

        super._registerPlatformAccessory();
    }

    _verifyCachedPlatformAccessory() {
        if (this._justRegistered) return;

        const {Service, Characteristic} = this.hap;

        // --- IrrigationSystem (primary) ---
        let irrigation = this.accessory.getService(Service.IrrigationSystem);
        if (irrigation) this._checkServiceName(irrigation, this.device.context.name);
        else irrigation = this.accessory.addService(Service.IrrigationSystem, this.device.context.name);
        irrigation.setPrimaryService(true);

        // --- Valves (one per zone), linked to the irrigation system ---
        const valveConfigs = this._getValveConfigs();
        const validValveSubtypes = [];
        valveConfigs.forEach(cfg => {
            const subtype = 'valve-' + cfg.dp;
            validValveSubtypes.push(subtype);

            let valve = this.accessory.getServiceById(Service.Valve, subtype);
            if (valve) this._checkServiceName(valve, cfg.name);
            else valve = this.accessory.addService(Service.Valve, cfg.name, subtype);

            // Linking is what makes the Home app nest the zones under the single
            // irrigation tile instead of scattering them as separate tiles.
            // addLinkedService is idempotent, so it is safe to call on every
            // cache reconcile.
            irrigation.addLinkedService(valve);
        });

        // --- Service Label (required when the accessory exposes a *collection*
        //     of same-type services, i.e. more than one Valve) ---
        // HAP's Service Label profile says an accessory holding several services
        // of the same type must carry a Service Label service, with each member
        // service tagged by a ServiceLabelIndex. We already set the indices; the
        // anchoring Service Label service was missing. Without it the stricter
        // Home app clients (notably iOS) scatter the zones as separate tiles
        // rather than nesting them under the irrigation system — macOS happens to
        // render leniently either way. The namespace is set in
        // _registerCharacteristics. A single-valve system is not a collection, so
        // it needs no label.
        const multiValve = valveConfigs.length > 1;
        const existingLabel = this.accessory.getService(Service.ServiceLabel);
        if (multiValve && !existingLabel) {
            this.accessory.addService(Service.ServiceLabel, this.device.context.name);
        } else if (!multiValve && existingLabel) {
            this.accessory.removeService(existingLabel);
        }

        // --- Battery (optional) ---
        if (this._hasBattery()) {
            if (!this.accessory.getService(Service.Battery)) {
                this.accessory.addService(Service.Battery, this.device.context.name + ' Battery');
            }
        }

        // --- Remove services that no longer belong (config changed) ---
        this.accessory.services
            .filter(service => service.UUID === Service.Valve.UUID && !validValveSubtypes.includes(service.subtype))
            .forEach(service => {
                this.log.debug('Removing stale valve service %s', service.displayName);
                this.accessory.removeService(service);
            });

        if (!this._hasBattery()) {
            const battery = this.accessory.getService(Service.Battery);
            if (battery) this.accessory.removeService(battery);
        }

        // Rain state is surfaced as a LeakDetected characteristic ON the
        // IrrigationSystem service itself (see _registerCharacteristics), never as
        // a separate LeakSensor/ContactSensor service: a second sensor service
        // makes the Home app fragment the sprinkler into "sub-accessories" and
        // blocks control from the main tile. Drop any standalone rain-sensor
        // service left over from an older version so the accessory stays a clean,
        // single-category sprinkler tile.
        [Service.ContactSensor, Service.LeakSensor].forEach(S => {
            const svc = this.accessory.getService(S);
            if (svc) {
                this.log.debug('Removing standalone rain sensor service %s (rain state is now a LeakDetected characteristic)', svc.displayName);
                this.accessory.removeService(svc);
            }
        });
    }

    /* ------------------------------------------------------------------ *
     *  Characteristic wiring
     * ------------------------------------------------------------------ */

    _registerCharacteristics(dps) {
        this._verifyCachedPlatformAccessory();

        const {Service, Characteristic} = this.hap;

        // Tunables
        this._defaultDuration = isFinite(this.device.context.defaultDuration) ? parseInt(this.device.context.defaultDuration) : 600;
        // Max selectable duration. HAP's default max for SetDuration/
        // RemainingDuration is 3600s (1h); raise it so longer runs aren't
        // silently clamped. Apple's Home app honours the advertised maxValue.
        this._maxDuration = isFinite(this.device.context.maxDuration) ? parseInt(this.device.context.maxDuration) : 7200;
        this._lowBatteryThreshold = isFinite(this.device.context.lowBatteryThreshold) ? parseInt(this.device.context.lowBatteryThreshold) : 20;
        this._debounce = isFinite(this.device.context.commandDebounce) ? parseInt(this.device.context.commandDebounce) : 500;
        this._cascadeOn = this._coerceBoolean(this.device.context.masterTurnsOnAllZones, true);
        this._cascadeOff = this._coerceBoolean(this.device.context.masterTurnsOffAllZones, true);

        // Native (hardware) per-zone countdown. On by default, but only ever used
        // for a zone whose countdown data-point the device actually reports (see
        // _isCountdownSupported); set nativeCountdown:false to force the legacy
        // software-timer-only behaviour even on a device that supports it.
        this._nativeCountdown = this._coerceBoolean(this.device.context.nativeCountdown, true);
        // Tuya's per-zone countdown is an integer number of minutes, hardware-
        // capped at 120 (0 = no limit). The largest countdown we treat as valid is
        // also bounded by what HomeKit's SetDuration can represent (its advertised
        // maxValue, _maxDuration seconds), so the two views never disagree. With
        // the default 7200s (=120min) max this is the full 120; lower maxDuration
        // to e.g. 3600 to have the device's longer/over-cap countdowns corrected
        // down to 60min on connect.
        this._maxCountdownMinutes = 120;
        this._representableCountdownMinutes = Math.max(1, Math.min(this._maxCountdownMinutes, Math.floor(this._maxDuration / 60)));

        // Data-points default to this device's numeric ids; a Tuya code may be
        // configured instead and works over either transport.
        this.dpBattery = this._resolveDP(this.device.context.dpBattery, '46');
        this.dpCharging = this._resolveDP(this.device.context.dpCharging, '101');
        this.dpRainState = this._resolveDP(this.device.context.dpRainState, '49');

        // Per-zone runtime state
        this._valves = this._getValveConfigs();
        this._pendingWrite = null;
        this._writeInProgress = null;

        // Persisted, user-editable per-zone durations and names.
        this.accessory.context.durations = this.accessory.context.durations || {};
        this.accessory.context.zoneNames = this.accessory.context.zoneNames || {};

        const irrigation = this.accessory.getService(Service.IrrigationSystem);

        // --- IrrigationSystem characteristics ---
        irrigation.getCharacteristic(Characteristic.ProgramMode)
            .updateValue(Characteristic.ProgramMode.NO_PROGRAM_SCHEDULED);

        this._systemActiveChar = irrigation.getCharacteristic(Characteristic.Active)
            .updateValue(this._anyValveOn() ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE)
            .onGet(() => this._reportCached(this._systemActiveChar))
            .onSet(value => this._setSystemActive(value));

        this._systemInUseChar = irrigation.getCharacteristic(Characteristic.InUse)
            .updateValue(this._anyValveOn() ? Characteristic.InUse.IN_USE : Characteristic.InUse.NOT_IN_USE);

        this._systemRemainingChar = irrigation.getCharacteristic(Characteristic.RemainingDuration)
            .setProps({maxValue: this._maxDuration})
            .updateValue(0)
            .onGet(() => this._systemRemaining());

        // Rain sensor -> LeakDetected, carried on the IrrigationSystem service
        // itself (a separate LeakSensor service would fragment the tile — see
        // _verifyCachedPlatformAccessory). "rain" reads as a leak so HomeKit can
        // notify/automate on it; everything else — "no_rain", or a device that
        // doesn't report it — stays "no leak".
        irrigation.getCharacteristic(Characteristic.LeakDetected)
            .updateValue(this._leakDetected(dps[this.dpRainState]))
            .onGet(() => this._leakDetected(this.getStateAsync(this.dpRainState)));

        // --- Valve characteristics ---
        this._valves.forEach(cfg => {
            const valve = this.accessory.getServiceById(Service.Valve, 'valve-' + cfg.dp);
            const on = !!dps[cfg.dp];

            valve.getCharacteristic(Characteristic.ValveType)
                .updateValue(Characteristic.ValveType.IRRIGATION);
            valve.getCharacteristic(Characteristic.IsConfigured)
                .updateValue(Characteristic.IsConfigured.CONFIGURED);
            valve.getCharacteristic(Characteristic.ServiceLabelIndex)
                .updateValue(cfg.index);

            // ConfiguredName so each zone shows its own name in the Home app
            // (otherwise every zone inherits the accessory/system name).
            if (Characteristic.ConfiguredName) {
                const savedName = this.accessory.context.zoneNames[cfg.dp] || cfg.name;
                valve.getCharacteristic(Characteristic.ConfiguredName)
                    .updateValue(savedName)
                    .onSet(value => { this.accessory.context.zoneNames[cfg.dp] = value; });
            }

            valve.getCharacteristic(Characteristic.SetDuration)
                .setProps({maxValue: this._maxDuration})
                .updateValue(this._getDuration(cfg))
                .onGet(() => this._getDuration(cfg))
                .onSet(value => this._setDuration(cfg, value));

            valve.getCharacteristic(Characteristic.RemainingDuration)
                .setProps({maxValue: this._maxDuration})
                .onGet(() => cfg.run.remaining);

            const activeChar = valve.getCharacteristic(Characteristic.Active)
                .onSet(value => this._setValveActive(cfg, value));
            activeChar.onGet(() => this._reportCached(activeChar));

            // Whether this zone can use the device's hardware countdown. Detection
            // only gates the write paths; nothing is written on connect — writing
            // the countdown dp starts a run and would open the zone.
            cfg.countdownSupported = this._isCountdownSupported(cfg, dps);
            cfg.countdown = null; // the minutes on it, as far as we know

            // Picks up a zone already running at startup (e.g. turned on at the
            // device, or Homebridge restarted mid-run) and (re)arms its timer.
            cfg.run = new ValveRun({
                device: this.device,
                dp: cfg.dp,
                log: this.log,
                label: `zone "${cfg.name}"`,
                getDuration: () => this._getDuration(cfg) || null,
                write: () => this._queueWrite(cfg.dp, false).then(({accepted}) => accepted),
                show: (active, inUse, remaining) => this._showValve(cfg, active, inUse, remaining)
            });

            // A zone that is genuinely running can safely be given a countdown, so
            // repair an unbounded/invalid one here too — closed zones are skipped.
            if (on) {
                this._noteCountdown(cfg, dps[cfg.dpCountdown]);
                this._ensureRunningCountdown(cfg);
            }
        });

        // --- Service Label namespace ---
        // Anchors the per-valve ServiceLabelIndex so the Home app groups the
        // zones under the irrigation tile (see _verifyCachedPlatformAccessory).
        // Arabic numerals: zones are labelled 1, 2, 3… — the user-set zone names
        // (ConfiguredName) still take precedence in the Home app.
        if (this._valves.length > 1) {
            const serviceLabel = this.accessory.getService(Service.ServiceLabel);
            if (serviceLabel) {
                serviceLabel.getCharacteristic(Characteristic.ServiceLabelNamespace)
                    .updateValue(Characteristic.ServiceLabelNamespace.ARABIC_NUMERALS);
            }
        }

        // --- Battery ---
        if (this._hasBattery()) {
            const battery = this.accessory.getService(Service.Battery);
            const level = this._batteryLevel(dps[this.dpBattery]);
            battery.getCharacteristic(Characteristic.BatteryLevel)
                .updateValue(level)
                .onGet(() => this._batteryLevel(this.getStateAsync(this.dpBattery)));
            battery.getCharacteristic(Characteristic.StatusLowBattery)
                .updateValue(this._lowBattery(level))
                .onGet(() => this._lowBattery(this._batteryLevel(this.getStateAsync(this.dpBattery))));
            // ChargingState follows the device's charging data-point when it
            // reports one (solar / USB-C rechargeable units); devices that
            // don't report charging fall back to NOT_CHARGEABLE.
            battery.getCharacteristic(Characteristic.ChargingState)
                .updateValue(this._chargingState(dps[this.dpCharging]))
                .onGet(() => this._chargingState(this.getStateAsync(this.dpCharging)));
        }

        this._syncAggregate();

        // --- React to device-side changes (physical buttons, our own writes
        //     being confirmed, battery telemetry) ---
        this.device.on('report', (dps) => this._onDeviceReport(dps));
        this.device.on('change', (changes) => this._onDeviceChange(changes));
    }

    /* ------------------------------------------------------------------ *
     *  Device change handling
     * ------------------------------------------------------------------ */

    // Whether a zone is open is up to its ValveRun, which gets the reports itself. But
    // more time left than before shows that an open zone was started again, even if we
    // never saw it close.
    _onDeviceReport(dps) {
        this._valves.forEach(cfg => {
            if (!cfg.countdownSupported || cfg.countdown === null) return;
            const isOpen = dps.hasOwnProperty(cfg.dp) ? dps[cfg.dp] : (cfg.run.isRunning || cfg.run.isClosing);
            const minutes = this._parseCountdown(dps[cfg.dpCountdown]);
            if (!isOpen || minutes <= cfg.countdown) return;
            cfg.run.restart();
            this._noteCountdown(cfg, minutes);
        });
    }

    _onDeviceChange(changes) {
        const {Service, Characteristic} = this.hap;

        this._valves.forEach(cfg => {
            // A zone switched on at the device (or already on) that's left without a
            // usable countdown gets one so it still auto-closes, offline included.
            // _ensureRunningCountdown only writes while the zone is on, so this can
            // never open a closed zone.
            if (cfg.countdownSupported && (changes.hasOwnProperty(cfg.dp) || changes.hasOwnProperty(cfg.dpCountdown))) {
                this._noteCountdown(cfg, this.device.state[cfg.dpCountdown]);
                this._ensureRunningCountdown(cfg);
            }
        });

        if (changes.hasOwnProperty(this.dpBattery) && this._hasBattery()) {
            const battery = this.accessory.getService(Service.Battery);
            if (battery) {
                const level = this._batteryLevel(changes[this.dpBattery]);
                battery.getCharacteristic(Characteristic.BatteryLevel).updateValue(level);
                battery.getCharacteristic(Characteristic.StatusLowBattery).updateValue(this._lowBattery(level));
            }
        }

        if (changes.hasOwnProperty(this.dpCharging) && this._hasBattery()) {
            const battery = this.accessory.getService(Service.Battery);
            if (battery) battery.getCharacteristic(Characteristic.ChargingState)
                .updateValue(this._chargingState(changes[this.dpCharging]));
        }

        if (changes.hasOwnProperty(this.dpRainState)) {
            const irrigation = this.accessory.getService(Service.IrrigationSystem);
            if (irrigation) irrigation.getCharacteristic(Characteristic.LeakDetected)
                .updateValue(this._leakDetected(changes[this.dpRainState]));
        }
    }

    // onGet handler for the system / valve Active characteristics. Returns the
    // value HomeKit already shows — the optimistic value written on press and
    // then confirmed (or corrected) by device-side change events — rather than
    // the raw `device.state`. Cloud devices don't advance `device.state` until
    // the realtime stream echoes the write back, so reading it here returned the
    // pre-press value for a moment and made the Home app toggle visibly flicker
    // back to the old state before settling. Throwing while disconnected keeps
    // the HomeKit "No Response" behaviour.
    _reportCached(char) {
        if (!this.device.connected) throw this._commError();
        return char.value;
    }

    /* ------------------------------------------------------------------ *
     *  Valve activation + timer logic
     * ------------------------------------------------------------------ */

    // Called from HomeKit (Valve.Active onSet).
    _setValveActive(cfg, value) {
        const {Characteristic} = this.hap;
        const on = value === Characteristic.Active.ACTIVE || value === true || value === 1;
        this._requireDevice(on, [cfg]);

        // Guard against iOS firing duplicate onSet callbacks. A zone that is still
        // closing is neither on nor off: turning it on is a new run.
        const isOpen = !!this.device.state[cfg.dp];
        if (on ? (cfg.run.isRunning && isOpen) : (!cfg.run.isRunning && !cfg.run.isClosing && !isOpen)) return;

        this._switchZone(cfg, on);
    }

    // A command that can't be sent is lost, so it has to fail in HomeKit. Only the "off"
    // for a running zone isn't: that is sent as soon as the device is back.
    _requireDevice(on, valves) {
        const isSentLater = !on && valves.some(({run}) => run.isRunning || run.isClosing);
        if (!isSentLater && !this._canWrite()) throw this._commError();
    }

    // Send a zone's on/off command. HomeKit shows it right away.
    _switchZone(cfg, on) {
        if (!on) return cfg.run.stop();

        cfg.run.start();
        this._queueWrite(cfg.dp, true).then(({sent}) => cfg.run.startAnswered(sent));
        this._queueCountdownWrite(cfg);
    }

    // A zone that has been switched off is still in use until it has closed.
    _showValve(cfg, active, inUse, remaining) {
        const {Characteristic} = this.hap;
        const service = this._valveService(cfg);
        if (!service) return;

        service.getCharacteristic(Characteristic.Active)
            .updateValue(active ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE);
        service.getCharacteristic(Characteristic.InUse)
            .updateValue(inUse ? Characteristic.InUse.IN_USE : Characteristic.InUse.NOT_IN_USE);
        service.getCharacteristic(Characteristic.RemainingDuration).updateValue(remaining);
        this._syncAggregate();
    }

    /* ------------------------------------------------------------------ *
     *  Master (whole-system) on/off
     * ------------------------------------------------------------------ */

    _setSystemActive(value) {
        const {Characteristic} = this.hap;
        const on = value === Characteristic.Active.ACTIVE || value === true || value === 1;

        if (on && !this._cascadeOn) return;     // master is a passive enable
        if (!on && !this._cascadeOff) return;
        this._requireDevice(on, this._valves);

        // Act on what the user sees (the valve's HomeKit Active value) so the
        // cascade self-heals stale optimistic states and doesn't reset the
        // countdown on a zone that is already running. Only zones that actually
        // change are touched; _flushWrites then coalesces them into a single
        // Tuya command and drops any that already match the real device state.
        // A zone that is still closing is neither on nor off.
        this._valves.forEach(cfg => {
            const service = this._valveService(cfg);
            const currentlyOn = !!(service && service.getCharacteristic(Characteristic.Active).value);
            if (on ? cfg.run.isRunning : !currentlyOn) return;
            this._switchZone(cfg, on);
        });
    }

    /* ------------------------------------------------------------------ *
     *  Duration helpers
     * ------------------------------------------------------------------ */

    _getDuration(cfg) {
        const saved = this.accessory.context.durations[cfg.dp];
        return isFinite(saved) ? saved : cfg.duration;
    }

    _setDuration(cfg, value) {
        const seconds = Math.max(0, parseInt(value) || 0);
        this.accessory.context.durations[cfg.dp] = seconds;
        this.log.info('%s: zone "%s" duration set to %s', this.device.context.name, cfg.name, seconds ? (seconds + 's') : 'indefinite');

        // If the zone is running, re-base its countdown on the new duration — both
        // the software timer and (safely, since the zone is already on) the device's
        // hardware countdown. We deliberately do NOT write the hardware countdown
        // while the zone is off: writing it starts a run and would open the valve.
        // An off zone's new duration is applied the next time it is switched on
        // (and the device persists it from there).
        if (cfg.run.isRunning) {
            this._queueCountdownWrite(cfg);
            cfg.run.restart();
        }
    }

    _systemRemaining() {
        return Math.max(0, ...this._valves.map(cfg => cfg.run ? cfg.run.remaining : 0));
    }

    /* ------------------------------------------------------------------ *
     *  Native (hardware) countdown
     *
     *  Lets the device close a zone by itself after N minutes, so a run still
     *  ends even if Homebridge or the network drops out. The catch: writing the
     *  countdown dp STARTS a run and switches the zone ON, so it is only ever
     *  written as part of a switch-on, or to a zone that is already on — never
     *  while a zone is off and never on connect. It is re-sent on every switch-on
     *  (the device doesn't reliably keep it between runs), and the software timer
     *  is the second line of defence if the hardware countdown ever misbehaves.
     * ------------------------------------------------------------------ */

    // A zone can use the hardware countdown when the feature isn't disabled, the
    // zone has a countdown data-point, and either the user mapped that dp
    // explicitly or the device actually reports a plausible value there — so we
    // never write a countdown to a device (or a dp) that isn't really one.
    _isCountdownSupported(cfg, state) {
        if (!this._nativeCountdown || !cfg.dpCountdown) return false;
        if (cfg.countdownConfigured) return true;
        return this._looksLikeCountdown(state[cfg.dpCountdown]);
    }

    _looksLikeCountdown(value) {
        const n = this._parseCountdown(value);
        return n !== null && n >= 0 && n <= this._maxCountdownMinutes;
    }

    _parseCountdown(value) {
        if (value === undefined || value === null || value === '') return null;
        const n = parseInt(value, 10);
        return isFinite(n) ? n : null;
    }

    // SetDuration (seconds) -> hardware countdown (whole minutes). 0 stays 0 (both
    // sides mean "no limit"); any other value is forced to at least 1 minute so a
    // sub-minute duration can never round down to 0 and silently make the run
    // unbounded, and is capped at what both the hardware and HomeKit allow.
    _durationToCountdownMinutes(seconds) {
        const s = Math.max(0, parseInt(seconds) || 0);
        if (s === 0) return 0;
        return Math.min(this._representableCountdownMinutes, Math.max(1, Math.round(s / 60)));
    }

    // Queue this zone's current HomeKit duration to its hardware countdown dp,
    // coalesced with whatever else is in flight (the switch-ON it accompanies, so
    // both data-points are written in one command). MUST only be used as part of
    // switching the zone on, or for a zone already on — writing the countdown
    // starts a run. Sent on every switch-on (we don't rely on the device
    // persisting it) so each run carries the current Duration; 0 = indefinite.
    _queueCountdownWrite(cfg) {
        if (!cfg.countdownSupported) return;
        this._writeCountdown(cfg, this._durationToCountdownMinutes(this._getDuration(cfg)));
    }

    _writeCountdown(cfg, minutes) {
        cfg.countdown = minutes; // the device can report it before the command is answered
        this._queueWrite(cfg.dpCountdown, minutes).then(({accepted}) => { if (accepted) this._noteCountdown(cfg, minutes); });
    }

    // Remember when the countdown that has just started will have closed the zone,
    // with a minute to spare. The device may also report the minutes that are left.
    _noteCountdown(cfg, value) {
        const minutes = this._parseCountdown(value);
        const isCounting = cfg.run.isRunning && minutes >= 1 && minutes <= this._maxCountdownMinutes;
        cfg.countdown = minutes;
        cfg.run.closesItselfAt = isCounting ? performance.now() + (minutes + 1) * 60000 : null;
    }

    // For a zone that is RUNNING, make sure the device has a usable countdown so it
    // still auto-closes (offline included). Used when a zone is switched on at the
    // device, or was already on at startup. Only ever writes while the zone is on,
    // so it can never open a closed one. A countdown the device already holds at a
    // valid value (e.g. a duration the device or Tuya app set for this run) is
    // respected; only an unbounded (0) or out-of-range one is replaced with the
    // zone's HomeKit duration. Does nothing for an indefinite (0) HomeKit
    // duration — there's no finite run to enforce. Nor for a zone that isn't
    // known to be open for certain: a countdown would open it.
    _ensureRunningCountdown(cfg) {
        if (!cfg.countdownSupported || !cfg.run.isConfirmed || !this.device.state[cfg.dp]) return;
        const minutes = this._durationToCountdownMinutes(this._getDuration(cfg));
        if (minutes <= 0) return;
        const cd = this._parseCountdown(this.device.state[cfg.dpCountdown]);
        if (cd === null || (cd >= 1 && cd <= this._representableCountdownMinutes)) return;
        this.log.debug('%s: zone "%s" is running with countdown %s; setting it to %s min', this.device.context.name, cfg.name, cd === 0 ? 'unbounded' : cd, minutes);
        this._writeCountdown(cfg, minutes);
    }

    /* ------------------------------------------------------------------ *
     *  Aggregation: roll zone state up to the IrrigationSystem service
     * ------------------------------------------------------------------ */

    _anyValveOn() {
        return this._valves.some(cfg => !!this.device.state[cfg.dp]);
    }

    _syncAggregate() {
        const {Characteristic} = this.hap;
        const anyValve = (type, value) => this._valves.some(cfg => {
            const service = this._valveService(cfg);
            return service && service.getCharacteristic(type).value === value;
        });

        if (this._systemInUseChar) {
            const v = anyValve(Characteristic.InUse, Characteristic.InUse.IN_USE) ? Characteristic.InUse.IN_USE : Characteristic.InUse.NOT_IN_USE;
            if (this._systemInUseChar.value !== v) this._systemInUseChar.updateValue(v);
        }
        if (this._systemActiveChar) {
            const v = anyValve(Characteristic.Active, Characteristic.Active.ACTIVE) ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE;
            if (this._systemActiveChar.value !== v) this._systemActiveChar.updateValue(v);
        }
        if (this._systemRemainingChar) {
            this._systemRemainingChar.updateValue(this._systemRemaining());
        }
    }

    /* ------------------------------------------------------------------ *
     *  Battery mapping
     * ------------------------------------------------------------------ */

    _batteryLevel(value) {
        const n = parseInt(value);
        if (!isFinite(n)) return 0;
        return Math.max(0, Math.min(100, n));
    }

    _lowBattery(level) {
        const {Characteristic} = this.hap;
        return level <= this._lowBatteryThreshold
            ? Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW
            : Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL;
    }

    // CHARGING / NOT_CHARGING from the device's boolean charging data-point.
    // Devices that don't report charging (no such data-point) → NOT_CHARGEABLE.
    _chargingState(value) {
        const {Characteristic} = this.hap;
        if (typeof value !== 'boolean') return Characteristic.ChargingState.NOT_CHARGEABLE;
        return value
            ? Characteristic.ChargingState.CHARGING
            : Characteristic.ChargingState.NOT_CHARGING;
    }

    /* ------------------------------------------------------------------ *
     *  Rain sensor mapping
     * ------------------------------------------------------------------ */

    // rain_sensor_state ("rain"/"no_rain") -> LeakDetected. Only an explicit
    // "rain" reads as a leak; anything else — "no_rain", an unknown value, or a
    // device that never reports the sensor — is "no leak", so the characteristic
    // sits steady at LEAK_NOT_DETECTED on devices without a rain sensor.
    _leakDetected(value) {
        const {Characteristic} = this.hap;
        return ('' + value).trim().toLowerCase() === 'rain'
            ? Characteristic.LeakDetected.LEAK_DETECTED
            : Characteristic.LeakDetected.LEAK_NOT_DETECTED;
    }

    /* ------------------------------------------------------------------ *
     *  Batched writes — coalesce DP updates into a single Tuya command
     * ------------------------------------------------------------------ */

    // Resolves to {sent, accepted}: whether the command went out at all, and whether
    // it was accepted. One that wasn't may still have reached the device.
    _queueWrite(dp, value) {
        if (!this._pendingWrite) {
            this._pendingWrite = {dps: {}};
            this._pendingWrite.result = new Promise(resolve => { this._pendingWrite.settle = resolve; });
        }
        this._pendingWrite.dps[String(dp)] = value;

        if (this._pendingWrite.timer) clearTimeout(this._pendingWrite.timer);
        this._pendingWrite.timer = setTimeout(() => this._flushWrites(), this._debounce);
        return this._pendingWrite.result;
    }

    // What was queued for a zone may be outdated by the time it's sent. An "off"
    // must not end a run that was started since, and a countdown would open a zone
    // that has closed or is about to.
    _dropOutdatedWrites(dps) {
        this._valves.forEach(cfg => {
            if (dps[cfg.dp] === false && !cfg.run.isClosing) delete dps[cfg.dp];
            if (cfg.countdownSupported && !dps[cfg.dp] && !cfg.run.isRunning) delete dps[cfg.dpCountdown];
        });
    }

    _flushWrites() {
        // One command at a time: one that is still on its way over the cloud must not
        // arrive after a newer one sent over the LAN.
        if (this._writeInProgress) return this._writeInProgress.then(() => this._flushWrites());

        const pending = this._pendingWrite;
        this._pendingWrite = null;
        if (!pending) return;

        if (!this._canWrite()) {
            this.log.debug('%s: skipping write, device not connected', this.device.context.name);
            return pending.settle({sent: false, accepted: false});
        }

        // Send exactly what was queued. We deliberately do NOT drop data-points
        // that appear to already match `device.state`: cloud devices never
        // optimistically advance `state` (it only moves when the realtime/refresh
        // stream confirms the device), so comparing against it would silently
        // swallow a genuine command. The most visible symptom was a valve that
        // could be turned on but never off — the "off" matched the stale "off"
        // still in `state` (the "on" hadn't been echoed back yet) and was
        // discarded, so HomeKit showed the zone closed while it kept running.
        // Callers (_setValveActive, _setSystemActive, the auto-shutoff timers)
        // already queue only real changes, judged against the HomeKit state the
        // user sees, so there is nothing left to de-dupe here.
        this._dropOutdatedWrites(pending.dps);
        if (!Object.keys(pending.dps).length) return pending.settle({sent: false, accepted: false});

        const settle = ok => {
            this._writeInProgress = null;
            pending.settle({sent: true, accepted: ok !== false});
        };
        const result = this.device.update(pending.dps);
        if (result && typeof result.then === 'function') this._writeInProgress = result.then(settle, () => settle(false));
        else settle(result);
    }

    _valveService(cfg) {
        const {Service} = this.hap;
        return this.accessory.getServiceById(Service.Valve, 'valve-' + cfg.dp);
    }
}

module.exports = IrrigationSystemAccessory;
