const EventEmitter = require('events');
const TuyaIr = require('./TuyaIr');
const {learnedCode} = require('./IrLearn');

const REARM_DELAY_MS = 500;
const STATUS_TIMEOUT_MS = 3000;

/*
 * Learns one code for each of `steps` through a Tuya IR blaster. Emits:
 *
 *   'waiting' (step, index)  the remote can send this step's state now
 *   'learned' (step, code)
 *   'done'                   every step was learned or skipped, or stop() was called
 */
class IrLearnSession extends EventEmitter {
    constructor({device, steps, dpSend = '201', dpLearn = '202'}) {
        super();
        Object.assign(this, {device, steps, dpSend, dpLearn});
        this.index = 0;
        this._ready = false;
        this._studying = false;
        this._done = false;
        device.on('connect', () => this._onConnect());
        device.on('change', changes => this._onChange(changes));
    }

    // The blaster answers every new connection with a status report, which still
    // holds the last code it learned. Study mode has to wait for that report, or
    // the old code would be saved as the one asked for. The timeout is for a
    // report that never comes, or that has nothing new after a reconnect.
    _onConnect() {
        this._ready = false;
        this._studying = false;
        this._schedule(() => this._onReady(), STATUS_TIMEOUT_MS);
    }

    _onReady() {
        this._ready = true;
        this._study();
    }

    _onChange(changes) {
        if (this._done) return;
        if (!this._ready) return this._onReady();
        if (!this._studying) return;
        const code = learnedCode(changes[this.dpLearn]);
        if (!code) return;
        this.emit('learned', this.steps[this.index], code);
        this._goTo(this.index + 1);
    }

    // The blaster reports a single code each time it enters study mode.
    _study() {
        this._studying = false;
        this.device.update({[this.dpSend]: TuyaIr.STUDY_EXIT});
        this._schedule(() => {
            this.device.update({[this.dpSend]: TuyaIr.STUDY});
            this._studying = true;
            this.emit('waiting', this.steps[this.index], this.index);
        }, REARM_DELAY_MS);
    }

    _goTo(index) {
        if (this._done) return;
        if (index >= this.steps.length) return this.stop();
        this.index = index;
        // Without a connection, study mode starts once it's back.
        if (this._ready && this.device.connected) this._study();
    }

    _schedule(callback, delay) {
        clearTimeout(this._timer);
        if (!this._done) this._timer = setTimeout(callback, delay);
    }

    skip() {
        this._goTo(this.index + 1);
    }

    back() {
        if (this.index > 0) this._goTo(this.index - 1);
    }

    stop() {
        if (this._done) return;
        this._done = true;
        clearTimeout(this._timer);
        if (this.device.connected) this.device.update({[this.dpSend]: TuyaIr.STUDY_EXIT});
        this.emit('done');
    }
}

module.exports = IrLearnSession;
