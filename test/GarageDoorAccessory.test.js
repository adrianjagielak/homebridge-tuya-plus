'use strict';

const GarageDoorAccessory = require('../lib/GarageDoorAccessory');
const { HAP, makeInstance } = require('./support/mocks');

const { CurrentDoorState: CDS, TargetDoorState: TDS } = HAP.Characteristic;

// Helper: create an instance with manufacturer pre-configured and
// all the state fields that _registerCharacteristics would normally set.
function makeGarage(manufacturer = 'Generic', flipState = false) {
    const { instance, device } = makeInstance(GarageDoorAccessory, {}, { manufacturer });

    // Replicate what _registerCharacteristics sets
    instance.manufacturer = manufacturer.trim();
    instance.dpAction = manufacturer === 'Kogan' ? '101' : '1';
    instance.dpStatus = manufacturer === 'Kogan' ? '102' : '2';

    instance.currentOpen    = flipState ? CDS.CLOSED   : CDS.OPEN;
    instance.currentOpening = flipState ? CDS.CLOSING  : CDS.OPENING;
    instance.currentClosing = flipState ? CDS.OPENING  : CDS.CLOSING;
    instance.currentClosed  = flipState ? CDS.OPEN     : CDS.CLOSED;
    instance.currentStopped = CDS.STOPPED;
    instance.targetOpen     = flipState ? TDS.CLOSED   : TDS.OPEN;
    instance.targetClosed   = flipState ? TDS.OPEN     : TDS.CLOSED;
    instance.valOpen = true;
    instance.valClosed = false;
    instance.actionOpen = true;
    instance.actionClosed = false;

    return { instance, device };
}

// ---------------------------------------------------------------------------
// _getTargetDoorState
// ---------------------------------------------------------------------------
describe('GarageDoorAccessory._getTargetDoorState — generic (boolean)', () => {
    test('true → targetOpen', () => {
        const { instance } = makeGarage('Generic');
        expect(instance._getTargetDoorState(true)).toBe(TDS.OPEN);
    });

    test('false → targetClosed', () => {
        const { instance } = makeGarage('Generic');
        expect(instance._getTargetDoorState(false)).toBe(TDS.CLOSED);
    });
});

describe('GarageDoorAccessory._getTargetDoorState — Kogan (string)', () => {
    let instance;
    beforeEach(() => ({ instance } = makeGarage('Kogan')));

    test('"opened" → targetOpen', () => expect(instance._getTargetDoorState('opened')).toBe(TDS.OPEN));
    test('"openning" → targetOpen', () => expect(instance._getTargetDoorState('openning')).toBe(TDS.OPEN));
    test('"opening" → targetOpen', () => expect(instance._getTargetDoorState('opening')).toBe(TDS.OPEN));
    test('"closed" → targetClosed', () => expect(instance._getTargetDoorState('closed')).toBe(TDS.CLOSED));
    test('"closing" → targetClosed', () => expect(instance._getTargetDoorState('closing')).toBe(TDS.CLOSED));
});

describe('GarageDoorAccessory._getTargetDoorState — Daspi (string)', () => {
    let instance;
    beforeEach(() => ({ instance } = makeGarage('Daspi')));

    test('"open" → targetOpen', () => expect(instance._getTargetDoorState('open')).toBe(TDS.OPEN));
    test('"opening" → targetOpen', () => expect(instance._getTargetDoorState('opening')).toBe(TDS.OPEN));
    test('"open_softstop" → targetOpen', () => expect(instance._getTargetDoorState('open_softstop')).toBe(TDS.OPEN));
    test('"full_opened" → targetOpen', () => expect(instance._getTargetDoorState('full_opened')).toBe(TDS.OPEN));
    test('"close" → targetClosed', () => expect(instance._getTargetDoorState('close')).toBe(TDS.CLOSED));
    test('"closing" → targetClosed', () => expect(instance._getTargetDoorState('closing')).toBe(TDS.CLOSED));
    test('"close_softstop" → targetClosed', () => expect(instance._getTargetDoorState('close_softstop')).toBe(TDS.CLOSED));
    test('"full_closed" → targetClosed', () => expect(instance._getTargetDoorState('full_closed')).toBe(TDS.CLOSED));
    test('mixed case "FULL_OPENED" → targetOpen', () => expect(instance._getTargetDoorState('FULL_OPENED')).toBe(TDS.OPEN));
});

