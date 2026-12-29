const BaseAccessory = require('./BaseAccessory');
const {describeDp} = require('./LogRedaction');

// This controller reports its movement on a single status DP (default 105),
// but only distinguishes three values:
//
//   11 -> stopped            (gate parked part-way, or fully open)
//   12 -> opening OR open
//   13 -> closing OR closed
//
// HomeKit's GarageDoorOpener only needs the two states it can act on, so we
// collapse the three: 11/12 => OPEN, 13 => CLOSED. Both CurrentDoorState and
// TargetDoorState are mirrored straight from this DP, which keeps HomeKit in
// sync no matter how the gate was triggered (Home app, a physical remote, the
// Tuya app, ...).
//
// Opening is symmetric and forgiving: the controller reverses on its own, so
// an open command works directly even while the gate is closing — we just fire
// it. Closing is asymmetric, though: the controller IGNORES a close command
// while the gate is actively moving. The one exception is when the status DP
// reads exactly 11 (stopped) — e.g. after a partial-open or an external stop —
// where the gate is idle and accepts close immediately. So unless we can see
// it's already stopped, a close is sent as stop -> wait -> close.
const STATE_STOPPED = 11;
const STATE_OPENING_OR_OPEN = 12;
const STATE_CLOSING_OR_CLOSED = 13;

// Other controllers report a word enum on their status DP instead (e.g. Tuya
// code `status` with "open"/"opening"/"closed"/"closing"/"stopped", see issue
// #107). Those fold onto the same three states, so the rest of the logic is
// shared.
const WORD_STATES = {
    open: STATE_OPENING_OR_OPEN,
    opened: STATE_OPENING_OR_OPEN,
    opening: STATE_OPENING_OR_OPEN,
    close: STATE_CLOSING_OR_CLOSED,
    closed: STATE_CLOSING_OR_CLOSED,
    closing: STATE_CLOSING_OR_CLOSED,
    stop: STATE_STOPPED,
    stopped: STATE_STOPPED,
};

// A third family of controllers reports distinct endpoints plus either one
// value shared by both directions of travel (e.g. 3 = fully open, 4 = moving,
// 5 = fully closed) or a value per direction (e.g. 2 = opening, 4 = closing).
// Setting any of stateOpen/stateClosed/stateMoving/stateOpening/stateClosing
// opts a device into this "mapped" model; leaving them all unset keeps the
// 11/12/13 + word behavior above untouched. stateOpen/stateClosed default to
// 3/5, and stateMoving defaults to 4 unless a per-direction value is set.
//
// A shared moving value says nothing about direction, so it is inferred:
// leaving a known endpoint can only head toward the other one, and otherwise
// the last command this plugin sent decides. Neither kind of controller has
// a confirmed "stopped" value, so a part-way stop is only known when this
// plugin sent it.
const DEFAULT_STATE_MAPPING = {stateOpen: 3, stateMoving: 4, stateClosed: 5, stateOpening: null, stateClosing: null};

// How long to wait between the stop and the close in the stop-before-close
// path. Overridable per-device via the `stopBeforeCloseMs` config option.
const DEFAULT_STOP_BEFORE_CLOSE_MS = 1500;

class SimpleGarageDoorAccessory extends BaseAccessory {
    static getCategory(Categories) {
        return Categories.GARAGE_DOOR_OPENER;
    }

    constructor(...props) {
        super(...props);
    }

    _registerPlatformAccessory() {
        const {Service} = this.hap;
        this.accessory.addService(Service.GarageDoorOpener, this.device.context.name);
        this._reconcileOptionalServices();
        super._registerPlatformAccessory();
    }

    _reconcileOptionalServices() {
        const {Service} = this.hap;

        const partialOpenMs = parseInt(this.device.context.partialOpenMs, 10);
        const wantPartialOpen = Number.isFinite(partialOpenMs) && partialOpenMs > 0;
        const partialName = this.device.context.name + ' Partial Open';
        let partialSwitch = this.accessory.getServiceById(Service.Switch, 'partialOpen');
        if (wantPartialOpen) {
            if (partialSwitch) this._checkServiceName(partialSwitch, partialName);
            else this.accessory.addService(Service.Switch, partialName, 'partialOpen');
        } else if (partialSwitch) {
            this.accessory.removeService(partialSwitch);
        }

        const wantForceSwitches = this._coerceBoolean(this.device.context.forceSwitches, false);
        const forceOpenName = this.device.context.name + ' Force Open';
        const forceCloseName = this.device.context.name + ' Force Close';
        let forceOpenSwitch = this.accessory.getServiceById(Service.Switch, 'forceOpen');
        let forceCloseSwitch = this.accessory.getServiceById(Service.Switch, 'forceClose');
        if (wantForceSwitches) {
            if (forceOpenSwitch) this._checkServiceName(forceOpenSwitch, forceOpenName);
            else this.accessory.addService(Service.Switch, forceOpenName, 'forceOpen');
            if (forceCloseSwitch) this._checkServiceName(forceCloseSwitch, forceCloseName);
            else this.accessory.addService(Service.Switch, forceCloseName, 'forceClose');
        } else {
            if (forceOpenSwitch) this.accessory.removeService(forceOpenSwitch);
            if (forceCloseSwitch) this.accessory.removeService(forceCloseSwitch);
        }
    }

