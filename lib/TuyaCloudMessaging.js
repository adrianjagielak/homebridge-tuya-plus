'use strict';

const EventEmitter = require('events');
const crypto = require('crypto');

/*
 * TuyaCloudMessaging
 * ------------------
 * Realtime updates for cloud-backed devices, over Tuya's MQTT message service.
 * ONE instance is shared by every cloud device on the same Tuya project (one
 * broker connection delivers status for all of them); messages are fanned out
 * to the right device by its `devId`.
 *
 * Cloud updates (including physical button presses and the rain sensor) arrive
 * over this stream rather than by polling, so they show up in HomeKit within a
 * second or two. `mqtt` is a required dependency; if the broker can't be
 * reached or a message can't be decrypted nothing crashes — the stream simply
 * reconnects and the cloud REST reads still cover initial state.
 *
 * Events, shared by every device:
 *   - 'online'   the stream delivers (again); anything sent before that was
 *                missed, so re-read the state.
 *   - 'offline'  the stream has been down for OFFLINE_GRACE_MS, so the values
 *                held can no longer be called current. `lost` stays true until
 *                the next 'online'. A stream that never worked is not lost.
 *
 * The connection + AES-GCM message decryption are faithful to the
 * actively-maintained `0x5e/homebridge-tuya-platform` (`src/core/TuyaOpenMQ.ts`),
 * re-implemented here with Node's built-in `crypto`.
 */

const mqtt = require('mqtt');
const {describeData, describeError} = require('./LogRedaction');

const GCM_TAG_LENGTH = 16;
const PROTOCOL_DEVICE_STATUS = 4;

// Short gaps are normal: mqtt.js reconnects a second after a drop, and renewing
// the broker credentials replaces the connection. Only a longer one is an outage.
const OFFLINE_GRACE_MS = 10000;

const RETRY_SECONDS = 60;
const MAX_RETRY_SECONDS = 1800;

class TuyaCloudMessaging extends EventEmitter {
    constructor({api, log} = {}) {
        super();
        this.api = api;
        this.log = log || console;

        this.linkId = crypto.randomUUID(); // bare v4 UUID, reused across reconnects
        this.client = null;
        this.config = null;
        this.connected = false;
        this.lost = false; // an outage was announced and isn't over yet

        this._handlers = new Map(); // devId -> [fn(status)]
        this._renewTimer = null;
        this._offlineTimer = null;
        this._credentialsExpireAt = 0;
        this._outageRetrySeconds = 0;
        this._announcedOnline = false;
        this._started = false;
        this._stopped = false;

        // EventEmitter with many devices listening to 'online'/'offline'.
        this.setMaxListeners(0);
    }

    // Register a device's status handler and lazily start the shared connection.
    subscribeDevice(devId, handler) {
        const id = '' + devId;
        if (!this._handlers.has(id)) this._handlers.set(id, []);
        this._handlers.get(id).push(handler);
        if (!this._started) this.start();
    }

    start() {
        if (this._stopped || this._started) return;
        this._started = true;

        this._connect().catch(ex => {
            this.log.warn(`Tuya Cloud realtime could not start (${describeError(ex)}); it will keep retrying.`);
            this._scheduleRenew(RETRY_SECONDS);
        });
    }

