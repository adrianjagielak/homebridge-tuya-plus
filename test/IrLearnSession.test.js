'use strict';

const EventEmitter = require('events');
const IrLearnSession = require('../lib/IrLearnSession');

const code = name => Buffer.from(`code for ${name}`).toString('base64');
const STEPS = [{path: ['off']}, {path: ['cool', '24']}, {path: ['cool', '25']}];

function start() {
    const device = Object.assign(new EventEmitter(), {connected: true, update: jest.fn(() => true)});
    const session = new IrLearnSession({device, steps: STEPS});
    const events = [];
    session.on('waiting', step => events.push(`waiting ${step.path.join(' ')}`));
    session.on('learned', (step, learned) => events.push(`${step.path.join(' ')} = ${Buffer.from(learned, 'base64')}`));
    session.on('done', () => events.push('done'));
    const report = dps => device.emit('change', dps);
    const connect = () => { device.connected = true; device.emit('connect'); };
    const commands = () => device.update.mock.calls.map(([dps]) => JSON.parse(dps['201']).control);
    return {device, session, events, report, connect, commands};
}

describe('IrLearnSession', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('learns one code per step, entering study mode again for each', () => {
        const {events, report, connect, commands} = start();
        connect();
        report({'101': 250});
        for (const name of ['a', 'b', 'c']) {
            jest.advanceTimersByTime(500);
            report({'202': code(name)});
        }
        expect(events).toEqual([
            'waiting off', 'off = code for a',
            'waiting cool 24', 'cool 24 = code for b',
            'waiting cool 25', 'cool 25 = code for c',
            'done'
        ]);
        expect(commands()).toEqual(['study_exit', 'study', 'study_exit', 'study', 'study_exit', 'study', 'study_exit']);
    });

    test('ignores the code learned last that a slow status report still carries', () => {
        const {events, report, connect} = start();
        connect();
        jest.advanceTimersByTime(2000);
        report({'101': 250, '202': code('an earlier session')});
        jest.advanceTimersByTime(500);
        report({'202': code('off')});
        expect(events).toEqual(['waiting off', 'off = code for off']);
    });

    test('starts without a status report after a while', () => {
        const {events, connect} = start();
        connect();
        jest.advanceTimersByTime(3500);
        expect(events).toEqual(['waiting off']);
    });

    test('goes on with the same step after a reconnect', () => {
        const {events, report, connect} = start();
        connect();
        report({'101': 250});
        jest.advanceTimersByTime(500);
        connect();
        report({'202': code('missed while disconnected')});
        jest.advanceTimersByTime(500);
        report({'202': code('off')});
        expect(events).toEqual(['waiting off', 'waiting off', 'off = code for off']);
    });

    test('skip and back move between steps, and wait for the connection', () => {
        const {device, session, events, report, connect, commands} = start();
        session.skip();
        expect(commands()).toEqual([]);
        connect();
        report({'101': 250});
        jest.advanceTimersByTime(500);
        session.back();
        session.back();
        jest.advanceTimersByTime(500);
        device.connected = false;
        session.skip();
        jest.advanceTimersByTime(5000);
        expect(events).toEqual(['waiting cool 24', 'waiting off']);
    });

    test('stop leaves study mode, once', () => {
        const {session, events, report, connect, commands} = start();
        connect();
        report({'101': 250});
        jest.advanceTimersByTime(500);
        session.stop();
        session.stop();
        report({'202': code('late')});
        jest.advanceTimersByTime(5000);
        expect(commands()).toEqual(['study_exit', 'study', 'study_exit']);
        expect(events).toEqual(['waiting off', 'done']);
    });
});