    _registerCharacteristics(dps) {
        this._reconcileOptionalServices();

        const {Service, Characteristic} = this.hap;
        const service = this.accessory.getService(Service.GarageDoorOpener);
        this._checkServiceName(service, this.device.context.name);

        this.dpOpen = this._getCustomDP(this.device.context.dpOpen) || '101';
        this.dpClose = this._getCustomDP(this.device.context.dpClose) || '102';
        this.dpStop = this._getCustomDP(this.device.context.dpStop) || '103';
        this.dpState = this._getCustomDP(this.device.context.dpState) || '105';
        this._configureStateMapping();
        this._configureLimitSwitches();

        const partialOpenMs = parseInt(this.device.context.partialOpenMs, 10);
        this.partialOpenMs = Number.isFinite(partialOpenMs) && partialOpenMs > 0 ? partialOpenMs : 0;

        const stopBeforeCloseMs = parseInt(this.device.context.stopBeforeCloseMs, 10);
        this.stopBeforeCloseMs = Number.isFinite(stopBeforeCloseMs) && stopBeforeCloseMs >= 0
            ? stopBeforeCloseMs
            : DEFAULT_STOP_BEFORE_CLOSE_MS;

        // Pending side effects we may need to cancel: the partial-open auto-stop
        // and the close that trails a stop in the stop-before-close path.
        this.partialStopTimer = null;
        this.pendingCloseTimer = null;
        // A partial open that has fired its open but is still waiting for the
        // controller to report it's moving before arming the auto-stop.
        this.partialPending = false;
        // Bumped whenever a partial open starts or is superseded/cancelled, so a
        // stale auto-stop (and its re-sends) from an earlier flow bails out.
        this.partialGeneration = 0;

        let initialTarget;
        if (this.stateMapping) {
            initialTarget = this._seedMappedState(dps);
        } else {
            // Seed the initial state from whatever the device has already reported.
            // If it hasn't reported yet, fall back to the persisted target, then to
            // CLOSED (the safer assumption for a gate). The real state DP almost
            // always arrives within a second of connecting and corrects this.
            let isOpen = this._mapDpState(dps[this.dpState]);
            if (isOpen === null) {
                isOpen = this.accessory.context.cachedTargetDoorState === Characteristic.TargetDoorState.OPEN;
            }
            this.currentDoorState = isOpen
                ? Characteristic.CurrentDoorState.OPEN
                : Characteristic.CurrentDoorState.CLOSED;
            initialTarget = isOpen
                ? Characteristic.TargetDoorState.OPEN
                : Characteristic.TargetDoorState.CLOSED;
        }
        this.accessory.context.cachedTargetDoorState = initialTarget;
        // The level-triggered dispatch baseline (see setTargetDoorState). Held
        // separately from cachedTargetDoorState because that one mirrors every
        // reported value for HomeKit's benefit — including the transient "stopped"
        // our own stop-before-close produces — which must not move this baseline.
        this._committedTarget = initialTarget;

        this.characteristicTargetDoorState = service.getCharacteristic(Characteristic.TargetDoorState)
            .updateValue(initialTarget)
            .onGet(() => this._reportDoorState(this.accessory.context.cachedTargetDoorState))
            .onSet(value => this.setTargetDoorState(value));

        this.characteristicCurrentDoorState = service.getCharacteristic(Characteristic.CurrentDoorState)
            .updateValue(this.currentDoorState)
            .onGet(() => this._reportDoorState(this.currentDoorState));

        // The controller exposes limit switches (l_open/l_close) but they don't
        // work in practice on every controller (they can be opted into as
        // endpoint evidence via dpLimitOpen/dpLimitClosed), and there's no
        // obstruction sensor wired up, so this is always reported clear.
        service.getCharacteristic(Characteristic.ObstructionDetected)
            .updateValue(false)
            .onGet(() => this._reportDoorState(false));

        const partialSwitch = this.accessory.getServiceById(Service.Switch, 'partialOpen');
        if (partialSwitch) {
            const onChar = partialSwitch.getCharacteristic(Characteristic.On)
                .updateValue(this._partialSwitchIsOn())
                .onGet(() => this._reportDoorState(this._partialSwitchIsOn()))
                .onSet(value => {
                    // Stateful: the switch is ON while the gate is open,
                    // opening or parked part-way in HomeKit's view. Tapping it
                    // ON triggers a partial-open; tapping it OFF triggers a
                    // full close.
                    if (value) {
                        this._handlePartialOpen();
                    } else {
                        this.setTargetDoorState(Characteristic.TargetDoorState.CLOSED);
                    }
                });
            this.characteristicPartialOpen = onChar;
        }

        const forceOpenSwitch = this.accessory.getServiceById(Service.Switch, 'forceOpen');
        if (forceOpenSwitch) {
            const onChar = forceOpenSwitch.getCharacteristic(Characteristic.On)
                .updateValue(false)
                .onGet(() => false)
                .onSet(value => {
                    if (!value) return;
                    this.setTargetDoorState(Characteristic.TargetDoorState.OPEN, true);
                    setImmediate(() => onChar.updateValue(false));
                });
            this.characteristicForceOpen = onChar;
        }

        const forceCloseSwitch = this.accessory.getServiceById(Service.Switch, 'forceClose');
        if (forceCloseSwitch) {
            const onChar = forceCloseSwitch.getCharacteristic(Characteristic.On)
                .updateValue(false)
                .onGet(() => false)
                .onSet(value => {
                    if (!value) return;
                    this.setTargetDoorState(Characteristic.TargetDoorState.CLOSED, true);
                    setImmediate(() => onChar.updateValue(false));
                });
            this.characteristicForceClose = onChar;
        }

        this.device.on('change', (changes, state) => this._onDeviceChange(changes, state));
    }