    async _connect() {
        if (this._stopped) return;

        // The old connection keeps delivering until its replacement is ready, so a
        // failed or slow renewal doesn't cost the devices their live state.
        const cfg = await this.api.getMqttConfig(this.linkId);
        if (this._stopped) return;

        if (!cfg.url || !cfg.source_topic || !cfg.source_topic.device) {
            throw new Error('incomplete MQTT config from Tuya');
        }

        this._teardownClient();
        this.config = cfg;
        this._credentialsExpireAt = Date.now() + (parseInt(cfg.expire_time) || 7200) * 1000;

        const client = mqtt.connect(cfg.url, {
            clientId: cfg.client_id,
            username: cfg.username,
            password: cfg.password,
            // An internet outage usually shows only as a missing ping reply, 1.5 times
            // this many seconds after the last packet.
            keepalive: 30,
            // mqtt.js would subscribe again by itself after a reconnect, and then
            // report our own subscription as done before the broker has answered.
            resubscribe: false,
            // By default the client prints all of these when DEBUG=* is set.
            log: () => {}
        });
        const secrets = [cfg.source_topic.device, cfg.client_id, cfg.username, cfg.password];

        client.on('connect', () => {
            client.subscribe(cfg.source_topic.device, err => {
                // Connected but not subscribed delivers nothing, so it isn't online.
                if (err) return this.log.debug(`Tuya Cloud realtime subscribe error: ${describeError(err, secrets)}`);
                if (!this.connected) this._markOnline();
            });
        });
        client.on('message', (topic, payload) => {
            // The broker may deliver before it answers the subscription. Devices don't
            // trust what they hear while the stream is lost, so end that first.
            if (!this.connected && client.connected) this._markOnline();
            this._onMessage(topic, payload);
        });
        client.on('error', err => this.log.debug(`Tuya Cloud realtime error: ${describeError(err, secrets)}`));
        client.on('close', () => this._markOffline());
        client.on('end', () => this._markOffline());

        this.client = client;
        this._scheduleNextRenew();
    }

    _markOnline() {
        clearTimeout(this._offlineTimer);
        this._offlineTimer = null;

        // Renewals and short drops land here too; only the start and the end of an
        // outage are news.
        const isNews = this.lost || !this._announcedOnline;
        this._announcedOnline = true;
        this.log[isNews ? 'info' : 'debug']('Tuya Cloud realtime connected (MQTT).');

        this.connected = true;
        this.lost = false;
        this._outageRetrySeconds = 0;
        this._scheduleNextRenew();
        this.emit('online');
    }

    _markOffline() {
        if (!this.connected) return;
        this.connected = false;
        this._offlineTimer = setTimeout(() => this._announceOutage(), OFFLINE_GRACE_MS);
    }

    _announceOutage() {
        this.lost = true;
        this.log.info('Tuya Cloud realtime connection lost. Devices that can\'t be reached over the LAN show "No Response" until it is back.');
        this._scheduleNextRenew();
        this.emit('offline');
    }

    // Broker credentials expire; renew them a minute early (mqtt.js handles
    // transient drops on its own via auto-reconnect). During an outage ask for new
    // ones sooner, in case the broker no longer accepts the ones we have.
    _scheduleNextRenew() {
        const untilExpiry = Math.max(60, (this._credentialsExpireAt - Date.now()) / 1000 - 60);
        if (!this.lost) return this._scheduleRenew(untilExpiry);

        this._outageRetrySeconds = Math.min(this._outageRetrySeconds * 2 || RETRY_SECONDS, MAX_RETRY_SECONDS);
        this._scheduleRenew(Math.min(untilExpiry, this._outageRetrySeconds));
    }

    _scheduleRenew(seconds) {
        if (this._renewTimer) clearTimeout(this._renewTimer);
        if (this._stopped) return;
        this._renewTimer = setTimeout(() => {
            this._connect().catch(ex => {
                this.log.debug(`Tuya Cloud realtime renew failed: ${describeError(ex)}`);
                // The broker may keep a connection with expired credentials open
                // without delivering anything on it.
                if (Date.now() >= this._credentialsExpireAt) this._teardownClient();
                this._scheduleRenew(RETRY_SECONDS);
            });
        }, seconds * 1000);
    }

