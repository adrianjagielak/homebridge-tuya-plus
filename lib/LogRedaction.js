'use strict';

const net = require('net');

/*
 * LogRedaction
 * ------------
 * Users paste their logs into public GitHub issues, so nothing the plugin logs
 * may show a private value: a key, token or password, who the user is, where
 * they live, or what a device saw. Everything that comes from a device, from
 * Tuya or from the config goes through here on its way into a log line.
 *
 * The rules name what may be shown and hide the rest, so a field nobody has
 * thought of yet is hidden too. Device names and ids are shown on purpose.
 */

const HIDDEN = '[hidden]';

// Fields of Tuya's cloud messages, of the LAN protocol and of the plugin's own
// config that hold nothing private.
const SHOWN_FIELDS = new Set([
    'success', 'code', 't', 'tid', 'time', 'expire_time',
    'nonce', 'sign_method', 'content-type', 'link_type', 'msg_encrypted_version',
    'id', 'devid', 'gwid', 'cid', 'node_id', 'mbid', 'ctype', 'protocol', 'version',
    'name', 'product_id', 'product_name', 'category', 'type',
    'dp', 'dp_id', 'dpid'
]);

// Shown after redactText: Tuya's error messages, and an address that is the
// device's own on the LAN but the home's public one in the cloud.
const TEXT_FIELDS = new Set(['msg', 'ip']);

// Fields that hold more fields. Anything nested elsewhere is hidden whole.
const CONTAINER_FIELDS = new Set(['result', 'data', 'commands', 'status', 'properties', 'dps']);

// Words in a data point's cloud code that make even a plain number private.
const PRIVATE_CODE_WORDS = new Set([
    'password', 'passwd', 'passcode', 'pass', 'pwd', 'pin', 'psk', 'code', 'secret', 'token', 'key', 'auth',
    'unlock', 'fingerprint', 'finger', 'face', 'card', 'user', 'uid', 'account', 'phone', 'email',
    'ssid', 'mac', 'sn', 'url', 'lat', 'latitude', 'lon', 'lng', 'longitude', 'gps', 'location', 'address'
]);

// The parts of a light's colour, the one kind of nested data point that is
// needed to help with a problem.
const COLOR_FIELDS = new Set(['h', 's', 'v']);