    // Reads the state* options. Config is a public API and a bad value must not
    // take the child bridge down, so an invalid value falls back to its default
    // and an ambiguous (duplicate) mapping disables the mapped model
    // altogether, each with a warning naming the device.
    _configureStateMapping() {
        const context = this.device.context;
        const isSet = key => context[key] !== undefined && context[key] !== null && context[key] !== '';
        this.stateMapping = null;
        if (!Object.keys(DEFAULT_STATE_MAPPING).some(isSet)) return;

        const defaults = {...DEFAULT_STATE_MAPPING};
        // A controller with per-direction values has no shared moving value.
        if (isSet('stateOpening') || isSet('stateClosing')) defaults.stateMoving = null;

        const mapping = {};
        for (const key of Object.keys(defaults)) {
            const value = isSet(key) ? this._parseMappedValue(context[key]) : defaults[key];
            if (value === null || Number.isInteger(value)) {
                mapping[key] = value;
            } else {
                const fallback = defaults[key] === null ? 'ignoring it' : `using the default ${defaults[key]}`;
                this.log.warn(`[SimpleGarageDoor] ${context.name}: ${key} must be a whole number — ${fallback}`);
                mapping[key] = defaults[key];
            }
        }
        const values = Object.values(mapping).filter(value => value !== null);
        if (new Set(values).size !== values.length) {
            this.log.warn(`[SimpleGarageDoor] ${context.name}: stateOpen, stateClosed, stateMoving, stateOpening and stateClosing must all differ — ignoring them and using the 11/12/13 state model`);
            return;
        }
        this.stateMapping = mapping;
    }

    _configureLimitSwitches() {
        this.dpLimitOpen = this._getCustomDP(this.device.context.dpLimitOpen) || null;
        this.dpLimitClosed = this._getCustomDP(this.device.context.dpLimitClosed) || null;
        if ((this.dpLimitOpen || this.dpLimitClosed) && !this.stateMapping) {
            this.log.warn(`[SimpleGarageDoor] ${this.device.context.name}: dpLimitOpen/dpLimitClosed only take effect together with stateOpen/stateMoving/stateClosed — ignoring them`);
            this.dpLimitOpen = null;
            this.dpLimitClosed = null;
        }
    }

    // Maps a raw status DP value to open (true) / closed (false) / unknown
    // (null). 11 (stopped) and 12 (opening or open) are both "open" as far as
    // HomeKit is concerned; 13 (closing or closed) is "closed".
    _mapDpState(raw) {
        const value = this._normalizeDpState(raw);
        if (value === STATE_STOPPED || value === STATE_OPENING_OR_OPEN) return true;
        if (value === STATE_CLOSING_OR_CLOSED) return false;
        return null;
    }

    // Reduces a raw status DP value (11/12/13, as a number or numeric string,
    // or a word such as "closed") to one of the STATE_* constants. Anything
    // unrecognised is passed through and so maps to "unknown".
    _normalizeDpState(raw) {
        if (typeof raw !== 'string') return raw;
        const word = raw.trim().toLowerCase();
        if (WORD_STATES.hasOwnProperty(word)) return WORD_STATES[word];
        return parseInt(word, 10);
    }

