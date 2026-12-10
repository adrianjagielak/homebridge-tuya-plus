'use strict';

const SimpleGarageDoorAccessory = require('../lib/SimpleGarageDoorAccessory');
const { HAP, makeInstance } = require('./support/mocks');

const { CurrentDoorState: CDS, TargetDoorState: TDS } = HAP.Characteristic;

// Raw status DP values reported by the controller (DP 105).
const STATE_STOPPED = 11;
const STATE_OPENING_OR_OPEN = 12;
const STATE_CLOSING_OR_CLOSED = 13;

// Give the device's `on`/`removeListener` mocks real subscription semantics
// so the accessory can wait for `change` events the way it does in production.
function installRealEvents(device) {
    const handlers = new Map();
    device.on = jest.fn((event, handler) => {
        if (!handlers.has(event)) handlers.set(event, []);
        handlers.get(event).push(handler);
    });
    device.removeListener = jest.fn((event, handler) => {
        const list = handlers.get(event);
        if (!list) return;
        const idx = list.indexOf(handler);
        if (idx >= 0) list.splice(idx, 1);
    });
    device.emit = (event, ...args) => {
        const list = handlers.get(event);
        if (list) list.slice().forEach(h => h(...args));
    };
    device.listenerCount = (event) => (handlers.get(event) || []).length;
}

function makeSimpleGarage(initialContext = {}) {
    const { instance, device, accessory, platform } = makeInstance(
        SimpleGarageDoorAccessory,
        {},
        { manufacturer: 'Generic', ...initialContext }
    );

    installRealEvents(device);

    // Mirror the state that _registerCharacteristics would set up. We can't
    // call it directly because the mock service shares a single mock
    // characteristic across calls — wiring each role manually keeps the
    // assertions untangled.
    instance.dpOpen = '101';
    instance.dpClose = '102';
    instance.dpStop = '103';
    instance.dpState = '105';
    instance.partialOpenMs = 0;
    instance.stopBeforeCloseMs = 1500;
    instance.partialStopTimer = null;
    instance.pendingCloseTimer = null;
    instance.partialPending = false;
    instance.partialGeneration = 0;
    instance.currentDoorState = CDS.CLOSED;
    instance.characteristicCurrentDoorState = {
        value: CDS.CLOSED,
        updateValue: jest.fn().mockImplementation(function(v) { this.value = v; return this; }),
    };
    instance.characteristicTargetDoorState = {
        value: TDS.CLOSED,
        updateValue: jest.fn().mockImplementation(function(v) { this.value = v; return this; }),
    };
    instance.characteristicPartialOpen = {
        value: false,
        updateValue: jest.fn().mockImplementation(function(v) { this.value = v; return this; }),
    };
    accessory.context.cachedTargetDoorState = TDS.CLOSED;
    instance._committedTarget = TDS.CLOSED;

    // Mirror the persistent change listener registered in production.
    device.on('change', changes => instance._onDeviceChange(changes));

    return { instance, device, accessory, platform };
}

// Simulate the controller reporting a new value on its status DP.
function emitState(device, value) {
    device.emit('change', { '105': value });
}

// ---------------------------------------------------------------------------
// State DP -> door state mapping
// ---------------------------------------------------------------------------
describe('SimpleGarageDoorAccessory._onDeviceChange', () => {
    test('State 12 (opening/open) drives Current and Target to OPEN', () => {
        const { instance, accessory } = makeSimpleGarage();
        instance.currentDoorState = CDS.CLOSED;
        instance.characteristicCurrentDoorState.value = CDS.CLOSED;
        accessory.context.cachedTargetDoorState = TDS.CLOSED;

        instance._onDeviceChange({ '105': STATE_OPENING_OR_OPEN });

        expect(instance.currentDoorState).toBe(CDS.OPEN);
        expect(instance.characteristicCurrentDoorState.value).toBe(CDS.OPEN);
        expect(instance.characteristicTargetDoorState.value).toBe(TDS.OPEN);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.OPEN);
    });

    test('State 11 (stopped) is treated as OPEN', () => {
        const { instance } = makeSimpleGarage();
        instance.currentDoorState = CDS.CLOSED;
        instance.characteristicCurrentDoorState.value = CDS.CLOSED;

        instance._onDeviceChange({ '105': STATE_STOPPED });

        expect(instance.currentDoorState).toBe(CDS.OPEN);
        expect(instance.characteristicCurrentDoorState.value).toBe(CDS.OPEN);
    });

    test('State 13 (closing/closed) drives Current and Target to CLOSED', () => {
        const { instance, accessory } = makeSimpleGarage();
        instance.currentDoorState = CDS.OPEN;
        instance.characteristicCurrentDoorState.value = CDS.OPEN;
        instance.characteristicTargetDoorState.value = TDS.OPEN;
        accessory.context.cachedTargetDoorState = TDS.OPEN;

        instance._onDeviceChange({ '105': STATE_CLOSING_OR_CLOSED });

        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(instance.characteristicCurrentDoorState.value).toBe(CDS.CLOSED);
        expect(instance.characteristicTargetDoorState.value).toBe(TDS.CLOSED);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);
    });

    test('String DP values are coerced', () => {
        const { instance } = makeSimpleGarage();
        instance.currentDoorState = CDS.CLOSED;

        instance._onDeviceChange({ '105': '12' });

        expect(instance.currentDoorState).toBe(CDS.OPEN);
    });

    test.each([
        ['open', CDS.OPEN],
        ['opening', CDS.OPEN],
        ['stopped', CDS.OPEN],
        ['closed', CDS.CLOSED],
        ['closing', CDS.CLOSED],
        ['Close', CDS.CLOSED],
    ])('Word status %p maps to door state %p (issue #107)', (word, expected) => {
        const { instance } = makeSimpleGarage();
        instance.currentDoorState = expected === CDS.OPEN ? CDS.CLOSED : CDS.OPEN;

        instance._onDeviceChange({ '105': word });

        expect(instance.currentDoorState).toBe(expected);
    });

    test('Unknown word status values are ignored', () => {
        const { instance } = makeSimpleGarage();
        instance.currentDoorState = CDS.CLOSED;

        instance._onDeviceChange({ '105': 'calibrating' });

        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(instance.characteristicCurrentDoorState.updateValue).not.toHaveBeenCalled();
    });

    test('A word "closed" report moves the committed target so a later open goes out', () => {
        const { instance, device } = makeSimpleGarage();
        instance._committedTarget = TDS.OPEN;

        instance._onDeviceChange({ '105': 'closed' });
        expect(instance._committedTarget).toBe(TDS.CLOSED);

        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledWith({ '101': true });
    });

    test('Unknown DP values are ignored', () => {
        const { instance } = makeSimpleGarage();
        instance.currentDoorState = CDS.CLOSED;

        instance._onDeviceChange({ '105': 99 });

        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(instance.characteristicCurrentDoorState.updateValue).not.toHaveBeenCalled();
    });

    test('Changes that do not include the state DP are ignored', () => {
        const { instance } = makeSimpleGarage();
        instance.currentDoorState = CDS.CLOSED;

        // The action DPs echoing back are irrelevant — only the state DP matters.
        instance._onDeviceChange({ '101': false });
        instance._onDeviceChange({ '103': true });

        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(instance.characteristicCurrentDoorState.updateValue).not.toHaveBeenCalled();
    });

    test('No characteristic write when the state already matches', () => {
        const { instance } = makeSimpleGarage();
        instance.currentDoorState = CDS.OPEN;
        instance.characteristicCurrentDoorState.value = CDS.OPEN;
        instance.accessory.context.cachedTargetDoorState = TDS.OPEN;

        instance._onDeviceChange({ '105': STATE_OPENING_OR_OPEN });

        expect(instance.characteristicCurrentDoorState.updateValue).not.toHaveBeenCalled();
        expect(instance.characteristicTargetDoorState.updateValue).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// Open — always fired directly, even mid-motion
// ---------------------------------------------------------------------------
describe('SimpleGarageDoorAccessory.setTargetDoorState — open', () => {
    test('OPEN fires the open action immediately, even while the gate is closing', () => {
        const { instance, device } = makeSimpleGarage();
        device.state['105'] = STATE_CLOSING_OR_CLOSED;

        instance.setTargetDoorState(TDS.OPEN);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '101': true });
    });

    test('OPEN never fires a stop first', () => {
        const { instance, device } = makeSimpleGarage();
        device.state['105'] = STATE_OPENING_OR_OPEN;

        instance.setTargetDoorState(TDS.OPEN);

        expect(device.update).not.toHaveBeenCalledWith({ '103': true });
        expect(device.update).toHaveBeenCalledWith({ '101': true });
    });

    test('Target + persistence update optimistically; Current waits for the DP', () => {
        const { instance, device, accessory } = makeSimpleGarage();
        instance.currentDoorState = CDS.CLOSED;
        instance.characteristicCurrentDoorState.value = CDS.CLOSED;

        instance.setTargetDoorState(TDS.OPEN);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.OPEN);
        expect(instance.characteristicTargetDoorState.value).toBe(TDS.OPEN);
        expect(instance.characteristicCurrentDoorState.updateValue).not.toHaveBeenCalled();
        expect(instance.currentDoorState).toBe(CDS.CLOSED);

        // ~1s later the controller reports it is opening.
        emitState(device, STATE_OPENING_OR_OPEN);
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        expect(instance.characteristicCurrentDoorState.value).toBe(CDS.OPEN);
    });

    test('Custom open DP is respected', () => {
        const { instance, device } = makeSimpleGarage();
        instance.dpOpen = '1';

        instance.setTargetDoorState(TDS.OPEN);

        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });
});

