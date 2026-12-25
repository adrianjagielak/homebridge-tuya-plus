#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const program = require('commander');
const TuyaAccessory = require('../lib/TuyaAccessory');
const TuyaDiscovery = require('../lib/TuyaDiscovery');
const TuyaIr = require('../lib/TuyaIr');
const IrCodeTable = require('../lib/IrCodeTable');
const {findConfigPath, selectDevice} = require('../lib/LanGroupDiscovery');
const {parseList, parseTemperatures, learnPlan, describeStep, hasCode, setCode, learnedCode} = require('../lib/IrLearn');

const DISCOVERY_TIMEOUT = 20000;
const REARM_DELAY = 500;

program
    .name('tuya-lan-ir-learn')
    .description('Learn an air conditioner\'s remote through a Tuya IR blaster, into a code file for the IRAirConditioner type.')
    .usage('--device <id or name> --out <codes.json> [options]')
    .option('--device <id or name>', 'the IR blaster, as saved in the Homebridge config')
    .option('--config <path>', 'Homebridge config.json to read the blaster from (default: the usual Homebridge locations)')
    .option('--id <id>', 'device id of the blaster, instead of reading it from the config')
    .option('--key <key>', 'local key of the blaster, instead of reading it from the config')
    .option('--ip <address>', 'IPv4 address of the blaster (default: found on the LAN)')
    .option('--protocol <version>', 'Tuya protocol version of the blaster, such as 3.3 (default: found on the LAN)')
    .option('--out <path>', 'code file to write; an existing one is resumed, skipping codes it already has')
    .option('--modes <list>', 'modes to learn: any of auto, cool, heat, dry, fan', 'cool')
    .option('--fans <list>', 'fan speeds to learn, slowest first, as the remote names them (e.g. low,mid,high,auto)', '')
    .option('--temps <list>', 'temperatures to learn, such as 18-30 or 20,22,24', '18-30')
    .option('--modes-without-temp <list>', 'modes the remote sends without a temperature', 'fan')
    .option('--modes-without-fan <list>', 'modes the remote sends without a fan speed', '')
    .option('--dp-send <dp>', 'the blaster\'s ir_send data point', '201')
    .option('--dp-learn <dp>', 'the blaster\'s ir_study_code data point', '202')
    .parse(process.argv);

const fail = message => {
    console.error(`Error: ${message}`);
    process.exit(1);
};

function resolveBlaster() {
    if (program.key) {
        if (!program.id) fail('Pass the blaster\'s --id with --key.');
        return {id: program.id, key: program.key, name: program.id, ip: program.ip, version: program.protocol};
    }
    if (!program.device) fail('Name the IR blaster with --device <id or name> (or pass --id and --key).');
    const configPath = program.config ? path.resolve(program.config) : findConfigPath();
    if (!configPath) fail('Could not find the Homebridge config.json. Pass it with --config <path>, or pass --id and --key.');
    let config;
    try {
        config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (error) {
        fail(`Unable to read ${configPath}: ${error.code === 'EACCES' ? 'permission denied (try running with sudo)' : error.message}`);
    }
    try {
        const device = selectDevice(config, program.device);
        if (!device.key) fail(`${device.name || device.id} has no local key in ${configPath}.`);
        return {
            id: device.id,
            key: device.key,
            name: device.name || device.id,
            ip: program.ip || device.ip,
            version: program.protocol || device.version || device.forceVersion
        };
    } catch (error) {
        return fail(error.message);
    }
}

const quietLog = Object.assign(() => {}, {debug() {}, info() {}, warn() {}, error() {}});

function discover(blaster) {
    if (blaster.ip && blaster.version) return Promise.resolve(blaster);
    console.log(`Looking for ${blaster.name} on the LAN...`);
    return new Promise(resolve => {
        const timer = setTimeout(() => {
            TuyaDiscovery.stop();
            fail(`${blaster.name} didn't announce itself within ${DISCOVERY_TIMEOUT / 1000} s. Pass --ip and --protocol, and stop anything else that listens on UDP 6666/6667 (such as Homebridge) on this computer.`);
        }, DISCOVERY_TIMEOUT);
        TuyaDiscovery.start({ids: [blaster.id], log: quietLog}).on('discover', found => {
            if (!found || found.id !== blaster.id) return;
            clearTimeout(timer);
            TuyaDiscovery.stop();
            resolve({...blaster, ip: blaster.ip || found.ip, version: blaster.version || found.version});
        });
    });
}

function readTable(file) {
    if (!fs.existsSync(file)) return {};
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        return fail(`${file} isn't a code file: ${error.message}`);
    }
}

