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

// Words in a name that make its value private, even a plain number. They matter
// for the names of data points and for "name=value" in a message.
const PRIVATE_WORDS = new Set([
    'password', 'passwd', 'passcode', 'pass', 'pwd', 'pin', 'psk', 'secret', 'token', 'key', 'auth', 'sign', 'signature',
    'unlock', 'fingerprint', 'finger', 'face', 'card', 'name', 'username', 'user', 'uid', 'uuid', 'owner', 'member',
    'home', 'account', 'phone', 'email', 'id', 'wifi', 'ssid', 'bssid', 'mac', 'sn', 'imei', 'url',
    'lat', 'latitude', 'lon', 'lng', 'longitude', 'gps', 'location', 'address'
]);

// Modes some devices report with capital letters, which names of people, homes
// and Wi-Fi networks have as well.
const CAPITALIZED_MODES = new Set([
    'on', 'off', 'open', 'close', 'closed', 'stop', 'start', 'auto', 'manual', 'hand', 'smart', 'sleep', 'eco', 'turbo',
    'quiet', 'normal', 'natural', 'strong', 'low', 'mid', 'middle', 'medium', 'high', 'min', 'max', 'level', 'speed', 'fan',
    'wind', 'hot', 'warm', 'heat', 'cold', 'cool', 'wet', 'dry', 'dehumidify', 'comfort', 'holiday', 'program', 'white',
    'colour', 'color', 'scene', 'music', 'up', 'down', 'left', 'right', 'opened', 'opening', 'closing'
]);

// Longer than any useful message. Searching a very long one would hold up
// everything else in the meantime.
const MAX_TEXT_LENGTH = 2000;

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