// ---------------------------------------------------------------------------
// Close — direct only when already stopped (state 11), otherwise stop-first
// ---------------------------------------------------------------------------
describe('SimpleGarageDoorAccessory.setTargetDoorState — close (stop-before-close)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    // A close is only ever issued from an open gate, so the committed target
    // (cachedTargetDoorState) starts OPEN — the state HomeKit shows before the
    // tap. Without it the very first close would match the helper's default
    // committed target and be (correctly) treated as a redundant repeat.
    function openGate(instance, device, state = STATE_OPENING_OR_OPEN) {
        if (state !== undefined) device.state['105'] = state;
        instance.accessory.context.cachedTargetDoorState = TDS.OPEN;
        instance._committedTarget = TDS.OPEN;
    }

    test('CLOSE fires immediately when a word status reads "stopped"', () => {
        const { instance, device } = makeSimpleGarage();
        openGate(instance, device, 'stopped');

        instance.setTargetDoorState(TDS.CLOSED);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '102': true });
    });

    test('CLOSE fires immediately when the gate is already stopped (state 11)', () => {
        const { instance, device, accessory } = makeSimpleGarage();
        openGate(instance, device, STATE_STOPPED);

        instance.setTargetDoorState(TDS.CLOSED);

        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenCalledWith({ '102': true });
        expect(instance.pendingCloseTimer).toBeNull();
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);
        expect(instance.characteristicTargetDoorState.value).toBe(TDS.CLOSED);
    });

    test('CLOSE while opening (state 12) fires stop, then close after stopBeforeCloseMs', () => {
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, STATE_OPENING_OR_OPEN);

        instance.setTargetDoorState(TDS.CLOSED);

        // Stop goes out immediately, close is deferred.
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenNthCalledWith(1, { '103': true });

        jest.advanceTimersByTime(1500 - 1);
        expect(device.update).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(1);
        expect(device.update).toHaveBeenCalledTimes(2);
        expect(device.update).toHaveBeenNthCalledWith(2, { '102': true });
        expect(instance.pendingCloseTimer).toBeNull();
    });

    test('CLOSE that reads state 13 still uses stop-before-close (13 is not "stopped")', () => {
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, STATE_CLOSING_OR_CLOSED);

        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenNthCalledWith(1, { '103': true });

        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenNthCalledWith(2, { '102': true });
    });

    test('CLOSE with no reported state yet uses stop-before-close', () => {
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, undefined); // device.state['105'] left undefined

        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenNthCalledWith(1, { '103': true });

        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenNthCalledWith(2, { '102': true });
    });

    test('A duplicate CLOSE during the wait does not restart or double-fire', () => {
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, STATE_OPENING_OR_OPEN);

        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenCalledTimes(1); // stop

        jest.advanceTimersByTime(1000);
        instance.setTargetDoorState(TDS.CLOSED); // retransmit / second tap
        expect(device.update).toHaveBeenCalledTimes(1); // no extra stop, timer not pushed out

        jest.advanceTimersByTime(500);
        expect(device.update).toHaveBeenCalledTimes(2);
        expect(device.update).toHaveBeenNthCalledWith(2, { '102': true });
    });

    test('A repeat close once committed is swallowed — no second stop-before-close into the moving gate', () => {
        // HomeKit re-sends the same target seconds after a tap (a second
        // controller echoing it, or its own retry). Acting on it fired another
        // stop-before-close that halted the closing gate and restarted it — the
        // reported stutter. Level-triggered dispatch makes the repeat a no-op.
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, STATE_OPENING_OR_OPEN);

        instance.setTargetDoorState(TDS.CLOSED);
        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenCalledTimes(2); // stop + close
        expect(device.update).toHaveBeenNthCalledWith(2, { '102': true });

        // The gate is now committed closed and still travelling (reports 13).
        emitState(device, STATE_CLOSING_OR_CLOSED);
        jest.advanceTimersByTime(3000);
        instance.setTargetDoorState(TDS.CLOSED); // HomeKit's repeat close
        expect(device.update).toHaveBeenCalledTimes(2); // swallowed — no second stop/close
    });

    test('A stopped (11) report after the close does not re-enable the repeat (LAN stutter)', () => {
        // Over the LAN the stop pulse makes the controller report 11 (=OPEN) just
        // after the close has gone out — outside the stop-before-close window. That
        // 11 must NOT move the committed target back to OPEN, or HomeKit's repeat
        // close would fire a second stop-before-close into the already-closing gate.
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, STATE_OPENING_OR_OPEN);

        instance.setTargetDoorState(TDS.CLOSED);
        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenCalledTimes(2); // stop + close

        emitState(device, STATE_STOPPED); // the stop's late 11 report
        expect(instance._committedTarget).toBe(TDS.CLOSED); // not bounced to OPEN
        instance.setTargetDoorState(TDS.CLOSED); // HomeKit's repeat
        expect(device.update).toHaveBeenCalledTimes(2); // swallowed
    });

    test('A close runs again once the gate is reported open (committed target tracks reports)', () => {
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, STATE_OPENING_OR_OPEN);

        instance.setTargetDoorState(TDS.CLOSED);
        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenCalledTimes(2); // stop + close
        emitState(device, STATE_CLOSING_OR_CLOSED); // committed = closed

        instance.setTargetDoorState(TDS.CLOSED); // repeat — swallowed
        expect(device.update).toHaveBeenCalledTimes(2);

        // The gate is opened again (here, externally) — a close is a real
        // transition once more and runs.
        emitState(device, STATE_OPENING_OR_OPEN); // committed = open
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenCalledTimes(3);
        expect(device.update).toHaveBeenNthCalledWith(3, { '103': true });
    });

    test('OPEN during the wait cancels the pending close and opens instead', () => {
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, STATE_OPENING_OR_OPEN);

        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenNthCalledWith(1, { '103': true }); // stop

        jest.advanceTimersByTime(500);
        instance.setTargetDoorState(TDS.OPEN);
        expect(instance.pendingCloseTimer).toBeNull();
        expect(device.update).toHaveBeenNthCalledWith(2, { '101': true }); // open

        // The trailing close must never fire.
        jest.advanceTimersByTime(5000);
        expect(device.update).toHaveBeenCalledTimes(2);
    });

    test('Status reports are ignored during the stop-before-close window', () => {
        const { instance, device, accessory } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 1500;
        openGate(instance, device, STATE_OPENING_OR_OPEN);
        instance.currentDoorState = CDS.OPEN;
        instance.characteristicCurrentDoorState.value = CDS.OPEN;

        instance.setTargetDoorState(TDS.CLOSED);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);

        // The stop makes the controller momentarily report 11 (=OPEN). That
        // must be ignored, or it would bounce Target back to OPEN mid-close.
        emitState(device, STATE_STOPPED);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);
        expect(instance.currentDoorState).toBe(CDS.OPEN);

        // Close fires, then the controller reports 13 and we resume mirroring.
        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenNthCalledWith(2, { '102': true });
        emitState(device, STATE_CLOSING_OR_CLOSED);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);
    });

    test('stopBeforeCloseMs is configurable', () => {
        const { instance, device } = makeSimpleGarage();
        instance.stopBeforeCloseMs = 300;
        openGate(instance, device, STATE_OPENING_OR_OPEN);

        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenNthCalledWith(1, { '103': true });

        jest.advanceTimersByTime(299);
        expect(device.update).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        expect(device.update).toHaveBeenNthCalledWith(2, { '102': true });
    });

    test('Custom stop/close DPs are respected in the stop-before-close path', () => {
        const { instance, device } = makeSimpleGarage();
        instance.dpClose = '2';
        instance.dpStop = '4';
        instance.stopBeforeCloseMs = 1000;
        openGate(instance, device, STATE_OPENING_OR_OPEN);

        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenNthCalledWith(1, { '4': true });

        jest.advanceTimersByTime(1000);
        expect(device.update).toHaveBeenNthCalledWith(2, { '2': true });
    });
});