    _onDeviceChange(changes, state) {
        if (this.stateMapping) return this._onMappedDeviceChange(changes, state);
        if (!changes || !changes.hasOwnProperty(this.dpState)) return;
        // Mid stop-before-close: the stop we just issued can briefly report 11
        // (=OPEN), which would fight the close we're about to send. Ignore
        // status reports until the close has gone out.
        if (this.pendingCloseTimer) return;
        const raw = this._normalizeDpState(changes[this.dpState]);
        const isOpen = this._mapDpState(raw);
        if (isOpen === null) {
            this.log.debug(`[SimpleGarageDoor] ${this.device.context.name}: ignoring unknown state DP value ${describeDp(changes[this.dpState], this.dpState, this.device)}`);
            return;
        }
        // Keep the level-triggered dispatch baseline honest with the gate's real
        // position, but only from a DEFINITIVE report — 12 (opening/open) or 13
        // (closing/closed). A bare 11 (stopped) is skipped: it is exactly what our
        // own stop-before-close pulse makes the controller report, and over the LAN
        // that report can land just after the stop→close window. Letting it flip
        // the committed target back to OPEN is what let HomeKit's repeat close fire
        // a second stop-before-close into the already-closing gate. A genuine
        // external open always passes through 12 first, so nothing is missed.
        if (raw === STATE_OPENING_OR_OPEN || raw === STATE_CLOSING_OR_CLOSED) {
            const {Characteristic} = this.hap;
            this._committedTarget = isOpen ? Characteristic.TargetDoorState.OPEN : Characteristic.TargetDoorState.CLOSED;
        }
        this._applyReportedState(isOpen);
    }

    // Mirrors the device's reported state onto both door-state characteristics
    // (and the partial-open switch). Driving TargetDoorState from the DP too —
    // not just CurrentDoorState — is what keeps HomeKit honest when the gate is
    // operated outside HomeKit.
    _applyReportedState(isOpen) {
        const {Characteristic} = this.hap;
        const current = isOpen
            ? Characteristic.CurrentDoorState.OPEN
            : Characteristic.CurrentDoorState.CLOSED;
        const target = isOpen
            ? Characteristic.TargetDoorState.OPEN
            : Characteristic.TargetDoorState.CLOSED;

        if (this.currentDoorState !== current) {
            this.currentDoorState = current;
            this.characteristicCurrentDoorState.updateValue(current);
        }
        if (this.accessory.context.cachedTargetDoorState !== target) {
            this.accessory.context.cachedTargetDoorState = target;
            if (this.characteristicTargetDoorState) this.characteristicTargetDoorState.updateValue(target);
        }
        if (this.characteristicPartialOpen) {
            this.characteristicPartialOpen.updateValue(isOpen);
        }

        // A partial open fires its open and then waits for the controller to
        // confirm the gate is actually moving before starting the auto-stop
        // countdown — see _handlePartialOpen.
        if (this.partialPending && isOpen) this._armPartialStop();
    }

    // ---- Mapped (distinct endpoint + shared moving value) model ----------

    _parseMappedValue(raw) {
        if (typeof raw === 'string') return raw.trim() ? Number(raw.trim()) : NaN;
        return raw;
    }

    // A limit switch reading as true / false / null (absent or unreadable).
    _readLimit(state, dp) {
        if (!dp || !state || !state.hasOwnProperty(dp)) return null;
        const raw = state[dp];
        if (typeof raw === 'boolean') return raw;
        if (typeof raw === 'number') return raw !== 0;
        if (typeof raw === 'string') {
            const word = raw.trim().toLowerCase();
            if (word === 'true' || word === '1') return true;
            if (word === 'false' || word === '0') return false;
        }
        return null;
    }

    // Which endpoint the gate is confirmed to be at (a TargetDoorState value),
    // or null while it's between them or nothing definite is known. The status
    // DP is authoritative. Opted-in limit switches can only *add* an endpoint
    // the status DP hasn't caught up with yet — never override a definite
    // status, since the two DPs can arrive in either order. Both limits active
    // at once is contradictory and ignored.
    _readEndpoint(state) {
        const {TargetDoorState} = this.hap.Characteristic;
        const raw = this._parseMappedValue(state ? state[this.dpState] : undefined);
        if (raw === this.stateMapping.stateOpen) return TargetDoorState.OPEN;
        if (raw === this.stateMapping.stateClosed) return TargetDoorState.CLOSED;

        const atOpen = this._readLimit(state, this.dpLimitOpen);
        const atClosed = this._readLimit(state, this.dpLimitClosed);
        if (atOpen && atClosed) {
            this.log.debug(`[SimpleGarageDoor] ${this.device.context.name}: both limit switches report active — ignoring them`);
            return null;
        }
        if (atOpen) return TargetDoorState.OPEN;
        if (atClosed) return TargetDoorState.CLOSED;
        return null;
    }

