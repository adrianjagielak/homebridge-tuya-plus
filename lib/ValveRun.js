'use strict';

/*
 * ValveRun
 * --------
 * One valve and its run timer: when a run ends, and that the valve really closes
 * then. An "off" that gets lost leaves the water running, so it is sent again until
 * the valve has closed or a new run starts.
 *
 * "Off" can get lost without an error. A LAN connection whose other end is gone
 * still takes commands for up to a minute, for example. The only proof that a valve
 * has closed is therefore a report from the device (TuyaDevice's 'report' event).
 * What HomeKit shows and `device.state` can both be out of date, so neither is used
 * to decide anything here.
 *
 * Sending "off" to a closed valve does no harm, but sending it to one that was
 * opened again would end that run. If a valve was closed and opened again while it
 * was out of reach, nothing shows that it's a new run. It is closed then, since the
 * water may have been running all along.
 *
 * Times are from performance.now(), here and for reports: unlike Date.now() it
 * can't jump when the system clock is corrected.
 */

const CHECK_MS = 1000;

// A LAN device counts as connected a moment before the session is set up and it
// can read a command.
const SETTLE_MS = 1500;

// How long to wait before sending "off" again; doubles every time.
const REJECTED_RETRY_MS = 5000;
const UNCONFIRMED_RETRY_MS = 30000;
const MAX_RETRY_MS = 120000;

// The device normally confirms an accepted "off" by itself, within seconds. Ask
// for its state if it doesn't.
const ASK_AFTER_MS = 10000;

// A report of a closed valve this soon after an "on" may be from before it.
const START_GRACE_MS = 10000;

// Many devices drop their LAN connection every few minutes and are back seconds
// later. That isn't worth a warning.
const OVERDUE_MS = 10000;

// A valve that closes by itself this soon isn't worth one either.
const CLOSES_SOON_MS = 120000;

// A device can be configured with more valves than it has. Those are never
// reported, so give up on them, but not before a dead LAN connection is noticed.
const MAX_TRIES_IF_UNKNOWN = 4;

class ValveRun {
    // getDuration() seconds a run takes, or null for no limit
    // write()       send "off"; resolves to whether it was accepted, never rejects
    // show(active, inUse, remainingSeconds)
    //               update HomeKit; called repeatedly
    constructor({device, dp, log, label, getDuration, write, show}) {
        Object.assign(this, {_device: device, _dp: dp, _log: log, _label: label, _getDuration: getDuration, _write: write});
        this._show = (active, inUse) => show(active, inUse, this.remaining);

        this._phase = 'closed'; // 'running' | 'closing'
        this._endsAt = null;
        this._runTimer = null;
        this._checkTimer = null;
        this._lastSend = 0;

        // When the device's own countdown will have closed the valve, or null.
        this.closesItselfAt = null;
        // The current run was inferred from an open valve that should have closed by
        // itself. If that report was old, the valve is closed after all.
        this._isAssumed = false;

        this._isKnown = device.state[dp] !== undefined; // the device has this valve
        this._mayBeOpen = false;
        this._startAnsweredAt = -Infinity;
        this._wasOpenSinceStart = false;

        device.on('reachable', () => { if (this.isClosing) this._sendSoon(); });
        device.on('report', (dps, takenAt = performance.now()) => {
            if (dps.hasOwnProperty(dp)) this._onReport(!!dps[dp], takenAt);
        });
        if (device.state[dp]) this._onReport(true, performance.now());
        else this._show(false, false);
    }

    get isRunning() { return this._phase === 'running'; }
    get isClosing() { return this._phase === 'closing'; }

    // Running, and not just because HomeKit asked for it: the device said so.
    get isConfirmed() { return this.isRunning && this._wasOpenSinceStart && !this._isAssumed; }

    get remaining() {
        return this._endsAt === null ? 0 : Math.max(0, Math.round((this._endsAt - performance.now()) / 1000));
    }

    /* ------------------------------------------------------------------ *
     *  What HomeKit asks for
     * ------------------------------------------------------------------ */

    // An "on" is sent, or about to be. Call startAnswered() once it's known what
    // came of it.
    start() {
        this._wasOpenSinceStart = false;
        this._startAnsweredAt = Infinity;
        this.closesItselfAt = null;
        this._isAssumed = false;
        this._run();
    }

    // A command that was sent may have opened the valve, even if it failed.
    startAnswered(wasSent) {
        if (wasSent) this._mayBeOpen = true;
        this._startAnsweredAt = performance.now();
        if (this.isClosing && this._hasNeverOpened()) this._closed();
    }

    // The open valve's run starts over, with the full duration.
    restart() {
        this._isAssumed = false;
        this._run();
    }

    // Pass `isAccepted` if the "off" was sent already, and what came of it.
    stop(isAccepted) {
        this._close(isAccepted === false, isAccepted);
    }

    /* ------------------------------------------------------------------ *
     *  The run
     * ------------------------------------------------------------------ */

    _run() {
        this._clearTimers();
        this._phase = 'running';
        const seconds = this._getDuration();
        if (seconds !== null) {
            this._endsAt = performance.now() + seconds * 1000;
            this._runTimer = setTimeout(() => {
                this._log.debug(`${this._device.context.name}: time is up, switching ${this._label} off.`);
                this._close(true);
            }, seconds * 1000);
        }
        this._show(true, true);
    }

    _clearTimers() {
        clearTimeout(this._runTimer);
        clearInterval(this._checkTimer);
        this._endsAt = null;
        this._lastSend++; // the outcome of an "off" on its way doesn't matter anymore
    }