// ---------------------------------------------------------------------------
// Disconnect handling
// ---------------------------------------------------------------------------
describe('SimpleGarageDoorAccessory — disconnected', () => {
    test('Surfaces a No Response error and writes nothing when disconnected', () => {
        const { instance, device } = makeSimpleGarage();
        device.connected = false;

        // A tap on an unreachable gate must fail in HomeKit instead of being
        // silently dropped while HomeKit believes the open/close succeeded.
        expect(() => instance.setTargetDoorState(TDS.OPEN)).toThrow(HAP.HapStatusError);

        expect(device.update).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------
describe('SimpleGarageDoorAccessory persistence', () => {
    test('Stores the latest target on the accessory context', () => {
        const { instance, device, accessory } = makeSimpleGarage();
        // Already stopped, so the close fires immediately (no dangling timer).
        device.state['105'] = STATE_STOPPED;

        instance.setTargetDoorState(TDS.OPEN);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.OPEN);

        instance.setTargetDoorState(TDS.CLOSED);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);
    });
});

// ---------------------------------------------------------------------------
// Partial open
// ---------------------------------------------------------------------------
describe('SimpleGarageDoorAccessory._handlePartialOpen', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('Stop is anchored to the gate reporting it is moving, not the button press', () => {
        const { instance, device } = makeSimpleGarage();
        instance.partialOpenMs = 2000;
        // Gate starts closed, so the open command needs time to reach it and
        // get the gate moving before a stop can do anything.
        device.state['105'] = STATE_CLOSING_OR_CLOSED;

        instance._handlePartialOpen();

        // Open goes out immediately, but the auto-stop is NOT armed yet.
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenNthCalledWith(1, { '101': true });
        expect(instance.characteristicTargetDoorState.value).toBe(TDS.OPEN);
        expect(instance.partialStopTimer).toBeNull();
        expect(instance.partialPending).toBe(true);

        // No amount of waiting fires a stop until the gate reports it's moving —
        // this is what stops a too-early stop from being a dropped no-op.
        jest.advanceTimersByTime(10_000);
        expect(device.update).toHaveBeenCalledTimes(1);

        // Controller reports it has started opening: now the countdown arms.
        emitState(device, STATE_OPENING_OR_OPEN);
        expect(instance.partialStopTimer).not.toBeNull();
        expect(instance.partialPending).toBe(false);

        jest.advanceTimersByTime(2000 - 1);
        expect(device.update).toHaveBeenCalledTimes(1);

        // The stop fires, and is re-sent a couple of times to survive a dropped
        // write (the controller occasionally drops a lone command).
        jest.advanceTimersByTime(1);
        expect(device.update).toHaveBeenCalledTimes(2);
        expect(device.update).toHaveBeenNthCalledWith(2, { '103': true });
        jest.advanceTimersByTime(300);
        expect(device.update).toHaveBeenNthCalledWith(3, { '103': true });
        jest.advanceTimersByTime(300);
        expect(device.update).toHaveBeenNthCalledWith(4, { '103': true });

        // And nothing more after the re-sends.
        jest.advanceTimersByTime(10_000);
        expect(device.update).toHaveBeenCalledTimes(4);
        expect(instance.partialStopTimer).toBeNull();
    });

    test('Arms straight away when the gate already reports open/opening', () => {
        const { instance, device } = makeSimpleGarage();
        instance.partialOpenMs = 2000;
        device.state['105'] = STATE_OPENING_OR_OPEN;

        instance._handlePartialOpen();

        // Open fired and the countdown armed without waiting for a fresh report.
        expect(device.update).toHaveBeenNthCalledWith(1, { '101': true });
        expect(instance.partialStopTimer).not.toBeNull();
        expect(instance.partialPending).toBe(false);

        jest.advanceTimersByTime(2000);
        expect(device.update).toHaveBeenNthCalledWith(2, { '103': true });
    });

    test('Re-entrant press while in progress is ignored (idempotent)', () => {
        const { instance, device } = makeSimpleGarage();
        instance.partialOpenMs = 2000;
        device.state['105'] = STATE_OPENING_OR_OPEN; // arms immediately

        instance._handlePartialOpen();
        expect(device.update).toHaveBeenCalledTimes(1);

        // A retransmit 1.5s in must not re-open or push the stop out.
        jest.advanceTimersByTime(1500);
        instance._handlePartialOpen();
        expect(device.update).toHaveBeenCalledTimes(1);

        // Original timer still fires at its original 2000ms deadline.
        jest.advanceTimersByTime(499);
        expect(device.update).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        expect(device.update).toHaveBeenNthCalledWith(2, { '103': true });
    });

    test('Re-entrant press while waiting for movement is ignored', () => {
        const { instance, device } = makeSimpleGarage();
        instance.partialOpenMs = 2000;
        device.state['105'] = STATE_CLOSING_OR_CLOSED;

        instance._handlePartialOpen();
        expect(device.update).toHaveBeenCalledTimes(1); // open
        expect(instance.partialPending).toBe(true);

        // A second press before the gate reports moving must not fire another open.
        instance._handlePartialOpen();
        expect(device.update).toHaveBeenCalledTimes(1);
    });

    test('A direct close cancels the partial auto-stop and runs stop-before-close', () => {
        const { instance, device } = makeSimpleGarage();
        instance.partialOpenMs = 2000;
        instance.stopBeforeCloseMs = 1500;
        device.state['105'] = STATE_OPENING_OR_OPEN; // gate is moving during the partial

        instance._handlePartialOpen();
        expect(instance.partialStopTimer).not.toBeNull();
        expect(device.update).toHaveBeenNthCalledWith(1, { '101': true }); // open

        // User closes before the partial auto-stop fires.
        jest.advanceTimersByTime(500);
        instance.setTargetDoorState(TDS.CLOSED);
        expect(instance.partialStopTimer).toBeNull(); // partial auto-stop cancelled
        expect(device.update).toHaveBeenNthCalledWith(2, { '103': true }); // stop-before-close stop

        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenNthCalledWith(3, { '102': true }); // close

        // The cancelled partial stop never fires a stray write.
        jest.advanceTimersByTime(5000);
        expect(device.update).toHaveBeenCalledTimes(3);
    });

    test('A repeat of the partial open\'s own OPEN target does not cancel the pending auto-stop', () => {
        // The partial open drives TargetDoorState to OPEN itself, then waits for
        // the gate to report it's moving before arming the auto-stop. HomeKit
        // re-sends that same OPEN in the meantime (a second controller echoing
        // it, or its own retry). That swallowed repeat must NOT tear down the
        // pending partial, or the gate runs all the way open instead of parking
        // part-way — the reported bug.
        const { instance, device } = makeSimpleGarage();
        instance.partialOpenMs = 2000;
        device.state['105'] = STATE_CLOSING_OR_CLOSED; // starts closed → stop waits for movement

        instance._handlePartialOpen();
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(device.update).toHaveBeenNthCalledWith(1, { '101': true }); // open
        expect(instance.partialPending).toBe(true);

        // HomeKit's repeat of the same OPEN lands before the gate reports moving.
        instance.setTargetDoorState(TDS.OPEN);
        expect(instance.partialPending).toBe(true); // still pending — not cancelled
        expect(device.update).toHaveBeenCalledTimes(1); // and no second open

        // The gate now reports it's moving: the countdown arms and the stop fires.
        emitState(device, STATE_OPENING_OR_OPEN);
        expect(instance.partialStopTimer).not.toBeNull();
        jest.advanceTimersByTime(2000);
        expect(device.update).toHaveBeenNthCalledWith(2, { '103': true }); // partial stop
    });

    test('A repeat of OPEN after the auto-stop is armed leaves the timer intact', () => {
        const { instance, device } = makeSimpleGarage();
        instance.partialOpenMs = 2000;
        device.state['105'] = STATE_OPENING_OR_OPEN; // arms immediately

        instance._handlePartialOpen();
        expect(instance.partialStopTimer).not.toBeNull();

        // A repeat OPEN partway through must not cancel or push out the timer.
        jest.advanceTimersByTime(500);
        instance.setTargetDoorState(TDS.OPEN);
        expect(instance.partialStopTimer).not.toBeNull();
        expect(device.update).toHaveBeenCalledTimes(1); // no second open

        // The original 2000ms deadline still fires the stop.
        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenNthCalledWith(2, { '103': true });
    });

    test('Does nothing when partialOpenMs is not configured', () => {
        const { instance, device } = makeSimpleGarage();
        instance.partialOpenMs = 0;

        instance._handlePartialOpen();
        jest.advanceTimersByTime(10_000);

        expect(device.update).not.toHaveBeenCalled();
        expect(instance.partialStopTimer).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// Partial-open switch is stateful: mirrors CurrentDoorState (ON when the gate
// is open) via the status DP.
// ---------------------------------------------------------------------------
describe('SimpleGarageDoorAccessory — partial-open switch state', () => {
    test('Reported OPEN/CLOSED is mirrored onto the switch', () => {
        const { instance } = makeSimpleGarage();
        instance.partialOpenMs = 2000;
        instance.characteristicPartialOpen.value = false;

        instance._onDeviceChange({ '105': STATE_OPENING_OR_OPEN });
        expect(instance.characteristicPartialOpen.value).toBe(true);

        instance._onDeviceChange({ '105': STATE_CLOSING_OR_CLOSED });
        expect(instance.characteristicPartialOpen.value).toBe(false);

        // A stop mid-travel (state 11) leaves the gate parked open.
        instance._onDeviceChange({ '105': STATE_STOPPED });
        expect(instance.characteristicPartialOpen.value).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Force open/close switches route through setTargetDoorState
// ---------------------------------------------------------------------------
describe('SimpleGarageDoorAccessory — force switches', () => {
    test('Force Open fires the open action', () => {
        const { instance, device, accessory } = makeSimpleGarage();

        instance.setTargetDoorState(TDS.OPEN);

        expect(device.update).toHaveBeenCalledWith({ '101': true });
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.OPEN);
    });

    test('Force Close fires the close action (immediately when already stopped)', () => {
        const { instance, device, accessory } = makeSimpleGarage();
        device.state['105'] = STATE_STOPPED;
        instance._committedTarget = TDS.OPEN; // gate open → close is a real transition

        instance.setTargetDoorState(TDS.CLOSED);

        expect(device.update).toHaveBeenCalledWith({ '102': true });
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);
    });
});

// ---------------------------------------------------------------------------
// Mapped model: distinct endpoints + one shared moving value (e.g. 3/4/5)
// ---------------------------------------------------------------------------

// Exercises the real _registerCharacteristics rather than hand-wiring state.
function makeMappedGarage(state = 5, context = {}, cachedTarget, persisted = {}) {
    const { makeMockCharacteristic, makeMockService } = require('./support/mocks');
    const initial = typeof state === 'object' && state !== null ? state : { '105': state };
    const result = makeInstance(SimpleGarageDoorAccessory, initial, {
        stateOpen: 3, stateMoving: 4, stateClosed: 5, partialOpenMs: 2000,
        forceSwitches: true, ...context,
    });
    const { instance, device, accessory } = result;
    installRealEvents(device);
    const chars = new Map();
    accessory._mockService.getCharacteristic.mockImplementation(type => {
        if (!chars.has(type)) chars.set(type, makeMockCharacteristic());
        return chars.get(type);
    });
    const switches = new Map(['partialOpen', 'forceOpen', 'forceClose'].map(id => [id, makeMockService()]));
    accessory.getServiceById.mockImplementation((type, id) => switches.get(id));
    accessory.context.cachedTargetDoorState = cachedTarget;
    Object.assign(accessory.context, persisted);
    instance._registerCharacteristics(device.state);
    // Mirrors TuyaAccessory: merge into device.state, then emit only the changes.
    result.reportDps = dps => {
        Object.assign(device.state, dps);
        device.emit('change', dps, device.state);
    };
    result.report = value => result.reportDps({ '105': value });
    result.switches = switches;
    return result;
}

async function flushPromises() {
    for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('SimpleGarageDoorAccessory — mapped state configuration', () => {
    test.each([
        [3, undefined, CDS.OPEN, TDS.OPEN],
        [5, TDS.OPEN, CDS.CLOSED, TDS.CLOSED],
        [4, TDS.OPEN, CDS.OPENING, TDS.OPEN],
        [4, TDS.CLOSED, CDS.CLOSING, TDS.CLOSED],
        [4, undefined, CDS.CLOSING, TDS.CLOSED],
        [99, TDS.OPEN, CDS.OPEN, TDS.OPEN],
        [undefined, undefined, CDS.CLOSED, TDS.CLOSED],
    ])('Registers raw %p with cached target %p', (raw, cached, current, target) => {
        const { instance, accessory } = makeMappedGarage(raw, {}, cached);
        expect(instance.currentDoorState).toBe(current);
        expect(instance.characteristicCurrentDoorState.value).toBe(current);
        expect(instance._committedTarget).toBe(target);
        expect(accessory.context.cachedTargetDoorState).toBe(target);
    });

    test('Accepts numeric strings and custom raw values', () => {
        const { instance, report } = makeMappedGarage('30', { stateOpen: '30', stateMoving: '40', stateClosed: '50' });
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        report('40');
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        report(' 50 ');
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(instance._committedTarget).toBe(TDS.CLOSED);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
    });

    test('Configuring one value opts in with defaults for omitted values', () => {
        const { instance } = makeMappedGarage(3, { stateOpen: undefined, stateClosed: '' });
        expect(instance.stateMapping).toEqual({ stateOpen: 3, stateMoving: 4, stateClosed: 5, stateOpening: null, stateClosing: null });
        expect(instance.currentDoorState).toBe(CDS.OPEN);
    });

    test.each([{ stateOpen: 'bad' }, { stateClosed: false }, { stateMoving: 4.5 }])(
        'An invalid value %j warns and falls back to its default', context => {
            const { instance, platform } = makeMappedGarage(5, context);
            expect(instance.stateMapping).toEqual({ stateOpen: 3, stateMoving: 4, stateClosed: 5, stateOpening: null, stateClosing: null });
            expect(platform.log.warn).toHaveBeenCalledTimes(1);
            expect(instance.currentDoorState).toBe(CDS.CLOSED);
        });

    test('Duplicate values warn and fall back to the 11/12/13 model', () => {
        const { instance, platform, report } = makeMappedGarage(13, { stateMoving: 3 });
        expect(instance.stateMapping).toBeNull();
        expect(platform.log.warn).toHaveBeenCalledTimes(1);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        report(12);
        expect(instance.currentDoorState).toBe(CDS.OPEN);
    });

    test('Leaving every mapping option unset keeps the 11/12/13 and word model', () => {
        const { instance, report } = makeMappedGarage(11, { stateOpen: undefined, stateMoving: undefined, stateClosed: undefined });
        expect(instance.stateMapping).toBeNull();
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        report('closing');
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
    });

    test('Unknown values are ignored without commands', () => {
        const { instance, device, report } = makeMappedGarage(3);
        report(7);
        report('opening');
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        expect(device.update).not.toHaveBeenCalled();
    });
});

describe('SimpleGarageDoorAccessory — mapped movement direction', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('HomeKit open and close show OPENING/CLOSING and ignore repeats', () => {
        const { instance, device, report, accessory } = makeMappedGarage();
        instance.setTargetDoorState(TDS.OPEN);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        expect(instance.characteristicPartialOpen.value).toBe(true);
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledTimes(1);
        report(3);
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenLastCalledWith({ '102': true });
        expect(instance.pendingCloseTimer).toBeNull();
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        expect(instance.characteristicPartialOpen.value).toBe(false);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenCalledTimes(2);
        report(5);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
    });

    test('A remote opening the gate from closed shows OPENING, not CLOSING', () => {
        const { instance, device, report, accessory } = makeMappedGarage(5);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        expect(instance.characteristicTargetDoorState.value).toBe(TDS.OPEN);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.OPEN);
        expect(instance._committedTarget).toBe(TDS.OPEN);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('A remote closing the gate from open shows CLOSING', () => {
        const { instance, device, report } = makeMappedGarage(3);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        expect(instance.characteristicTargetDoorState.value).toBe(TDS.CLOSED);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('After an external open, a HomeKit close is acted on and a HomeKit open is a repeat', () => {
        const { instance, device, report } = makeMappedGarage(5);
        report(4);
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).not.toHaveBeenCalled();
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenLastCalledWith({ '103': true });
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenLastCalledWith({ '102': true });
    });

    test('Duplicate moving reports keep the direction', () => {
        const { instance, report } = makeMappedGarage(3);
        report(4);
        report(4);
        report('4');
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
    });

    test('A HomeKit reversal mid-travel flips the direction and later reports keep it', () => {
        const { instance, device, report } = makeMappedGarage(3);
        report(4);
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenLastCalledWith({ '101': true });
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        report(3);
        expect(instance.currentDoorState).toBe(CDS.OPEN);
    });

    test('Endpoints clear a pending local direction, so the next external move is inferred afresh', () => {
        const { instance, report } = makeMappedGarage(5);
        instance.setTargetDoorState(TDS.OPEN);
        report(4);
        report(3);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        report(5);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
    });

    test('The last endpoint is persisted and used when starting up mid-travel', () => {
        const first = makeMappedGarage(5);
        expect(first.accessory.context.garageEndpoint).toBe(TDS.CLOSED);
        first.report(4);
        expect(first.accessory.context.garageEndpoint).toBeNull();

        const restarted = makeMappedGarage(4, {}, TDS.CLOSED, { garageEndpoint: TDS.CLOSED });
        expect(restarted.instance.currentDoorState).toBe(CDS.OPENING);
        expect(restarted.instance._committedTarget).toBe(TDS.OPEN);
    });

    test('Starting up mid-travel without a known endpoint uses the saved target', () => {
        const { instance } = makeMappedGarage(4, {}, TDS.OPEN, { garageEndpoint: null });
        expect(instance.currentDoorState).toBe(CDS.OPENING);
    });

    test('Starting up after a part-way stop shows STOPPED until an endpoint arrives', () => {
        const { instance, report, accessory } = makeMappedGarage(4, {}, TDS.OPEN, { garageStoppedPartWay: true });
        expect(instance.currentDoorState).toBe(CDS.STOPPED);
        expect(instance.characteristicPartialOpen.value).toBe(true);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.STOPPED);
        report(5);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(accessory.context.garageStoppedPartWay).toBe(false);
    });

    test('A persisted part-way stop is dropped when the gate starts up at an endpoint', () => {
        const { instance, accessory } = makeMappedGarage(3, {}, TDS.OPEN, { garageStoppedPartWay: true });
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        expect(accessory.context.garageStoppedPartWay).toBe(false);
    });
});

describe('SimpleGarageDoorAccessory — mapped commands and races', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('Moving uses stop, configured wait, close; repeats do not restart it', () => {
        const { instance, device, report } = makeMappedGarage(4, { stopBeforeCloseMs: 300 }, TDS.OPEN);
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenLastCalledWith({ '103': true });
        instance.setTargetDoorState(TDS.CLOSED);
        instance._sendClose();
        report(4);
        expect(instance._committedTarget).toBe(TDS.CLOSED);
        jest.advanceTimersByTime(299);
        expect(device.update).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        expect(device.update).toHaveBeenLastCalledWith({ '102': true });
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenCalledTimes(2);
    });

    test('A closed endpoint during the wait cancels the trailing close', () => {
        const { instance, device, report } = makeMappedGarage(4, {}, TDS.OPEN);
        instance.setTargetDoorState(TDS.CLOSED);
        report(5);
        jest.advanceTimersByTime(1500);
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
    });

    test('Other reports during the wait are ignored and the close still goes out', () => {
        const { instance, device, report } = makeMappedGarage(4, {}, TDS.OPEN);
        instance.setTargetDoorState(TDS.CLOSED);
        report(3);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        jest.advanceTimersByTime(1500);
        expect(device.update.mock.calls).toEqual([[{ '103': true }], [{ '102': true }]]);
    });

    test('Already closed needs no close command even with a stale target', () => {
        const { instance, device } = makeMappedGarage();
        instance._committedTarget = TDS.OPEN;
        instance.setTargetDoorState(TDS.CLOSED);
        jest.advanceTimersByTime(5000);
        expect(device.update).not.toHaveBeenCalled();
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
    });

    test('Reopening during stop-before-close cancels the close and changes direction', () => {
        const { instance, device, report } = makeMappedGarage(4, {}, TDS.OPEN);
        instance.setTargetDoorState(TDS.CLOSED);
        instance.setTargetDoorState(TDS.OPEN);
        report(4);
        jest.advanceTimersByTime(5000);
        expect(device.update.mock.calls).toEqual([[{ '103': true }], [{ '101': true }]]);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
    });

    test('External endpoint reports synchronize both targets without sending commands', () => {
        const { instance, device, report, accessory } = makeMappedGarage();
        for (const [raw, target] of [[3, TDS.OPEN], [5, TDS.CLOSED]]) {
            report(raw);
            expect(instance._committedTarget).toBe(target);
            expect(accessory.context.cachedTargetDoorState).toBe(target);
            expect(instance.characteristicTargetDoorState.value).toBe(target);
        }
        expect(device.update).not.toHaveBeenCalled();
    });

    test('Partial stop survives repeated MOVING reports and the switch can close it', async () => {
        const { instance, device, report, accessory } = makeMappedGarage();
        instance._handlePartialOpen();
        jest.advanceTimersByTime(10000);
        expect(device.update).toHaveBeenCalledTimes(1);
        instance.setTargetDoorState(TDS.OPEN);
        report(4);
        jest.advanceTimersByTime(2000);
        await flushPromises();
        report(4);
        expect(instance.currentDoorState).toBe(CDS.STOPPED);
        expect(accessory.context.garageStoppedPartWay).toBe(true);
        expect(instance._committedTarget).toBe(TDS.OPEN);
        expect(instance.characteristicPartialOpen.value).toBe(true);
        const getSwitch = instance.characteristicPartialOpen.onGet.mock.calls[0][0];
        expect(getSwitch()).toBe(true);
        instance.characteristicPartialOpen.onSet.mock.calls[0][0](false);
        expect(instance._stoppedPartWay).toBe(false);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        jest.advanceTimersByTime(1500);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        expect(device.update.mock.calls).toEqual([[{ '101': true }], [{ '103': true }], [{ '103': true }], [{ '102': true }]]);
    });

    test('Force Open resumes a partial stop, while duplicate door requests remain ignored', async () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        jest.advanceTimersByTime(2000);
        await flushPromises();
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledTimes(2);
        instance.characteristicForceOpen.onSet.mock.calls[0][0](true);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        expect(device.update).toHaveBeenLastCalledWith({ '101': true });
        jest.advanceTimersByTime(1000);
        expect(device.update).toHaveBeenCalledTimes(3);
    });

    test('Force Close after a partial stop uses stop-before-close', async () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        jest.advanceTimersByTime(2000);
        await flushPromises();
        instance.characteristicForceClose.onSet.mock.calls[0][0](true);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        jest.advanceTimersByTime(1500);
        expect(device.update.mock.calls).toEqual([[{ '101': true }], [{ '103': true }], [{ '103': true }], [{ '102': true }]]);
    });

    test('Partial open from a part-way stop arms the stop immediately', async () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        jest.advanceTimersByTime(2600);
        await flushPromises();
        expect(instance.currentDoorState).toBe(CDS.STOPPED);
        device.update.mockClear();
        instance._handlePartialOpen();
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        jest.advanceTimersByTime(2000);
        await flushPromises();
        expect(device.update.mock.calls).toEqual([[{ '101': true }], [{ '103': true }]]);
        expect(instance.currentDoorState).toBe(CDS.STOPPED);
    });

    test('Reaching fully open cancels a partial timer and needs no further partial stop', () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        report(3);
        jest.advanceTimersByTime(5000);
        expect(device.update).toHaveBeenCalledTimes(1);
        instance._handlePartialOpen();
        expect(instance.partialPending).toBe(false);
        jest.advanceTimersByTime(5000);
        // Only the (harmless) open goes out; no stop for an already-open gate.
        expect(device.update.mock.calls).toEqual([[{ '101': true }], [{ '101': true }]]);
    });

    test('Partial stop retries preserve STOPPED until a definitive endpoint clears it', async () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        jest.advanceTimersByTime(2600);
        await flushPromises();
        expect(device.update.mock.calls).toEqual([[{ '101': true }], [{ '103': true }], [{ '103': true }], [{ '103': true }]]);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.STOPPED);
        report(5);
        expect(instance._stoppedPartWay).toBe(false);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(instance._committedTarget).toBe(TDS.CLOSED);
    });

    test('An endpoint after a partial stop cancels remaining stop retries', async () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        jest.advanceTimersByTime(2000);
        report(3);
        await flushPromises();
        jest.advanceTimersByTime(1000);
        expect(device.update).toHaveBeenCalledTimes(2);
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        expect(instance._stoppedPartWay).toBe(false);
    });

    test('Failed stop writes never claim the gate is stopped', async () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        device.update.mockReturnValue(false);
        jest.advanceTimersByTime(2600);
        await flushPromises();
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        expect(instance._stoppedPartWay).toBe(false);
    });

    test('A superseded asynchronous stop cannot overwrite a newer movement', async () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        let finish;
        device.update.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
        jest.advanceTimersByTime(2000);
        instance.setTargetDoorState(TDS.CLOSED);
        finish(true);
        await flushPromises();
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        expect(instance._stoppedPartWay).toBe(false);
    });

    test('Offline reads and writes report No Response and do not mark a partial stop successful', async () => {
        const { instance, device, report } = makeMappedGarage();
        instance._handlePartialOpen();
        report(4);
        device.connected = false;
        expect(() => instance.setTargetDoorState(TDS.CLOSED)).toThrow(HAP.HapStatusError);
        expect(() => instance._handlePartialOpen()).toThrow(HAP.HapStatusError);
        expect(() => instance.characteristicCurrentDoorState.onGet.mock.calls[0][0]()).toThrow(HAP.HapStatusError);
        jest.advanceTimersByTime(5000);
        await flushPromises();
        expect(device.update).toHaveBeenCalledTimes(1);
        expect(instance._stoppedPartWay).toBe(false);
    });

    test('A close lost to a disconnect is sent again after reconnecting', async () => {
        const { instance, device, report } = makeMappedGarage(3);
        report(4);
        instance.setTargetDoorState(TDS.OPEN);
        instance.setTargetDoorState(TDS.CLOSED);
        device.connected = false;
        jest.advanceTimersByTime(1500);
        await flushPromises();
        expect(device.update.mock.calls).toEqual([[{ '101': true }], [{ '103': true }]]);

        device.connected = true;
        report(3);
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenLastCalledWith({ '102': true });
    });

    test('A refused open write lets HomeKit retry the same target', async () => {
        const { instance, device } = makeMappedGarage(5);
        device.update.mockReturnValueOnce(false);
        instance.setTargetDoorState(TDS.OPEN);
        await flushPromises();
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledTimes(2);
    });
});