const LOCAL_ADDRESSES = new net.BlockList();
[
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]
].forEach(([address, prefix]) => LOCAL_ADDRESSES.addSubnet(address, prefix));
[['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]
    .forEach(([address, prefix]) => LOCAL_ADDRESSES.addSubnet(address, prefix, 'ipv6'));

const isObject = value => !!value && typeof value === 'object';

function parseJson(text) {
    try {
        return JSON.parse(text);
    } catch (_) {
        return undefined;
    }
}

// Whether a value is there at all is worth knowing, and no secret.
function isHarmless(value) {
    return value === undefined || value === null || value === '' || typeof value === 'boolean';
}

/* ------------------------------- data points ------------------------------ */

function isPrivateCode(code) {
    return String(code)
        .replace(/([a-z])([A-Z])/g, '$1_$2')
        .toLowerCase()
        .split(/[^a-z]+/)
        .some(word => PRIVATE_CODE_WORDS.has(word));
}

// 'white', 'full_opened', 'level_1', '1F', 'AUTO' or '30', but not '1234', which
// could be a door code.
function isEnumValue(text) {
    return text.length <= 32
        && text.replace(/\D/g, '').length <= 3
        && text.split(/[ _-]/).every(word => /^(?:[A-Z]?[a-z]{1,16}|[A-Z]{1,16})?\d*$|^\d+[A-Za-z]{1,3}$/.test(word));
}

// The two formats lights use: hue, saturation and brightness as 4 digits each,
// or RGB in 6 digits followed by them in 4, 2 and 2.
function isColorValue(text) {
    const hsb = /^([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})$/i.exec(text);
    if (hsb) return parseInt(hsb[1], 16) <= 360 && parseInt(hsb[2], 16) <= 1000 && parseInt(hsb[3], 16) <= 1000;
    const rgbHsb = /^[0-9a-f]{6}([0-9a-f]{4})[0-9a-f]{4}$/i.exec(text);
    return !!rgbHsb && parseInt(rgbHsb[1], 16) <= 360;
}

function redactNested(value) {
    if (Array.isArray(value)) return value.map(redactNested);
    if (isObject(value)) {
        return Object.fromEntries(Object.entries(value).map(([field, nested]) =>
            [field, COLOR_FIELDS.has(field) && typeof nested === 'number' ? nested : redactNested(nested)]));
    }
    return isHarmless(value) ? value : HIDDEN;
}

// One data point's value. Switches, numbers, modes and colours are shown, since
// logs are mostly read for them. Any other text could be a signed picture URL, a
// lock's key or a Wi-Fi name, so only its length is.
function redactDp(value, isPrivate = false) {
    if (isHarmless(value)) return value;
    if (typeof value === 'number') return isPrivate ? HIDDEN : value;
    if (typeof value !== 'string') return isPrivate ? HIDDEN : redactNested(value);
    if (!isPrivate) {
        if (isEnumValue(value) || isColorValue(value)) return value;
        const nested = parseJson(value);
        if (isObject(nested)) return JSON.stringify(redactNested(nested));
    }
    return `[hidden, ${value.length} characters]`;
}

// A set of data points, keyed by id or by cloud code.
function redactDps(dps) {
    if (!isObject(dps) || Array.isArray(dps)) return redactDp(dps);
    // With the cloud, every value is there twice: under its code, and under an id
    // that doesn't tell what it is.
    const privateValues = new Set(Object.keys(dps).filter(isPrivateCode).map(code => dps[code]));
    return Object.fromEntries(Object.entries(dps).map(([code, value]) =>
        [code, redactDp(value, privateValues.has(value))]));
}

/* --------------------------------- messages ------------------------------- */

function redactField(name, value, {code}) {
    const field = name.toLowerCase();
    if (isHarmless(value)) return value;
    if (/^\d+$/.test(field)) return redactDp(value);
    if (field === 'value') return redactDp(value, isPrivateCode(code));
    if (field === 'dps') return redactDps(value);
    if (CONTAINER_FIELDS.has(field)) {
        const nested = typeof value === 'string' ? parseJson(value) : value;
        if (!isObject(nested)) return HIDDEN;
        // Writes send the properties as {code: value}; reads return a list.
        const redacted = field === 'properties' && !Array.isArray(nested) ? redactDps(nested) : redactData(nested);
        return typeof value === 'string' ? JSON.stringify(redacted) : redacted;
    }
    if (isObject(value) && !(Array.isArray(value) && value.every(item => typeof item === 'number'))) return HIDDEN;
    if (SHOWN_FIELDS.has(field)) return value;
    return TEXT_FIELDS.has(field) ? redactText(value) : HIDDEN;
}

// A message to or from Tuya's cloud or a device, or a part of the config.
function redactData(data) {
    if (Array.isArray(data)) return data.map(redactData);
    if (!isObject(data)) return isHarmless(data) ? data : HIDDEN;
    return Object.fromEntries(Object.entries(data).map(([field, value]) => [field, redactField(field, value, data)]));
}

/* ----------------------------------- text --------------------------------- */

function redactUrl(text) {
    try {
        const url = new URL(text);
        const isBare = !url.username && !url.password && /^\/?$/.test(url.pathname) && !url.search && !url.hash;
        return isBare ? text : `${url.protocol}//${url.host}/${HIDDEN}`;
    } catch (_) {
        return HIDDEN;
    }
}

function redactIpv6(text) {
    // An IPv4 address in IPv6 notation is left to the IPv4 rule.
    if (/^::ffff:.*\./i.test(text)) return text;
    // Node writes a port straight after the address, as in "2001:db8::1:443".
    const addresses = [text, text.replace(/:\d+$/, '')].filter(candidate => net.isIPv6(candidate));
    if (!addresses.length || addresses.some(address => LOCAL_ADDRESSES.check(address, 'ipv6'))) return text;
    return '[hidden address]';
}

function redactIpv4(text) {
    return net.isIPv4(text) && !LOCAL_ADDRESSES.check(text) ? '[hidden address]' : text;
}

// Keys, tokens and account ids are long and mix letters with digits, or upper
// with lower case. Words joined by - or _ don't, nor do names such as "sslv3".
function redactToken(text) {
    const isWords = text.split(/[-_]/).every(part =>
        /^(?:[A-Za-z]{0,24}\d{0,4}|\d{1,3}[A-Za-z]{1,3})$/.test(part) && (part.match(/[a-z][A-Z]/g) || []).length <= 3);
    return isWords ? text : HIDDEN;
}

// Text from outside the plugin, such as an error message. Tuya's own can name
// the user's public IP address.
function redactText(text) {
    return String(text)
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, redactUrl)
        .replace(/[^\s"'<>()@:/]+@[\w.-]+\.[a-z]{2,}/gi, HIDDEN)
        .replace(/(?<![\w:])[0-9a-f]*:[0-9a-f]*:[0-9a-f:.]*[0-9a-f:]/gi, redactIpv6)
        .replace(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\.?\d)/g, redactIpv4)
        // Not a device id in a path of Tuya's API: ids are shown on purpose.
        .replace(/(?<!\/(?:devices|thing)\/)\b(?:[\w+=-]{16,}|\d{9,}\b)/g, redactToken)
        // The name of the account Homebridge runs under is often the user's own.
        .replace(/([/\\](?:Users|home)[/\\])[^/\\:\n]+(?=[/\\])/g, `$1${HIDDEN}`);
}

function isSentence(text) {
    return text.length <= 80
        && text.split(/\s+/).every(word => /^[("']?(?:[A-Za-z]{1,20}|\d{1,3})[)"']?[.,:;!]?$/.test(word));
}

/* --------------------- what the log lines are built from ------------------- */

function describe(data, redact) {
    try {
        return JSON.stringify(redact(data));
    } catch (_) {
        return HIDDEN; // logging must never throw
    }
}

const describeDp = (value, code) => describe(value, v => redactDp(v, isPrivateCode(code)));
const describeDps = dps => describe(dps, redactDps);
const describeData = data => describe(data, redactData);

// Something received that should have been JSON. Devices and web servers also
// answer with a short sentence, which is shown.
function describePayload(payload) {
    if (isObject(payload) && !Buffer.isBuffer(payload)) return describeData(payload);
    const text = String(payload).replace(/\0/g, '').trim();
    const data = parseJson(text);
    if (data !== undefined) return describeData(data);
    const [, title] = /<title>([^<]*)<\/title>/i.exec(text) || [];
    const message = (title || text).trim();
    return isSentence(message) ? message : `[hidden, ${Buffer.from(payload).length} bytes]`;
}

// A raw LAN frame: only its header, which holds the command and the length. The
// payload isn't always encrypted, and discovery uses a key everyone knows.
function describeFrame(frame) {
    const headerLength = frame.indexOf('00006699', 'hex') === 0 ? 18 : 16;
    const payloadLength = Math.max(0, frame.length - headerLength);
    return `${frame.subarray(0, headerLength).toString('hex')} [hidden, ${payloadLength} bytes]`;
}

function describeError(error) {
    if (!isObject(error)) return redactText(error);
    // JSON.parse quotes the text it could not read.
    if (error.name === 'SyntaxError') return 'invalid JSON';
    return redactText(error.message || error.code || error.name);
}

function describeStack(error) {
    const calls = String(error && error.stack || '').split('\n').filter(line => /^\s+at /.test(line));
    return [describeError(error), ...calls.map(redactText)].join('\n');
}

module.exports = {
    redactDps, redactDp, redactData, redactText,
    describeDp, describeDps, describeData, describePayload, describeFrame, describeError, describeStack
};