// ---------------------------------------------------------------------------
// _getCurrentDoorState
// ---------------------------------------------------------------------------
describe('GarageDoorAccessory._getCurrentDoorState — generic (boolean)', () => {
    test('true → currentOpen', () => {
        const { instance } = makeGarage('Generic');
        expect(instance._getCurrentDoorState(true)).toBe(CDS.OPEN);
    });

    test('false → currentClosed', () => {
        const { instance } = makeGarage('Generic');
        expect(instance._getCurrentDoorState(false)).toBe(CDS.CLOSED);
    });
});

describe('GarageDoorAccessory._getCurrentDoorState — Kogan (string)', () => {
    let instance;
    beforeEach(() => ({ instance } = makeGarage('Kogan')));

    test('"opened" → OPEN',    () => expect(instance._getCurrentDoorState('opened')).toBe(CDS.OPEN));
    test('"openning" → OPENING', () => expect(instance._getCurrentDoorState('openning')).toBe(CDS.OPENING));
    test('"opening" → OPENING',  () => expect(instance._getCurrentDoorState('opening')).toBe(CDS.OPENING));
    test('"closing" → CLOSING',  () => expect(instance._getCurrentDoorState('closing')).toBe(CDS.CLOSING));
    test('"closed" → CLOSED',    () => expect(instance._getCurrentDoorState('closed')).toBe(CDS.CLOSED));
});

describe('GarageDoorAccessory._getCurrentDoorState — Daspi (string)', () => {
    let instance;
    beforeEach(() => ({ instance } = makeGarage('Daspi')));

    test('"full_opened" → OPEN',         () => expect(instance._getCurrentDoorState('full_opened')).toBe(CDS.OPEN));
    test('"open_softstop" → OPENING',    () => expect(instance._getCurrentDoorState('open_softstop')).toBe(CDS.OPENING));
    test('"opening" → OPENING',          () => expect(instance._getCurrentDoorState('opening')).toBe(CDS.OPENING));
    test('"close_softstop" → CLOSING',   () => expect(instance._getCurrentDoorState('close_softstop')).toBe(CDS.CLOSING));
    test('"closing" → CLOSING',          () => expect(instance._getCurrentDoorState('closing')).toBe(CDS.CLOSING));
    test('"full_closed" → CLOSED',       () => expect(instance._getCurrentDoorState('full_closed')).toBe(CDS.CLOSED));
    test('mixed case "FULL_CLOSED" → CLOSED', () => expect(instance._getCurrentDoorState('FULL_CLOSED')).toBe(CDS.CLOSED));
});