describe('SimpleGarageDoorAccessory — optional limit switches', () => {
    const limits = { dpLimitClosed: 106, dpLimitOpen: 107 };

    test('Are ignored unless configured', () => {
        const { instance, reportDps } = makeMappedGarage({ '105': 4, '106': false, '107': true }, {}, TDS.OPEN);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        reportDps({ '107': false });
        reportDps({ '106': true });
        expect(instance.currentDoorState).toBe(CDS.OPENING);
    });

    test('Open limit active while the status still reads moving means fully open', () => {
        const { instance, reportDps } = makeMappedGarage({ '105': 4, '106': false, '107': false }, limits, TDS.OPEN);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        reportDps({ '107': true });
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        expect(instance._committedTarget).toBe(TDS.OPEN);
    });

    test('Closed limit active means fully closed and accepts string values', () => {
        const { instance, reportDps } = makeMappedGarage({ '105': 4, '106': 'false', '107': 'false' }, limits, TDS.CLOSED);
        reportDps({ '106': 'true' });
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
    });

    test('Leaving a limit switch infers the direction away from it', () => {
        const { instance, reportDps } = makeMappedGarage({ '105': 4, '106': true, '107': false }, limits);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        reportDps({ '106': false });
        expect(instance.currentDoorState).toBe(CDS.OPENING);
    });

    test('Neither limit active leaves the status DP in charge', () => {
        const { instance, reportDps } = makeMappedGarage({ '105': 3, '106': false, '107': true }, limits);
        reportDps({ '107': false });
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        reportDps({ '105': 4 });
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
    });

    test('Both limits active is contradictory and ignored', () => {
        const { instance, reportDps } = makeMappedGarage({ '105': 4, '106': false, '107': false }, limits, TDS.OPEN);
        reportDps({ '106': true, '107': true });
        expect(instance.currentDoorState).toBe(CDS.OPENING);
    });

    test('Missing limit values fall back to the status DP', () => {
        const { instance, report } = makeMappedGarage(5, limits);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        report(3);
        expect(instance.currentDoorState).toBe(CDS.OPEN);
    });

    test('A definite status wins over a contradicting limit switch', () => {
        const { instance } = makeMappedGarage({ '105': 5, '106': false, '107': true }, limits);
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
    });

    test('A closed limit during stop-before-close cancels the trailing close', () => {
        jest.useFakeTimers();
        try {
            const { instance, device, reportDps } = makeMappedGarage({ '105': 4, '106': false, '107': false }, limits, TDS.OPEN);
            instance.setTargetDoorState(TDS.CLOSED);
            reportDps({ '106': true });
            jest.advanceTimersByTime(1500);
            expect(device.update.mock.calls).toEqual([[{ '103': true }]]);
            expect(instance.currentDoorState).toBe(CDS.CLOSED);
        } finally {
            jest.useRealTimers();
        }
    });

    test('Without a state mapping they warn and are ignored', () => {
        const { instance, platform, reportDps } = makeMappedGarage(
            { '105': 12, '106': true, '107': false },
            { ...limits, stateOpen: undefined, stateMoving: undefined, stateClosed: undefined });
        expect(platform.log.warn).toHaveBeenCalledTimes(1);
        expect(instance.dpLimitOpen).toBeNull();
        expect(instance.currentDoorState).toBe(CDS.OPEN);
        reportDps({ '106': false, '107': true });
        expect(instance.currentDoorState).toBe(CDS.OPEN);
    });
});

