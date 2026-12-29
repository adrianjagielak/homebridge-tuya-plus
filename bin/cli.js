#!/usr/bin/env node

const program = require('commander');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname);

program
    .version('v' + JSON.parse(fs.readFileSync(path.join(ROOT, '../package.json'), 'utf8')).version, '-v, --version', 'output package version')
    .command('decode', 'decode a file or packet')
    .command('find', 'find device id and key combinations', {isDefault: true})
    .parse(process.argv);