// ---------------------------------------------------------------------------
// setTargetDoorState — device command
// ---------------------------------------------------------------------------
describe('GarageDoorAccessory.setTargetDoorState — generic', () => {
    test('OPEN sends true to dpAction', () => {
        const { instance, device } = makeGarage('Generic');
        device.state['1'] = false;
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('CLOSED sends false to dpAction', () => {
        const { instance, device } = makeGarage('Generic');
        device.state['1'] = true;
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenCalledWith({ '1': false });
    });
});

describe('GarageDoorAccessory.setTargetDoorState — Kogan', () => {
    test('OPEN sends "open" to dpAction (101)', () => {
        const { instance, device } = makeGarage('Kogan');
        device.state['101'] = 'closed';
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledWith({ '101': 'open' });
    });

    test('CLOSED sends "close" to dpAction (101)', () => {
        const { instance, device } = makeGarage('Kogan');
        device.state['101'] = 'opened';
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenCalledWith({ '101': 'close' });
    });
});

describe('GarageDoorAccessory.setTargetDoorState — Daspi', () => {
    // Daspi expects capitalized command strings, unlike Kogan's lowercase.
    test('OPEN sends "Open" to dpAction (1)', () => {
        const { instance, device } = makeGarage('Daspi');
        device.state['1'] = 'full_closed';
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledWith({ '1': 'Open' });
    });

    test('CLOSED sends "Close" to dpAction (1)', () => {
        const { instance, device } = makeGarage('Daspi');
        device.state['1'] = 'full_opened';
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenCalledWith({ '1': 'Close' });
    });
});

// ---------------------------------------------------------------------------
// flipState
// ---------------------------------------------------------------------------
describe('GarageDoorAccessory with flipState', () => {
    test('inverts currentOpen/currentClosed', () => {
        const { instance } = makeGarage('Generic', true);
        expect(instance.currentOpen).toBe(CDS.CLOSED);
        expect(instance.currentClosed).toBe(CDS.OPEN);
    });

    test('inverts targetOpen/targetClosed', () => {
        const { instance } = makeGarage('Generic', true);
        expect(instance.targetOpen).toBe(TDS.CLOSED);
        expect(instance.targetClosed).toBe(TDS.OPEN);
    });
});

// ---------------------------------------------------------------------------
// _registerCharacteristics — configuration
// ---------------------------------------------------------------------------
function registerGarage(state, context) {
    const result = makeInstance(GarageDoorAccessory, state, context);
    result.instance._registerCharacteristics(state);
    return result;
}

describe('GarageDoorAccessory configuration', () => {
    test('registers without a manufacturer instead of crashing', () => {
        const { instance } = makeInstance(GarageDoorAccessory, { '1': false, '2': false }, { manufacturer: undefined });
        expect(() => instance._registerCharacteristics({ '1': false, '2': false })).not.toThrow();
        expect(instance.manufacturer).toBe('');
    });

    test('accepts dpOpenClose as the status data point', () => {
        const { instance } = registerGarage({ '1': false, '3': false }, { dpOpenClose: 3 });
        expect(instance.dpStatus).toBe('3');
    });

    test('dpStatus wins over dpOpenClose', () => {
        const { instance } = registerGarage({ '1': false, '3': false }, { dpStatus: 4, dpOpenClose: 3 });
        expect(instance.dpStatus).toBe('4');
    });

    test('maps custom numeric status values', () => {
        const { instance } = registerGarage({ '1': 0, '3': 0 }, { dpStatus: 3, statusOpen: 1, statusClosed: 0 });
        expect(instance._getCurrentDoorState(1)).toBe(CDS.OPEN);
        expect(instance._getCurrentDoorState(0)).toBe(CDS.CLOSED);
        expect(instance._getTargetDoorState(1)).toBe(TDS.OPEN);
    });

    test('reads status and action values typed as strings in the Homebridge UI', () => {
        const { instance } = registerGarage({ '1': false, '2': 'off' }, { statusOpen: 'on', statusClosed: 'off', openActionValue: 'true', closedActionValue: '0' });
        expect(instance._getCurrentDoorState('on')).toBe(CDS.OPEN);
        expect(instance._getCurrentDoorState('off')).toBe(CDS.CLOSED);
        expect(instance.actionOpen).toBe(true);
        expect(instance.actionClosed).toBe(0);
    });

    test('keeps the true/false defaults when nothing is configured', () => {
        const { instance } = registerGarage({ '1': false, '2': false }, {});
        expect(instance._getCurrentDoorState(true)).toBe(CDS.OPEN);
        expect(instance._getCurrentDoorState(false)).toBe(CDS.CLOSED);
    });
});

// ---------------------------------------------------------------------------
// setTargetDoorState — custom action values and re-sending
// ---------------------------------------------------------------------------
describe('GarageDoorAccessory.setTargetDoorState — custom action values', () => {
    test('sends the configured numeric action value', () => {
        const { instance, device } = registerGarage({ '1': 0, '3': 0 }, { dpStatus: 3, statusOpen: 1, statusClosed: 0, openActionValue: 1, closedActionValue: 0 });
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledWith({ '1': 1 });
    });

    test('coerces a numeric action value when the action DP is a boolean', () => {
        const { instance, device } = registerGarage({ '1': false, '3': 0 }, { dpStatus: 3, statusOpen: 1, statusClosed: 0, openActionValue: 1, closedActionValue: 0 });
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });
});

describe('GarageDoorAccessory.setTargetDoorState — re-sending (upstream #452)', () => {
    test('sends open even when the action DP already holds the open value', () => {
        // Door closed by the remote; the relay DP still reads true from the last open.
        const { instance, device } = registerGarage({ '1': true, '3': false }, { dpStatus: 3 });
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('a pulse relay gets the same value for open and close', () => {
        const { instance, device } = registerGarage({ '1': true, '3': true }, { dpStatus: 3, openActionValue: true, closedActionValue: true });
        instance.setTargetDoorState(TDS.CLOSED);
        expect(device.update).toHaveBeenCalledWith({ '1': true });
    });

    test('does not re-send when the door is already in the requested state', () => {
        const { instance, device } = registerGarage({ '1': true, '3': true }, { dpStatus: 3, openActionValue: true, closedActionValue: true });
        instance.setTargetDoorState(TDS.OPEN);
        expect(device.update).not.toHaveBeenCalled();
    });

    test('rejects (No Response) when the device is not connected', async () => {
        const { instance, device } = registerGarage({ '1': true, '3': false }, { dpStatus: 3 });
        device.connected = false;
        await expect(instance.setTargetDoorState(TDS.OPEN)).rejects.toThrow();
        expect(device.update).not.toHaveBeenCalled();
    });
});