    // The direction a per-direction travel value reports (a TargetDoorState
    // value), or null for anything else.
    _reportedDirection(raw) {
        const {TargetDoorState} = this.hap.Characteristic;
        const value = this._parseMappedValue(raw);
        if (value === null || value === undefined) return null;
        if (value === this.stateMapping.stateOpening) return TargetDoorState.OPEN;
        if (value === this.stateMapping.stateClosing) return TargetDoorState.CLOSED;
        return null;
    }

    // Travelling in either direction, per the shared or a per-direction value.
    _isMappedMoving(state) {
        const raw = state ? state[this.dpState] : undefined;
        const value = this._parseMappedValue(raw);
        if (value === null || value === undefined) return false;
        return value === this.stateMapping.stateMoving || this._reportedDirection(raw) !== null;
    }

    // Direction of a "moving" report (a TargetDoorState value). Leaving a known
    // endpoint can only head for the other one, whoever started it — which is
    // what keeps a physical remote or the Tuya app from showing up backwards.
    // Once off the endpoint, a command this plugin sent since decides (a
    // reversal mid-travel keeps reporting the same moving value). With neither,
    // keep the direction already shown, and as a last resort the last target.
    _movementDirection() {
        const {CurrentDoorState, TargetDoorState} = this.hap.Characteristic;
        if (this._endpoint === TargetDoorState.CLOSED) return TargetDoorState.OPEN;
        if (this._endpoint === TargetDoorState.OPEN) return TargetDoorState.CLOSED;
        if (this._localDirection !== null) return this._localDirection;
        if (this.currentDoorState === CurrentDoorState.OPENING) return TargetDoorState.OPEN;
        if (this.currentDoorState === CurrentDoorState.CLOSING) return TargetDoorState.CLOSED;
        if (this._committedTarget !== null && this._committedTarget !== undefined) return this._committedTarget;
        return this.accessory.context.cachedTargetDoorState === TargetDoorState.OPEN
            ? TargetDoorState.OPEN : TargetDoorState.CLOSED;
    }

    // Resolves the device state into a CurrentDoorState, updating the endpoint
    // / direction bookkeeping on the way. Returns null for an unknown report.
    _resolveMappedState(state) {
        const {CurrentDoorState, TargetDoorState} = this.hap.Characteristic;
        const endpoint = this._readEndpoint(state);
        if (endpoint !== null) {
            this._setEndpoint(endpoint);
            this._localDirection = null;
            this._setStoppedPartWay(false);
            this._committedTarget = endpoint;
            return endpoint === TargetDoorState.OPEN ? CurrentDoorState.OPEN : CurrentDoorState.CLOSED;
        }
        if (!this._isMappedMoving(state)) return null;
        // There's no stopped value, so the travel value we last saw stays put
        // after our stop lands; resolving it again (a limit switch changing,
        // a restart) must not undo the part-way stop we know about.
        if (this._stoppedPartWay) return CurrentDoorState.STOPPED;
        const reported = this._reportedDirection(state[this.dpState]);
        const direction = reported !== null ? reported : this._movementDirection();
        this._setEndpoint(null);
        this._committedTarget = direction;
        return direction === TargetDoorState.OPEN ? CurrentDoorState.OPENING : CurrentDoorState.CLOSING;
    }

    // The endpoint and a part-way stop are persisted with the accessory, so a
    // restart while the gate reads "moving" can still tell which way it went
    // (or that we parked it), instead of guessing from the target alone.
    _setEndpoint(endpoint) {
        this._endpoint = endpoint;
        this.accessory.context.garageEndpoint = endpoint;
    }

    _setStoppedPartWay(stopped) {
        this._stoppedPartWay = stopped;
        this.accessory.context.garageStoppedPartWay = stopped;
    }

    _seedMappedState(dps) {
        const {CurrentDoorState, TargetDoorState} = this.hap.Characteristic;
        const context = this.accessory.context;
        const known = value => value === TargetDoorState.OPEN || value === TargetDoorState.CLOSED;
        this._endpoint = known(context.garageEndpoint) ? context.garageEndpoint : null;
        this._stoppedPartWay = context.garageStoppedPartWay === true;
        this._localDirection = null;
        this._committedTarget = context.cachedTargetDoorState === TargetDoorState.OPEN
            ? TargetDoorState.OPEN : TargetDoorState.CLOSED;
        this.currentDoorState = null;

        const current = this._resolveMappedState(dps);
        if (current === null) {
            // Nothing usable reported yet: fall back to the persisted target, as
            // the 11/12/13 model does. The first real report corrects it.
            this.currentDoorState = this._committedTarget === TargetDoorState.OPEN
                ? CurrentDoorState.OPEN : CurrentDoorState.CLOSED;
        } else {
            this.currentDoorState = current;
        }
        return this._committedTarget;
    }

