'use strict';

const IrLearn = require('../lib/IrLearn');
const IrCodeTable = require('../lib/IrCodeTable');

describe('IrLearn', () => {
    test('parses temperature lists and ranges', () => {
        expect(IrLearn.parseTemperatures('18-21, 24,30-29')).toEqual([18, 19, 20, 21, 24, 29, 30]);
        expect(() => IrLearn.parseTemperatures('18-x')).toThrow('"18-x" isn\'t a temperature');
    });

    test('plans off first, then each mode by fan speed and temperature', () => {
        const steps = IrLearn.learnPlan({modes: ['cool', 'fan', 'dry'], fans: ['low', 'high'], temperatures: [24, 25],
            modesWithoutTemperature: ['fan'], modesWithoutFan: ['dry']});
        expect(steps.map(step => step.path.join(' '))).toEqual([
            'off',
            'cool low 24', 'cool low 25', 'cool high 24', 'cool high 25',
            'fan low', 'fan high',
            'dry 24', 'dry 25'
        ]);
        expect(steps.filter(step => step.firstOfRun).map(step => step.path.join(' '))).toEqual(['cool low 24', 'cool high 24', 'dry 24']);
    });

    test('rejects unknown or missing modes', () => {
        expect(() => IrLearn.learnPlan({modes: ['turbo']})).toThrow('unknown mode turbo');
        expect(() => IrLearn.learnPlan({modes: []})).toThrow('at least one mode');
    });

    test('describes a step for the prompt', () => {
        expect(IrLearn.describeStep({path: ['cool', 'low', '24']})).toBe('cool, fan low, 24 °C');
        expect(IrLearn.describeStep({path: ['fan', 'high']})).toBe('fan only, fan high');
        expect(IrLearn.describeStep({path: ['off']})).toBe('off');
    });

    test('builds a table IrCodeTable reads, and knows what it already has', () => {
        const code = name => Buffer.from(name).toString('base64');
        const table = {};
        for (const step of IrLearn.learnPlan({modes: ['cool', 'fan'], fans: ['low', 'high'], temperatures: [24, 25], modesWithoutTemperature: ['fan']})) {
            IrLearn.setCode(table, step.path, code(step.path.join(' ')));
        }
        expect(IrLearn.hasCode(table, ['cool', 'high', '25'])).toBe(true);
        expect(IrLearn.hasCode(table, ['cool', 'high', '26'])).toBe(false);
        expect(IrLearn.hasCode(table, ['cool', 'high'])).toBe(false);
        const codes = new IrCodeTable(table);
        expect(codes.fanSpeeds).toEqual(['low', 'high']);
        expect(Buffer.from(codes.code({power: true, mode: 'fan', fan: 'high'}), 'base64').toString()).toBe('fan high');
    });

    test('reads the code the blaster reports while learning', () => {
        const raw = Buffer.from('a learned pulse train').toString('base64');
        expect(IrLearn.learnedCode(raw)).toBe(raw);
        expect(IrLearn.learnedCode('1' + raw)).toBe(raw);
        expect(IrLearn.learnedCode(JSON.stringify({key1: '1' + raw}))).toBe(raw);
        expect(IrLearn.learnedCode('study')).toBeNull();
        expect(IrLearn.learnedCode(undefined)).toBeNull();
        expect(IrLearn.learnedCode('{oops')).toBeNull();
    });
});