    _onMessage(topic, payload) {
        let envelope;
        try {
            envelope = JSON.parse(payload.toString());
        } catch (_) { return; }

        const {protocol, data} = envelope;
        if (!data) return;

        let plaintext;
        try {
            plaintext = this._decrypt(data, this.config && this.config.password);
        } catch (ex) {
            this.log.debug(`Tuya Cloud realtime decrypt failed: ${describeError(ex)}`);
            return;
        }

        let msg;
        try {
            msg = JSON.parse(plaintext);
        } catch (_) { return; }

        // We only care about device status frames (protocol 4). Some firmwares
        // omit `protocol`; in that case fall back to "has a status array".
        if (protocol != null && protocol !== PROTOCOL_DEVICE_STATUS && !(msg && Array.isArray(msg.status))) return;

        const devId = msg && (msg.devId || msg.devid || msg.dev_id);
        const status = msg && msg.status;
        if (!devId || !Array.isArray(status)) return;

        const handlers = this._handlers.get('' + devId);
        // Trace what the realtime stream actually delivers (debug only). A device
        // whose status never arrives here — while it clearly changed in the cloud —
        // is the signature of the message service not pushing that device's reports.
        try {
            this.log.debug(`Tuya Cloud realtime update for ${devId}${handlers && handlers.length ? '' : ' (no subscriber)'}: ${describeData(status)}`);
        } catch (_) { /* logging must never throw */ }
        if (!handlers || !handlers.length) return;
        handlers.forEach(fn => {
            try { fn(status); } catch (ex) { this.log.debug(`Tuya Cloud realtime handler error: ${describeError(ex)}`); }
        });
    }

    // Decrypt the MQTT `data` field. msg_encrypted_version 2.0 → AES-128-GCM,
    // 1.0 → AES-128-ECB. The AES key is the middle 16 chars of the broker
    // password (NOT the project Access Secret).
    //
    // The GCM auth tag is intentionally NOT verified: Tuya's real status frames
    // do not carry a tag that verifies against the documented AAD, so calling
    // `decipher.final()` would throw on every genuine message and silently drop
    // all realtime updates. AES-GCM is a stream cipher, so `update()` alone
    // recovers the plaintext correctly regardless of the tag; a wrong key just
    // yields garbage that the subsequent JSON.parse rejects. Both the official
    // `tuya/tuya-homebridge` and `0x5e/homebridge-tuya-platform` decrypt with
    // `update()` only, for exactly this reason — `final()` here was the bug that
    // stopped external changes (physical buttons, the Tuya app) from showing up.
    _decrypt(data, password) {
        const key = Buffer.from(('' + (password || '')).substring(8, 24), 'utf8');
        const buf = Buffer.from(data, 'base64');

        // GCM (v2.0) layout: [ivLen(4) BE][iv(ivLen)][ciphertext][tag(16)].
        // Try it first; if the header doesn't look like a sane IV length, fall
        // back to ECB (v1.0).
        if (buf.length > 4 + GCM_TAG_LENGTH) {
            const ivLen = buf.readUIntBE(0, 4);
            if (ivLen >= 12 && ivLen <= 16 && (4 + ivLen + GCM_TAG_LENGTH) <= buf.length) {
                try {
                    const iv = buf.slice(4, 4 + ivLen);
                    const ciphertext = buf.slice(4 + ivLen, buf.length - GCM_TAG_LENGTH);
                    const decipher = crypto.createDecipheriv('aes-128-gcm', key, iv);
                    return decipher.update(ciphertext).toString('utf8');
                } catch (gcmEx) {
                    // fall through to ECB
                }
            }
        }

        const decipher = crypto.createDecipheriv('aes-128-ecb', key, null);
        return Buffer.concat([decipher.update(buf), decipher.final()]).toString('utf8');
    }

    _teardownClient() {
        if (this.client) {
            try {
                this.client.removeAllListeners();
                // A client dropped while connecting still emits its connect timeout,
                // and an 'error' nobody listens to would crash Homebridge.
                this.client.on('error', () => {});
                this.client.end(true);
            } catch (_) { /* ignore */ }
            this.client = null;
        }
        this._markOffline();
    }

    stop() {
        this._stopped = true;
        if (this._renewTimer) { clearTimeout(this._renewTimer); this._renewTimer = null; }
        this._teardownClient();
        clearTimeout(this._offlineTimer);
        this._offlineTimer = null;
    }
}

// Expose for unit tests / encryption round-trips.
TuyaCloudMessaging.GCM_TAG_LENGTH = GCM_TAG_LENGTH;
module.exports = TuyaCloudMessaging;