    _onMappedDeviceChange(changes, state) {
        const relevant = [this.dpState, this.dpLimitOpen, this.dpLimitClosed]
            .some(dp => dp && changes && changes.hasOwnProperty(dp));
        if (!relevant) return;
        // TuyaAccessory passes its merged state alongside the changes; a limit
        // switch can change on its own, so resolve against the whole picture.
        const merged = {...(state || this.device.state || {}), ...changes};
        if (this.pendingCloseTimer) {
            // Mid stop-before-close the stop can produce transient reports that
            // must not fight the close we're about to send — but a gate that's
            // already shut needs no close at all.
            if (this._readEndpoint(merged) !== this.hap.Characteristic.TargetDoorState.CLOSED) return;
            this._cancelPendingClose();
        }
        // The status DP only arrives in `changes` when its value changed, so a
        // fresh per-direction value is genuine travel — e.g. a remote restarting
        // a gate we parked — and ends any part-way stop.
        if (changes.hasOwnProperty(this.dpState) && this._reportedDirection(changes[this.dpState]) !== null) {
            this._setStoppedPartWay(false);
        }
        const current = this._resolveMappedState(merged);
        if (current === null) {
            this.log.debug(`[SimpleGarageDoor] ${this.device.context.name}: ignoring unknown state DP value ${describeDp(merged[this.dpState], this.dpState, this.device)}`);
            return;
        }
        const {CurrentDoorState} = this.hap.Characteristic;
        // Reaching fully open ends any partial open. A closed report while a
        // partial is still waiting for movement is just the starting position.
        if (current === CurrentDoorState.OPEN || (current === CurrentDoorState.CLOSED && !this.partialPending)) {
            this._cancelPartialStop();
        }
        this._applyMappedState(current);
    }

    _applyMappedState(current) {
        const {CurrentDoorState, TargetDoorState} = this.hap.Characteristic;
        if (this.currentDoorState !== current) {
            this.currentDoorState = current;
            this.characteristicCurrentDoorState.updateValue(current);
        }
        let target = null;
        if (current === CurrentDoorState.OPEN || current === CurrentDoorState.OPENING) target = TargetDoorState.OPEN;
        if (current === CurrentDoorState.CLOSED || current === CurrentDoorState.CLOSING) target = TargetDoorState.CLOSED;
        if (target !== null && this.accessory.context.cachedTargetDoorState !== target) {
            this.accessory.context.cachedTargetDoorState = target;
            if (this.characteristicTargetDoorState) this.characteristicTargetDoorState.updateValue(target);
        }
        if (this.characteristicPartialOpen) {
            this.characteristicPartialOpen.updateValue(this._partialSwitchIsOn());
        }
        if (this.partialPending && current === CurrentDoorState.OPENING) this._armPartialStop();
    }

    // ---- Commands --------------------------------------------------------

    _partialSwitchIsOn() {
        const {CurrentDoorState} = this.hap.Characteristic;
        return [CurrentDoorState.OPEN, CurrentDoorState.OPENING, CurrentDoorState.STOPPED].includes(this.currentDoorState);
    }

    // onGet helper: a cached/optimistic door value is fine to report while the
    // gate is reachable, but when it's offline HomeKit must show "No Response"
    // instead of a stale state that makes the gate look online and accept taps.
    // The same goes for a position nothing has confirmed since a cloud outage.
    _reportDoorState(value) {
        const positionDps = [this.dpState, this.dpLimitOpen, this.dpLimitClosed].filter(Boolean);
        if (!this.device.connected || !this._canRead(positionDps)) throw this._commError();
        return value;
    }