    _onReport(isOpen, takenAt) {
        this._isKnown = true;
        if (isOpen) {
            // An "on" from HomeKit that was never sent has a timer too, but someone
            // else has only opened the valve now.
            const isOpenedByOthers = this.isRunning && !this._mayBeOpen;
            this._mayBeOpen = true;
            this._wasOpenSinceStart = true;
            if (this._phase === 'closed' || isOpenedByOthers) this._run();
            else if (this.isClosing && performance.now() >= this._closedByDeviceAt) {
                this.closesItselfAt = null;
                this._isAssumed = true;
                this._run();
            }
        } else if (this._wasOpenSinceStart || takenAt - this._startAnsweredAt >= START_GRACE_MS || (this.isClosing && this._isAccepted)) {
            this._closed();
        }
    }

    _closed() {
        const wasWarned = this.isClosing && this._isWarned;
        this._clearTimers();
        this._phase = 'closed';
        this._mayBeOpen = false;
        this._wasOpenSinceStart = false;
        this.closesItselfAt = null;
        this._isAssumed = false;
        if (wasWarned) this._log.info(`${this._device.context.name}: ${this._label} is closed now.`);
        this._show(false, false);
    }

    /* ------------------------------------------------------------------ *
     *  Closing
     * ------------------------------------------------------------------ */

    // In use until the device says otherwise. `active` is what HomeKit shows the
    // valve as set to: off if that's where the "off" came from.
    _close(active, isAccepted) {
        const now = performance.now();
        if (this._hasNeverOpened()) return this._closed();

        // With its own countdown the device has closed the valve by then, or has
        // already if we lost contact before. If the valve is reported as open after
        // that, it's a new run.
        const isRepeated = this.isClosing;
        const closesItself = !isRepeated && this.closesItselfAt !== null && (this.closesItselfAt > now || !this._isReachable());

        this._clearTimers();
        if (!isRepeated) {
            this._phase = 'closing';
            this._closingSince = now;
            this._isWarned = false;
        }
        if (!isRepeated || now >= this._closedByDeviceAt) this._closedByDeviceAt = closesItself ? this.closesItselfAt : Infinity;
        this._isAssumedClosed = false;
        this._checkTimer = setInterval(() => this._check(), CHECK_MS);
        this._sendSoon();
        this._show(active, true);
        if (isAccepted !== undefined) {
            this._sendAt = Infinity;
            this._scheduleNext(isAccepted);
        } else if (now < this._closedByDeviceAt) {
            this._send();
        }
    }

    // Not known as long as an "on" is on its way: it can still open the valve.
    _hasNeverOpened() {
        return !this._mayBeOpen && this._startAnsweredAt !== Infinity && !this._isReachable();
    }

    _isReachable() {
        return !!(this._device.connected || this._device.acceptsCommands);
    }

    // The next check does it, so that the state a device reports on connecting can
    // arrive first.
    _sendSoon(delay = 0) {
        this._tries = 0;
        this._isAccepted = false;
        this._askAt = Infinity;
        this._sendAt = performance.now() + delay;
    }

    async _send() {
        if (!this._isKnown && this._tries >= MAX_TRIES_IF_UNKNOWN) return this._closed();

        const send = ++this._lastSend;
        this._isAccepted = false;
        this._askAt = Infinity;
        this._sendAt = Infinity;

        const isAccepted = await this._write();
        if (send === this._lastSend) this._scheduleNext(isAccepted);
    }

    _scheduleNext(isAccepted) {
        const now = performance.now();
        const isPromising = isAccepted && this._isKnown;
        const retryAfter = isPromising ? UNCONFIRMED_RETRY_MS : REJECTED_RETRY_MS;
        this._isAccepted = isAccepted;
        this._askAt = isPromising ? now + ASK_AFTER_MS : now;
        // Unless a connection came up meanwhile and "off" is due already.
        if (this._sendAt === Infinity) this._sendAt = now + Math.min(retryAfter * 2 ** this._tries, MAX_RETRY_MS);
        this._tries++;
    }

    _check() {
        const now = performance.now();
        if (now >= this._closedByDeviceAt) return this._checkClosedByDevice(now);

        const isReachable = this._isReachable();
        if (!isReachable) this._sendSoon(SETTLE_MS);

        if (this._isAccepted ? now >= this._sendAt : now - this._closingSince >= OVERDUE_MS) {
            this._show(true, true);
            if (this._isKnown || !isReachable) this._warn();
        }
        if (!isReachable) return;

        if (now >= this._askAt) {
            this._askAt = Infinity;
            this._device.refresh();
        }
        if (now >= this._sendAt) this._send();
    }

    // Keep asking until the device says whether the valve is closed.
    _checkClosedByDevice(now) {
        if (!this._isAssumedClosed) {
            this._isAssumedClosed = true;
            this._sendSoon();
            this._askAt = now;
            this._lastSend++;
            this._show(false, false);
        }
        if (this._isReachable() && (now >= this._askAt || this._askAt === Infinity)) {
            this._askAt = now + Math.min(UNCONFIRMED_RETRY_MS * 2 ** this._tries++, MAX_RETRY_MS);
            this._device.refresh();
        }
    }

    _warn() {
        if (this._isWarned || this._closedByDeviceAt - this._closingSince <= CLOSES_SOON_MS) return;
        this._isWarned = true;
        this._log.warn(`${this._device.context.name}: couldn't switch ${this._label} off, so the water may still be running. Trying again until it closes.`);
    }
}

module.exports = ValveRun;