function writeTable(file, table) {
    const ordered = {off: table.off};
    for (const mode of IrCodeTable.MODES) if (table[mode]) ordered[mode] = table[mode];
    fs.writeFileSync(file, JSON.stringify(ordered, null, 2) + '\n');
}

async function main() {
    if (!program.out) fail('Name the code file to write with --out <codes.json>.');
    const out = path.resolve(program.out);

    let steps;
    try {
        steps = learnPlan({
            modes: parseList(program.modes),
            fans: parseList(program.fans),
            temperatures: parseTemperatures(program.temps),
            modesWithoutTemperature: parseList(program.modesWithoutTemp),
            modesWithoutFan: parseList(program.modesWithoutFan)
        });
    } catch (error) {
        fail(error.message);
    }

    const table = readTable(out);
    const todo = steps.filter(step => !hasCode(table, step.path));
    if (!todo.length) {
        console.log(`${out} already has all ${steps.length} codes.`);
        return;
    }

    const blaster = await discover(resolveBlaster());
    const dpSend = String(program.dpSend);
    const dpLearn = String(program.dpLearn);

    console.log(`
Learning ${todo.length} of ${steps.length} codes into ${out}.

Stop Homebridge's connection to ${blaster.name} first: a blaster takes one LAN
connection at a time.

For each state below, make the remote send exactly that state to the blaster.
An AC remote sends its whole state with every press, and the blaster keeps the
first code it sees, so:
  - set the remote up with it pointed away from the blaster (or with the
    blaster covered), then aim at the blaster for the final press;
  - for a run of temperatures, start one degree below the first one and press
    temperature up once per step.

Each code is saved as soon as it arrives. Type s and Enter to skip a state,
r to learn the previous one again, q to stop. Run the same command again to
resume where you stopped.
`);

    const device = new TuyaAccessory({
        id: blaster.id, key: blaster.key, ip: blaster.ip, version: blaster.version,
        name: blaster.name, log: quietLog, connect: false
    });

    let index = 0;
    let armed = false;
    let finished = false;

    const arm = () => {
        armed = false;
        device.update({[dpSend]: TuyaIr.STUDY_EXIT});
        setTimeout(() => {
            if (finished) return;
            device.update({[dpSend]: TuyaIr.STUDY});
            armed = true;
            console.log(`[${index + 1}/${todo.length}] ${describeStep(todo[index])}`);
        }, REARM_DELAY);
    };

    const finish = () => {
        if (finished) return;
        finished = true;
        if (device.connected) device.update({[dpSend]: TuyaIr.STUDY_EXIT});
        const learned = steps.filter(step => hasCode(table, step.path)).length;
        console.log(`\n${learned} of ${steps.length} codes are in ${out}.`);
        if (hasCode(table, ['off'])) {
            console.log(`\nCopy the file next to Homebridge's config.json and add this to the air conditioner's entry:\n\n  "irCodesFile": "${path.basename(out)}"\n`);
        }
        setTimeout(() => process.exit(0), REARM_DELAY);
    };

    const next = () => {
        index++;
        if (index >= todo.length) return finish();
        arm();
    };

    device.on('change', changes => {
        if (!armed || !Object.prototype.hasOwnProperty.call(changes, dpLearn)) return;
        const code = learnedCode(changes[dpLearn]);
        if (!code) return;
        setCode(table, todo[index].path, code);
        writeTable(out, table);
        console.log('    learned');
        next();
    });

    let connectedOnce = false;
    device.on('connect', () => {
        if (connectedOnce) {
            if (!finished) arm();
            return;
        }
        connectedOnce = true;
        console.log(`Connected to ${blaster.name} (${blaster.ip}, ${blaster.version}).\n`);
        arm();
    });

    const input = readline.createInterface({input: process.stdin});
    input.on('line', line => {
        const command = line.trim().toLowerCase();
        if (command === 'q') return finish();
        if (command === 's') {
            console.log('    skipped');
            return next();
        }
        if (command === 'r' && index > 0) {
            index--;
            return arm();
        }
    });
    input.on('close', finish);
    process.on('SIGINT', finish);

    device._connect();
}

main();