    // `force` comes from the Force Open/Close switches: in the mapped model it
    // lets them restart a gate we parked part-way, whose target is unchanged.
    setTargetDoorState(value, force = false) {
        // Surface "No Response" for a tap on an unreachable gate instead of
        // silently dropping the command (the write helpers would otherwise just
        // log and skip, leaving HomeKit to believe the open/close succeeded).
        if (!this.device.connected) throw this._commError();

        // The opener is level-triggered: act only when the requested target
        // differs from the one we've already committed to. HomeKit re-sends the
        // same target after a tap — a second controller echoing it, or its own
        // retry a few seconds later — and acting on that repeat would fire another
        // open/close. For a close that means a second stop-before-close into the
        // already-closing gate, halting it mid-travel and restarting it (the
        // reported stutter). A genuine request always flips the target (the Home
        // app toggles to the opposite state). The committed target is reconciled
        // with the gate's real position in _onDeviceChange so external operation
        // still works — but only from a definitive report, never from the
        // "stopped" transient our own stop produces, so the repeat stays caught.
        if (value === this._committedTarget && !(force && this._stoppedPartWay)) {
            this.log.debug(`[SimpleGarageDoor] ${this.device.context.name}: target unchanged — ignoring repeat request`);
            return;
        }

        // A direct open/close (the GarageDoorOpener target, a Force switch, or
        // the partial switch tapped OFF) is manual control: cancel any pending
        // partial-open auto-stop so it can't halt this movement part-way. This
        // must run only for a genuine target change, AFTER the repeat check
        // above: a partial open drives the committed target to OPEN itself, so
        // HomeKit's repeat of that OPEN re-enters here, and cancelling on that
        // swallowed repeat would tear down the auto-stop the partial just armed —
        // letting the gate run all the way open instead of parking part-way.
        this._cancelPartialStop();

        this._applyTarget(value);
    }

    // Optimistically reflects the requested target in HomeKit and fires the
    // matching action on the device. CurrentDoorState is intentionally left to
    // catch up from the status DP. The device echoes the action DP back to
    // false on its own; we don't wait for it.
    _applyTarget(value) {
        const {Characteristic} = this.hap;
        const open = value === Characteristic.TargetDoorState.OPEN;
        this._committedTarget = value;
        this.accessory.context.cachedTargetDoorState = value;
        if (this.characteristicTargetDoorState) this.characteristicTargetDoorState.updateValue(value);
        if (this.stateMapping) {
            this._localDirection = value;
            this._setStoppedPartWay(false);
            // Already travelling (or parked part-way): the shared moving value
            // won't change, so no report will flip the direction for us.
            if (this._endpoint === null && this._isMappedMoving(this.device.state)) {
                this._applyMappedState(open ? Characteristic.CurrentDoorState.OPENING : Characteristic.CurrentDoorState.CLOSING);
            }
        }
        if (open) this._sendOpen();
        else this._sendClose();
    }

    // Fires a door command. In the mapped model a command that never reached
    // the gate (offline, write refused) must not leave its target committed,
    // or HomeKit's retry would be swallowed as a repeat.
    _sendCommand(dps, target) {
        this.setMultiStateLegacyAsync(dps).catch(() => {
            if (!this.stateMapping || this._committedTarget !== target) return;
            this.log.debug(`[SimpleGarageDoor] ${this.device.context.name}: command ${JSON.stringify(dps)} not delivered — the next request will be sent again`);
            this._committedTarget = null;
            this._localDirection = null;
        });
    }

    // Open is always safe to fire directly — the controller reverses on its
    // own, even mid-close. Abandon any pending stop-before-close.
    _sendOpen() {
        this._cancelPendingClose();
        this.log.debug(`[SimpleGarageDoor] ${this.device.context.name}: open (dp${this.dpOpen})`);
        this._sendCommand({[this.dpOpen]: true}, this.hap.Characteristic.TargetDoorState.OPEN);
    }

    // Close is ignored while the gate is actively moving, so fire it directly
    // only when the gate is known to be stationary (11, or fully open in the
    // mapped model). Otherwise stop first, wait stopBeforeCloseMs, then close.
    // The mapped model's shared moving value can't tell a moving gate from one
    // we parked, and a delivered stop isn't proof it halted, so it keeps the
    // stop/wait path there too (a stop on a parked gate is a harmless no-op).
    _sendClose() {
        const {TargetDoorState} = this.hap.Characteristic;
        const name = this.device.context.name;
        if (this.pendingCloseTimer) {
            // A stop-before-close is already running — don't restart it (and
            // push the close out) on a duplicate or retransmitted request.
            this.log.debug(`[SimpleGarageDoor] ${name}: close ignored — a stop-before-close is already running`);
            return;
        }
        const endpoint = this.stateMapping ? this._readEndpoint(this.device.state) : null;
        if (endpoint === TargetDoorState.CLOSED) {
            this.log.debug(`[SimpleGarageDoor] ${name}: close skipped — gate already closed`);
            this._applyMappedState(this.hap.Characteristic.CurrentDoorState.CLOSED);
            return;
        }
        if (this.stateMapping ? endpoint === TargetDoorState.OPEN : this._isStopped()) {
            this.log.debug(`[SimpleGarageDoor] ${name}: close (dp${this.dpClose}) — gate already stopped`);
            this._sendCommand({[this.dpClose]: true}, TargetDoorState.CLOSED);
            return;
        }
        this.log.debug(`[SimpleGarageDoor] ${name}: stop-before-close — stop (dp${this.dpStop}) now, close (dp${this.dpClose}) in ${this.stopBeforeCloseMs}ms`);
        this.setMultiStateLegacyInBackground({[this.dpStop]: true});
        this.pendingCloseTimer = setTimeout(() => {
            this.pendingCloseTimer = null;
            this.log.debug(`[SimpleGarageDoor] ${name}: stop-before-close — firing close (dp${this.dpClose})`);
            this._sendCommand({[this.dpClose]: true}, TargetDoorState.CLOSED);
        }, this.stopBeforeCloseMs);
    }