describe('SimpleGarageDoorAccessory — per-direction travel values', () => {
    // As captured from a real controller: 2 opening, 3 open, 4 closing, 5 closed.
    const directional = { stateOpen: 3, stateOpening: 2, stateClosing: 4, stateClosed: 5, stateMoving: undefined };
    const closedState = { '105': 5, '106': true, '107': false, '109': false, '110': false, '111': true, '112': -58 };

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('A per-direction value turns off the default shared moving value', () => {
        const { instance, platform } = makeMappedGarage(5, directional);
        expect(instance.stateMapping).toEqual({ stateOpen: 3, stateMoving: null, stateClosed: 5, stateOpening: 2, stateClosing: 4 });
        expect(platform.log.warn).not.toHaveBeenCalled();
    });

    test('Clashing with an explicit shared moving value falls back to 11/12/13', () => {
        const { instance, platform } = makeMappedGarage(5, { ...directional, stateMoving: 4 });
        expect(instance.stateMapping).toBeNull();
        expect(platform.log.warn).toHaveBeenCalledTimes(1);
    });

    test.each([[undefined], [{}]])('Replays a captured open/close cycle (limit switches %p)', extra => {
        const limits = extra ? { dpLimitClosed: 106, dpLimitOpen: 107 } : {};
        const { instance, device, reportDps, accessory } = makeMappedGarage({ ...closedState }, { ...directional, ...limits });
        expect(instance.currentDoorState).toBe(CDS.CLOSED);

        reportDps({ '105': 2, '106': false, '110': true, '112': -59, return_state: 2, l_close: false, fast_op: true });
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.OPEN);

        reportDps({ '105': 3, '107': true, '110': false, return_state: 3, l_open: true, fast_op: false });
        expect(instance.currentDoorState).toBe(CDS.OPEN);

        // A one-second 11 precedes closing; it isn't a known value and is ignored.
        reportDps({ '105': 11, return_state: 11 });
        expect(instance.currentDoorState).toBe(CDS.OPEN);

        reportDps({ '105': 4, '107': false, return_state: 4, l_open: false });
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        expect(accessory.context.cachedTargetDoorState).toBe(TDS.CLOSED);

        reportDps({ '105': 5, '106': true, return_state: 5, l_close: true });
        expect(instance.currentDoorState).toBe(CDS.CLOSED);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('The reported direction wins over the endpoint left and the last command', () => {
        const { instance, report } = makeMappedGarage(3, directional);
        instance.setTargetDoorState(TDS.CLOSED);
        report(2);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        expect(instance._committedTarget).toBe(TDS.OPEN);
    });

    test('HomeKit open from closed shows OPENING once the controller reports it', () => {
        const { instance, device, report } = makeMappedGarage(5, directional);
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledWith({ '101': true });
        report(2);
        expect(instance.currentDoorState).toBe(CDS.OPENING);
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledTimes(1);
    });

    test('Closing while opening uses stop-before-close and shows CLOSING', () => {
        const { instance, device, report } = makeMappedGarage(5, directional);
        report(2);
        instance.setTargetDoorState(TDS.CLOSED);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        jest.advanceTimersByTime(1500);
        expect(device.update.mock.calls).toEqual([[{ '103': true }], [{ '102': true }]]);
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
    });

    test('Partial open arms on the opening value and a fresh travel value ends the part-way stop', async () => {
        const { instance, device, report, accessory } = makeMappedGarage(5, directional);
        instance._handlePartialOpen();
        report(2);
        jest.advanceTimersByTime(2000);
        await flushPromises();
        expect(device.update.mock.calls).toEqual([[{ '101': true }], [{ '103': true }]]);
        expect(instance.currentDoorState).toBe(CDS.STOPPED);
        jest.advanceTimersByTime(600);
        await flushPromises();
        // A remote then closes it from part-way.
        report(4);
        expect(instance.currentDoorState).toBe(CDS.CLOSING);
        expect(accessory.context.garageStoppedPartWay).toBe(false);
    });

    test('A part-way stop survives a restart while the last travel value is still reported', () => {
        const { instance } = makeMappedGarage(2, directional, TDS.OPEN, { garageStoppedPartWay: true });
        expect(instance.currentDoorState).toBe(CDS.STOPPED);
    });
});