function splitWords(name) {
    return String(name).replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

function isPrivateName(name) {
    return splitWords(name).some(word => PRIVATE_WORDS.has(word));
}

function isPrivateCode(code) {
    return isPrivateName(code) || splitWords(code).includes('code');
}

// 'white', 'full_opened', 'level_1', '1F', 'AUTO' or '30', but not '1234', which
// could be a door code, or 'Maple House'.
function isModeValue(text) {
    if (/^-?\d{1,3}(?:\.\d{1,2})?$|^1000$|^\d{1,3}[A-Za-z]{1,2}$|^[A-Z]$/.test(text)) return true;
    if (text.length > 32 || !/^[A-Za-z]{1,16}(?:_[A-Za-z]{1,16})*(?:_?\d{1,3})?$/.test(text)) return false;
    return !/[A-Z]/.test(text) || splitWords(text).every(word => CAPITALIZED_MODES.has(word));
}

// The two formats lights use: hue, saturation and brightness as 4 digits each,
// or RGB in 6 digits followed by them in 4, 2 and 2.
function isColorValue(text) {
    const hsb = /^([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})$/i.exec(text);
    if (hsb) return parseInt(hsb[1], 16) <= 360 && parseInt(hsb[2], 16) <= 1000 && parseInt(hsb[3], 16) <= 1000;
    const rgbHsb = /^[0-9a-f]{6}([0-9a-f]{4})[0-9a-f]{4}$/i.exec(text);
    return !!rgbHsb && parseInt(rgbHsb[1], 16) <= 360;
}

// The same as an object, on newer lights.
function isColorObject({h, s, v, ...others}) {
    return h >= 0 && h <= 360 && s >= 0 && s <= 1000 && v >= 0 && v <= 1000 && !Object.keys(others).length;
}

function isFieldName(name) {
    return /^\w[\w-]{0,39}$/.test(name) && (name.length < 16 || redactToken(name) === name);
}

// Copies an object with each value redacted. A key can be private as well when
// the object is a map, such as one from picture URLs to times.
function mapFields(object, redact, isShownKey = isFieldName) {
    return Object.fromEntries(Object.entries(object).map(([field, value]) =>
        [isShownKey(field) ? field : HIDDEN, redact(value, field)]));
}

// Inside a data point, a key can also be a door code or somebody's name.
const isNestedFieldName = name => /^[a-z]/.test(name) && isFieldName(name);

function redactNested(value) {
    if (Array.isArray(value)) return value.map(redactNested);
    if (isObject(value)) return isColorObject(value) ? value : mapFields(value, redactNested, isNestedFieldName);
    return isHarmless(value) ? value : HIDDEN;
}

// Switches, numbers, modes and colours are shown, since logs are mostly read for
// them. Any other text could be a signed picture URL, a lock's key or a Wi-Fi
// name, so only its length is.
function redactValue(value, isPrivate) {
    if (isHarmless(value)) return value;
    if (typeof value === 'number') return isPrivate ? HIDDEN : value;
    if (typeof value !== 'string') return isPrivate ? HIDDEN : redactNested(value);
    if (!isPrivate) {
        if (isModeValue(value) || isColorValue(value)) return value;
        const nested = parseJson(value);
        if (isObject(nested)) return JSON.stringify(redactNested(nested));
    }
    return `[hidden, ${value.length} characters]`;
}

const isDpId = dp => /^\d+$/.test(dp);

// Tells from its cloud code whether a data point is private. `device` is the
// TuyaDevice it belongs to, which may know the code of a numeric id.
//
// Over the LAN alone there is no code. A door code then looks like a power
// reading, and hiding every number would make the logs useless. Only a doorbell,
// which can open a door and has no readings, doesn't get the benefit of the doubt.
function isPrivateDp(dp, value, device) {
    const {cloud, lan, context} = device || {};
    const code = cloud && cloud.codeByDpId && cloud.codeByDpId[dp];
    if (code || !isDpId(dp)) return isPrivateCode(code || dp);
    const isFromLan = !cloud || !!lan && lan.connected && !!lan.state && lan.state[dp] === value;
    return !isFromLan || /^doorbell$/i.test(context && context.type);
}

// The value of one data point, given by its id or cloud code.
function redactDp(value, dp, device) {
    return redactValue(value, isPrivateDp(dp, value, device));
}

// A set of data points, keyed by id or by cloud code.
function redactDps(dps, device) {
    if (!isObject(dps) || Array.isArray(dps)) return redactValue(dps, false);
    // With the cloud, every value is there twice: under its code and under its id.
    const {codeByDpId = {}} = device && device.cloud || {};
    const privateValues = new Set(Object.keys(dps).filter(key => !isDpId(key) && isPrivateCode(key)).map(code => dps[code]));
    const isCopy = (value, dp) => isDpId(dp) && !codeByDpId[dp] && privateValues.has(value);
    return mapFields(dps, (value, dp) => redactValue(value, isPrivateDp(dp, value, device) || isCopy(value, dp)));
}

/* --------------------------------- messages ------------------------------- */

function redactField(name, value, {code}) {
    const field = name.toLowerCase();
    if (isHarmless(value)) return value;
    // A message can name a data point by its id alone. The device's own log line,
    // which may know the code, shows the value if it isn't private.
    if (isDpId(field)) return redactValue(value, true);
    if (field === 'value') return redactValue(value, !code || isPrivateCode(code));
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
    return mapFields(data, (value, field) => redactField(field, value, data));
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

// The name of the account Homebridge runs under is often the user's own.
function redactHomeFolder(text) {
    return text.replace(/([/\\](?:Users|home)[/\\])[^/\\:\n]+(?=[/\\])/g, `$1${HIDDEN}`);
}

// For private values the plugin knows, and that no rule would recognise in a
// text, such as a user name.
function hideSecrets(text, secrets) {
    return secrets.filter(secret => typeof secret === 'string' && secret.length >= 3)
        .sort((a, b) => b.length - a.length) // one can be a part of another
        .reduce((result, secret) => result.split(secret).join(HIDDEN), text);
}

// Hides the value in "password=..." or "uid: ...". A local key can hold any
// punctuation, so without quotes the value goes on until the next space.
function redactAssignments(text) {
    const assignment = /([\w-]+)("?\s*[=:]\s*)/g;
    let result = '';
    let position = 0;
    for (let match; (match = assignment.exec(text));) {
        if (!isPrivateName(match[1])) continue;
        const [value] = /^(?:"[^"]*"|'[^']*'|\S*)/.exec(text.slice(assignment.lastIndex));
        if (!value) continue;
        result += text.slice(position, assignment.lastIndex) + HIDDEN;
        position = assignment.lastIndex += value.length;
    }
    return result + text.slice(position);
}

// Text from outside the plugin, such as an error message. Tuya's own can name
// the user's public IP address, or quote a part of the request.
function redactText(text, secrets = []) {
    const original = String(text);
    if (original.length > MAX_TEXT_LENGTH) return `[hidden, ${original.length} characters]`;
    const [json] = /\[?\{\s*"[^]*/.exec(original) || [];
    if (json) {
        const end = Math.max(json.lastIndexOf('}'), json.lastIndexOf(']')) + 1;
        const data = parseJson(json.slice(0, end));
        const start = original.length - json.length;
        const redacted = data ? hideSecrets(describeData(data), secrets) + redactText(json.slice(end), secrets) : `[hidden, ${json.length} characters]`;
        return redactText(original.slice(0, start), secrets) + redacted;
    }
    const result = redactAssignments(hideSecrets(original, secrets)
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, redactUrl))
        .replace(/[^\s"'<>()@:/]+@[\w.-]+\.[a-z]{2,}/gi, HIDDEN)
        .replace(/(?<!\w)[0-9a-f]*:[0-9a-f]*:[0-9a-f:.]*[0-9a-f:]/gi, redactIpv6)
        .replace(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\.?\d)/g, redactIpv4)
        // Not a device id in a path of Tuya's API: ids are shown on purpose.
        .replace(/(?<!\/(?:devices|thing)\/)\b(?:[\w+=-]{16,}|\d{9,}\b)/g, redactToken);
    return redactHomeFolder(result);
}

function isSentence(text) {
    return text.length <= 80
        && text.split(/\s+/).every(word => /^[("']?(?:[A-Za-z]{1,20}|\d{1,4})[)"']?[.,:;!]?$/.test(word));
}

/* --------------------- what the log lines are built from ------------------- */

function describeError(error, secrets) {
    if (!isObject(error)) return redactText(error, secrets);
    const message = error.message || error.code || error.name;
    // JSON.parse quotes the text it could not read.
    if (error.name === 'SyntaxError') return 'invalid JSON' + (/ at position \d+(?: \(line \d+ column \d+\))?$/.exec(message) || '');
    return redactText(message, secrets);
}

function describeStack(error) {
    const calls = String(error && error.stack || '').split('\n').filter(line => /^\s+at /.test(line));
    return [describeError(error), ...calls.map(redactHomeFolder)].join('\n');
}

const describeDp = (value, dp, device) => JSON.stringify(redactDp(value, dp, device));
const describeDps = (dps, device) => JSON.stringify(redactDps(dps, device));
const describeData = data => JSON.stringify(redactData(data));

// Something received that should have been JSON. Devices and web servers also
// answer with a short sentence, which is shown.
function describePayload(payload) {
    if (isObject(payload) && !Buffer.isBuffer(payload)) return describeData(payload);
    const text = String(payload).replace(/\0/g, '').trim();
    const data = parseJson(text);
    if (data !== undefined) return describeData(data);
    const [, title] = /<title>([^<]*)<\/title>/i.exec(text) || [];
    const message = (title || text).trim();
    return isSentence(message) ? redactText(message) : `[hidden, ${Buffer.from(payload).length} bytes]`;
}

// A raw LAN frame: only its header, which holds the command and the length. The
// payload isn't always encrypted, and discovery uses a key everyone knows.
function describeFrame(frame) {
    const headerLength = frame.indexOf('00006699', 'hex') === 0 ? 18 : 16;
    const payloadLength = Math.max(0, frame.length - headerLength);
    return `${frame.subarray(0, headerLength).toString('hex')} [hidden, ${payloadLength} bytes]`;
}

// Logging must never throw, whatever a device sends.
const neverThrow = redact => (...args) => {
    try {
        return redact(...args);
    } catch (_) {
        return HIDDEN;
    }
};

module.exports = Object.fromEntries(Object.entries({
    redactDp, redactDps, redactData, redactText, hideSecrets,
    describeDp, describeDps, describeData, describePayload, describeFrame, describeError, describeStack
}).map(([name, redact]) => [name, neverThrow(redact)]));