    // True only when the controller reports the gate is stopped (11) — the one
    // state where it will accept a close without a stop first.
    _isStopped() {
        const raw = this.device.state ? this.device.state[this.dpState] : undefined;
        return this._normalizeDpState(raw) === STATE_STOPPED;
    }

    _cancelPendingClose() {
        if (this.pendingCloseTimer) {
            clearTimeout(this.pendingCloseTimer);
            this.pendingCloseTimer = null;
        }
    }

    // Partial open: fire the open action, wait partialOpenMs, then fire a stop
    // so the gate ends up parked part-way.
    //
    // The auto-stop is anchored to the controller *reporting the gate is moving*
    // (the status DP flipping to OPEN, or to the moving value in the mapped
    // model), not to the button press: the open command takes time to reach the
    // gate, and a stop fired before the gate is actually moving lands as a no-op
    // the controller drops — letting the gate run all the way open. If the gate
    // already reads open/opening, no fresh report is coming, so we arm straight
    // away. In the mapped model a gate already fully open needs no stop at all.
    _handlePartialOpen() {
        const {Characteristic} = this.hap;
        const name = this.device.context.name;
        if (!this.device.connected) throw this._commError();
        if (!this.partialOpenMs) return;
        if (this.partialPending || this.partialStopTimer) {
            // Re-entrant press while a partial is already in progress (e.g. a
            // HomeKit/iOS WRITE retransmit) — ignore so the stop isn't pushed
            // out, which would let the gate run further than intended.
            this.log.debug(`[SimpleGarageDoor] ${name}: partial press ignored — a partial open is already running`);
            return;
        }

        this.log.debug(`[SimpleGarageDoor] ${name}: partial open — opening, will stop ${this.partialOpenMs}ms after the gate starts moving`);
        this.partialGeneration++;
        this.partialPending = true;
        this._applyTarget(Characteristic.TargetDoorState.OPEN);

        if (this.stateMapping) {
            if (this._readEndpoint(this.device.state) === Characteristic.TargetDoorState.OPEN) this._cancelPartialStop();
            else if (this.currentDoorState === Characteristic.CurrentDoorState.OPENING) this._armPartialStop();
            return;
        }
        const reported = this.device.state ? this.device.state[this.dpState] : undefined;
        if (this._mapDpState(reported) === true) this._armPartialStop();
    }

    _armPartialStop() {
        if (!this.partialPending || this.partialStopTimer) return;
        this.partialPending = false;
        const name = this.device.context.name;
        const generation = this.partialGeneration;
        this.partialStopTimer = setTimeout(() => {
            this.partialStopTimer = null;
            this.log.debug(`[SimpleGarageDoor] ${name}: partial open — firing stop (dp${this.dpStop})`);
            this._sendPartialStop(generation, 1);
        }, this.partialOpenMs);
    }

    // The controller occasionally drops a lone write (its command queue can
    // coalesce back-to-back writes, and brief Wi-Fi blips lose individual
    // packets), and a dropped stop here is exactly what lets a partial open run
    // all the way. Re-send it a few times; a stop on an already-parked gate is a
    // harmless no-op. Bails out if the flow was superseded mid-way.
    _sendPartialStop(generation, attempt) {
        if (generation !== this.partialGeneration) return;
        if (this.stateMapping) {
            if (!this._canWrite()) return;
            // The controller keeps reporting "moving" after a stop, so nothing
            // will tell us it parked. Show STOPPED once a stop was delivered,
            // until an endpoint report or a new command resolves it.
            this.setMultiStateLegacyAsync({[this.dpStop]: true}).then(() => {
                if (generation !== this.partialGeneration || !this._canWrite()) return;
                this._setStoppedPartWay(true);
                this._applyMappedState(this.hap.Characteristic.CurrentDoorState.STOPPED);
            }, () => {});
        } else {
            this.setMultiStateLegacyInBackground({[this.dpStop]: true});
        }
        if (attempt < 3) setTimeout(() => this._sendPartialStop(generation, attempt + 1), 300);
    }

    _cancelPartialStop() {
        this.partialPending = false;
        this.partialGeneration++;
        if (this.partialStopTimer) {
            clearTimeout(this.partialStopTimer);
            this.partialStopTimer = null;
        }
    }
}

module.exports = SimpleGarageDoorAccessory;
