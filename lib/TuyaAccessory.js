const net = require('net');
const async = require('async');
const crypto = require('crypto');
const EventEmitter = require('events');
const {describeDps, describePayload, describeFrame, describeError} = require('./LogRedaction');

const isNonEmptyPlainObject = o => {
    if (!o) return false;
    for (let i in o) return true;
    return false;
};

class TuyaAccessory extends EventEmitter {
    constructor(props) {
        super();

        if (!(props.id && props.key && props.ip) && !props.fake) {
            // `this.log` isn't assigned yet, and `props` carries the device's
            // local key — log via props.log and name only the id (never dump the
            // whole config, which leaks the key into logs/bug reports).
            if (props.log) props.log.warn('Insufficient details to initialize device %s (need id, key and ip).', props.id || '(unknown id)');
            return;
        }

        this.log = props.log;

        this.context = {
            version: '3.5', // Every pre-3.5 device includes its version in its broadcast
            port: 6668,
            ...props,
        };

        // The version can arrive as a string ('3.4', from broadcasts) or a number (3.4,
        // from config.json). Keep a canonical string for protocol headers and a float for
        // capability checks so devices reporting newer versions (e.g. a future 3.6) are
        // handled by the newest stack instead of falling into a broken legacy path.
        if (this.context.version === undefined || this.context.version === null || String(this.context.version).trim() === '') {
            this.context.version = '3.5';
        } else {
            this.context.version = String(this.context.version).trim();
        }
        this._protocolVersion = parseFloat(this.context.version);
        if (isNaN(this._protocolVersion)) {
            if (this.log) this.log.warn(`Unrecognized protocol version "${this.context.version}" for ${this.context.name}; assuming 3.5.`);
            this.context.version = '3.5';
            this._protocolVersion = 3.5;
        }
        if (this._protocolVersion > 3.5 && this.log) {
            this.log.info(`${this.context.name} reports protocol ${this.context.version}, newer than the newest known Tuya LAN protocol (3.5); using the 3.5 (GCM) stack with ${this.context.version} headers.`);
        }

        // A Tuya local key is the AES-128 key used for every LAN frame and must be
        // exactly 16 bytes. A wrong-length key (mistyped, truncated, or pasted with
        // stray characters) makes crypto.createCipheriv throw "Invalid key length"
        // the moment we first talk to the device. That throw originates inside a
        // socket callback, so it goes unhandled and crashes Homebridge - which then
        // restarts and crashes again: a boot loop. Refuse to bring the LAN backend
        // up for such a device and say why; with a Tuya Cloud session configured it
        // still works as a cloud-only device, and other devices are unaffected.
        this._invalidKey = !this.context.fake && !TuyaAccessory.isValidLocalKey(this.context.key);
        if (this._invalidKey && this.log) {
            const key = this.context.key;
            const keyLength = typeof key === 'string' ? Buffer.byteLength(key, 'utf8') : (Buffer.isBuffer(key) ? key.length : 0);
            this.log.error(`${this.context.name} (${this.context.id}) has an invalid local key: a Tuya local key must be exactly 16 characters (this one has ${keyLength}). LAN control is disabled for this device until the key is corrected.`);
        }

        // Galaxy Link group commands use a mesh envelope rather than devId.
        // Keep this opt-in and limited to the protocol verified on hardware.
        this._invalidLanGroup = false;
        if (this.context.lanGroup) {
            const group = this.context.lanGroup;
            this._invalidLanGroup = this._protocolVersion !== 3.3 ||
                !group || typeof group !== 'object' || Array.isArray(group) ||
                typeof group.cid !== 'string' || !/^[0-9a-f]{4}$/i.test(group.cid) ||
                typeof group.mbid !== 'string' || !/^[0-9a-f]{4}$/i.test(group.mbid);
            if (this._invalidLanGroup) {
                if (this.log) this.log.error(`${this.context.name}: lanGroup requires protocol 3.3 and four-digit hexadecimal cid and mbid values. LAN control is disabled until corrected.`);
            } else {
                this.context.lanGroup = {cid: group.cid.toLowerCase(), mbid: group.mbid.toLowerCase()};
            }
        }

        this.state = {};
        this._cachedBuffer = Buffer.allocUnsafe(0);

        const msgHandler = this[
            this._protocolVersion < 3.2 ? '_msgHandler_3_1' :
            this._protocolVersion < 3.4 ? '_msgHandler_3_3' :
            this._protocolVersion < 3.5 ? '_msgHandler_3_4' : '_msgHandler_3_5'
        ].bind(this);
        this._msgQueue = async.queue((task, callback) => this._handleMessageSafely(msgHandler, task, callback), 1);

        if (this._protocolVersion >= 3.2) {
            this.context.pingGap = Math.min(this.context.pingGap || 9, 9);
        }

        this.connected = false;
        if (props.connect !== false) this._connect();

        this._connectionAttempts = 0;
        this._sendCounter = 0;

        this._tmpLocalKey = null;
        this._tmpRemoteKey = null;
        this.session_key = null;
    }

    // A Tuya local key is the AES-128 key for the LAN protocol, so it must be
    // exactly 16 bytes (createCipheriv rejects any other length). Measure a
    // string the way createCipheriv does - by its UTF-8 byte length - so a key
    // that merely looks 16 characters long but isn't (e.g. a stray multibyte
    // character) is still caught.
    static isValidLocalKey(key) {
        if (Buffer.isBuffer(key)) return key.length === 16;
        if (typeof key === 'string') return Buffer.byteLength(key, 'utf8') === 16;
        return false;
    }

    _connect() {
        if (this._invalidKey || this._invalidLanGroup) return;
        if (this.context.fake) {
            this.connected = true;
            return setTimeout(() => {
                this.emit('change', {}, this.state);
            }, 1000);
        }

        // The old socket has normally closed by now, but if the process was busy for
        // longer than the retry delay, its 'close' can still be on the way.
        if (this._socket) {
            this._clearConnection();
            this._socket.removeAllListeners();
            this._socket.on('error', () => {});
        }

        this._socket = net.Socket();

        this._incrementAttemptCounter();

        (this._socket.reconnect = () => {
            if (this._socket._pinger) {
                clearTimeout(this._socket._pinger);
                this._socket._pinger = null;
            }

            if (this._socket._connTimeout) {
                clearTimeout(this._socket._connTimeout);
                this._socket._connTimeout = null;
            }

            if (this._socket._errorReconnect) {
                clearTimeout(this._socket._errorReconnect);
                this._socket._errorReconnect = null;
            }

            this._socket.setKeepAlive(true);
            this._socket.setNoDelay(true);

            this._socket._connTimeout = setTimeout(() => {
                this._socket.emit('error', new Error('ERR_CONNECTION_TIMED_OUT'));
                //this._socket.destroy();
                //process.nextTick(this._connect.bind(this));
            }, (this.context.connectTimeout || 30) * 1000);

            this._incrementAttemptCounter();

            this._socket.connect(this.context.port, this.context.ip);
        })();

        this._socket._ping = () => {
            if (this._socket._pinger) clearTimeout(this._socket._pinger);
            this._socket._pinger = setTimeout(() => {
                //Retry ping
                this._socket._pinger = setTimeout(() => {
                    this._socket.emit('error', new Error('ERR_PING_TIMED_OUT'));
                }, 5000);

                this._send({
                    cmd: 9
                });
            }, (this.context.pingTimeout || 30) * 1000);

            this._send({
                cmd: 9
            });
        };

        this._socket.on('connect', () => {
            if (this._protocolVersion < 3.4) {
                clearTimeout(this._socket._connTimeout);

                this.connected = true;
                this.emit('connect');
                if (this._socket._pinger)
                    clearTimeout(this._socket._pinger);
                this._socket._pinger = setTimeout(() => this._socket._ping(), 1000);

                if (this.context.intro === false) {
                    this.emit('change', {}, this.state);
                    process.nextTick(this.update.bind(this));
                }
            }
        });

        this._socket.on('ready', () => {
            if (this.context.intro === false) return;
            this.connected = true;

            if (this._protocolVersion >= 3.4) {
                this._tmpLocalKey = crypto.randomBytes(16);
                const payload = {
                    data: this._tmpLocalKey,
                    encrypted: true,
                    cmd: 3 //CommandType.BIND
                };
                this._send(payload);
            } else {
                this.update();
            }
        });

        this._socket.on('data', msg => {
            this._cachedBuffer = Buffer.concat([this._cachedBuffer, msg]);

            do {
                let startingIndex;
                if (this._protocolVersion >= 3.5) {
                    startingIndex = this._cachedBuffer.indexOf('00006699', 'hex');
                } else {
                    startingIndex = this._cachedBuffer.indexOf('000055aa', 'hex');
                }
                if (startingIndex === -1) {
                    this._cachedBuffer = Buffer.allocUnsafe(0);
                    break;
                }
                if (startingIndex !== 0) this._cachedBuffer = this._cachedBuffer.slice(startingIndex);

                let endingIndex;
                if (this._protocolVersion >= 3.5) {
                    endingIndex = this._cachedBuffer.indexOf('00009966', 'hex');
                    if (endingIndex !== -1) endingIndex += 4;
                } else {
                    endingIndex = this._cachedBuffer.indexOf('0000aa55', 'hex');
                    if (endingIndex !== -1) endingIndex += 4;
                }
                if (endingIndex === -1) break;

                this._msgQueue.push({msg: this._cachedBuffer.slice(0, endingIndex)});

                this._cachedBuffer = this._cachedBuffer.slice(endingIndex);
            } while (this._cachedBuffer.length);
        });

        this._socket.on('error', err => {
            this.connected = false;
            // Routine: many Tuya devices recycle their LAN socket every few
            // minutes, and a transient ECONNRESET/EPIPE reconnects silently.
            // Keep the churn at debug; a genuine outage surfaces as HomeKit
            // "No Response" (and via the cloud-fallback warnings).
            this.log.debug(`Socket had a problem and will reconnect to ${this.context.name} (${err && err.code || describeError(err)})`);

            if (err && (err.code === 'ECONNRESET' || err.code === 'EPIPE') && this._connectionAttempts < 10) {
                this.log.debug(`Reconnecting with connection attempts =  ${this._connectionAttempts}`);
                // This reuses the socket object, and the failed connection's 'close'
                // is still to come. Reconnecting before it would let its cleanup hit
                // the new attempt.
                this._socket.once('close', this._socket.reconnect);
                return;
            }

            this._socket.destroy();

            let delay = 5000;
            if (err) {
                if (err.code === 'ENOBUFS') {
                    this.log.warn('Operating system complained of resource exhaustion; did I open too many sockets?');
                    this.log.debug('Slowing down retry attempts; if you see this happening often, it could mean some sort of incompatibility.');
                    delay = 60000;
                } else if (this._connectionAttempts > 10) {
                    this.log.debug('Slowing down retry attempts; if you see this happening often, it could mean some sort of incompatibility.');
                    delay = 60000;
                }
            }

            if (!this._socket._errorReconnect) {
                this.log.debug(`after error setting _connect in ${delay}ms`);
                this._socket._errorReconnect = setTimeout(() => {
                    this.log.debug(`executing _connect after ${delay}ms delay`);
                    process.nextTick(this._connect.bind(this));
                }, delay);
            }
        });

        // Covers every teardown path (error-driven destroy as well as the graceful
        // end below).
        this._socket.on('close', () => this._clearConnection());

        this._socket.on('end', () => {
            this.connected = false;
            this.session_key = null;
            // Routine for devices that recycle their socket; we reconnect
            // promptly below, so keep it at debug rather than announcing a
            // disconnect every few minutes.
            this.log.debug('Disconnected from', this.context.name);

            // The device closed the connection on its own. This is routine for
            // many Tuya devices (e.g. LED ceiling lights) that recycle their
            // long-lived LAN sockets every few minutes. Previously nothing here
            // tore the socket down or reconnected: the heartbeat timer kept
            // running and, because `connected` is now false, its pings went
            // nowhere until the full ping timeout elapsed and emitted a
            // misleading "ERR_PING_TIMED_OUT" ~30s later - which was the only
            // thing that ultimately triggered a reconnect. Tear down and
            // reconnect promptly instead, so recovery is quick and the logs
            // reflect what actually happened (a clean disconnect, not a ping
            // failure).
            if (this._socket._pinger) {
                clearTimeout(this._socket._pinger);
                this._socket._pinger = null;
            }

            // Destroying first means a trailing RST can't resurface as an
            // 'error' and schedule a second, competing reconnect.
            this._socket.destroy();

            if (!this._socket._errorReconnect) {
                this._socket._errorReconnect = setTimeout(() => {
                    process.nextTick(this._connect.bind(this));
                }, 5000);
            }
        });
    }

    // Leaves nothing of a connection behind that could affect the next one.
    _clearConnection() {
        this.connected = false;
        this.session_key = null;

        // Half a frame would swallow the first message of the next connection,
        // which on 3.4+ is the key negotiation reply.
        this._cachedBuffer = Buffer.allocUnsafe(0);

        // A heartbeat or connect timer must never outlive its socket. Their
        // callbacks act on `this._socket`, so a stale timer left over from a
        // dead socket would later fire against a freshly reconnected one and
        // trip a spurious ERR_PING_TIMED_OUT or ERR_CONNECTION_TIMED_OUT.
        if (this._socket._pinger) {
            clearTimeout(this._socket._pinger);
            this._socket._pinger = null;
        }
        if (this._socket._connTimeout) {
            clearTimeout(this._socket._connTimeout);
            this._socket._connTimeout = null;
        }
    }

    _incrementAttemptCounter() {
        this._connectionAttempts++;
        setTimeout(() => {
            this._connectionAttempts--;
        }, 10000);
    }

    _msgHandler_3_1(task, callback) {
        if (!(task.msg instanceof Buffer)) return callback();

        const len = task.msg.length;
        if (len < 16 ||
            task.msg.readUInt32BE(0) !== 0x000055aa ||
            task.msg.readUInt32BE(len - 4) !== 0x0000aa55
        ) return callback();

        const size = task.msg.readUInt32BE(12);
        if (len - 8 < size) return callback();

        const cmd = task.msg.readUInt32BE(8);
        let data = task.msg.slice(len - size, len - 8).toString('utf8').trim().replace(/\0/g, '');

        if (this.context.intro === false && cmd !== 9)
            this.log.debug('Message from', this.context.name + ':', describePayload(data));

        switch (cmd) {
            case 7:
                // ignoring
                break;

            case 9:
                if (this._socket._pinger) clearTimeout(this._socket._pinger);
                this._socket._pinger = setTimeout(() => {
                    this._socket._ping();
                }, (this.context.pingGap || 20) * 1000);
                break;

            case 8: {
                let decryptedMsg;
                try {
                    const decipher = crypto.createDecipheriv('aes-128-ecb', this.context.key, '');
                    decryptedMsg = decipher.update(data.substr(19), 'base64', 'utf8');
                    decryptedMsg += decipher.final('utf8');
                } catch(ex) {
                    decryptedMsg = data.substr(19).toString('utf8');
                }

                try {
                    data = JSON.parse(decryptedMsg);
                } catch (ex) {
                    data = decryptedMsg;
                    this.log.debug(`Odd message from ${this.context.name} with command ${cmd}:`, describePayload(data));
                    this.log.debug(`Raw message from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeFrame(task.msg));
                    break;
                }

                if (data && data.dps) {
                    this._handleDps(data);
                }
                break;
            }

            case 10:
                if (data) {
                    if (data === 'json obj data unvalid') {
                        this.log.debug(`${this.context.name} (${this.context.version}) didn't respond with its current state.`);
                        this.emit('change', {}, this.state);
                        break;
                    }

                    try {
                        data = JSON.parse(data);
                    } catch (ex) {
                        this.log.debug(`Malformed update from ${this.context.name} with command ${cmd}:`, describePayload(data));
                        this.log.debug(`Raw update from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeFrame(task.msg));
                        break;
                    }

                    if (data && data.dps) this._handleDps(data);
                }
                break;

            default:
                this.log.debug(`Odd message from ${this.context.name} with command ${cmd}:`, describePayload(data));
                this.log.debug(`Raw message from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeFrame(task.msg));
        }

        callback();
    }

    _msgHandler_3_3(task, callback) {
        if (!(task.msg instanceof Buffer)) return callback;

        const len = task.msg.length;
        if (len < 16 ||
            task.msg.readUInt32BE(0) !== 0x000055aa ||
            task.msg.readUInt32BE(len - 4) !== 0x0000aa55
        ) return callback();

        const size = task.msg.readUInt32BE(12);
        if (len - 8 < size) return callback();

        const cmd = task.msg.readUInt32BE(8);

        if (cmd === 7 || (cmd === 13 && this.context.lanGroup)) return callback(); // ignoring acknowledgements
        if (cmd === 9) {
            if (this._socket._pinger) clearTimeout(this._socket._pinger);
            this._socket._pinger = setTimeout(() => {
                this._socket._ping();
            }, (this.context.pingGap || 20) * 1000);

            return callback();
        }

        let versionPos = task.msg.indexOf(this.context.version);
        if (versionPos === -1) versionPos = task.msg.indexOf('3.3');
        if (versionPos === -1) versionPos = task.msg.indexOf('3.2');
        const cleanMsg = task.msg.slice(versionPos === -1 ? len - size + ((task.msg.readUInt32BE(16) & 0xFFFFFF00) ? 0 : 4) : 15 + versionPos, len - 8);

        let decryptedMsg;
        try {
            const decipher = crypto.createDecipheriv('aes-128-ecb', this.context.key, '');
            decryptedMsg = decipher.update(cleanMsg, 'buffer', 'utf8');
            decryptedMsg += decipher.final('utf8');
        } catch (ex) {
            decryptedMsg = cleanMsg.toString('utf8');
        }

        if (cmd === 10 && decryptedMsg === 'json obj data unvalid') {
            this.log.debug(`${this.context.name} (${this.context.version}) didn't respond with its current state.`);
            this.emit('change', {}, this.state);
            return callback();
        }

        let data;
        try {
            data = JSON.parse(decryptedMsg);
        } catch(ex) {
            this.log.debug(`Odd message from ${this.context.name} with command ${cmd}:`, describePayload(decryptedMsg));
            this.log.debug(`Raw message from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeFrame(task.msg));
            return callback();
        }

        switch (cmd) {
            case 8:
            case 10:
                if (data) {
                    if (data.dps) {
                        if (this.context.lanGroup) {
                            const group = this.context.lanGroup;
                            const matchesGroup = data.cid === group.cid && data.ctype === 2 && data.mbid === group.mbid;
                            // The initial device query seeds characteristic registration.
                            // Later reports from the Wi-Fi member must not overwrite group state.
                            const initialDeviceState = cmd === 10 && !data.cid && !Object.keys(this.state).length;
                            if (!matchesGroup && !initialDeviceState && !this._isSubDeviceReport(data)) return callback();
                        }
                        this._handleDps(data);
                    } else {
                        this.log.debug(`Malformed message from ${this.context.name} with command ${cmd}:`, describePayload(decryptedMsg));
                        this.log.debug(`Raw message from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeFrame(task.msg));
                    }
                }
                break;

            default:
                this.log.debug(`Odd message from ${this.context.name} with command ${cmd}:`, describePayload(decryptedMsg));
                this.log.debug(`Raw message from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeFrame(task.msg));
        }

        callback();
    }

    _msgHandler_3_4(task, callback) {
        if (!(task.msg instanceof Buffer)) return callback;

        const len = task.msg.length;
        if (len < 16 ||
          task.msg.readUInt32BE(0) !== 0x000055aa ||
          task.msg.readUInt32BE(len - 4) !== 0x0000aa55
        ) return callback();

        const size = task.msg.readUInt32BE(12);
        if (len - 8 < size) return callback();

        const cmd = task.msg.readUInt32BE(8);

        if (cmd === 7 || cmd === 13) return callback(); // ignoring
        if (cmd === 9) {
            if (this._socket._pinger) clearTimeout(this._socket._pinger);
            this._socket._pinger = setTimeout(() => {
                this._socket._ping();
            }, (this.context.pingGap || 20) * 1000);

            return callback();
        }

        let versionPos = task.msg.indexOf(this.context.version);
        const cleanMsg = task.msg.slice(versionPos === -1 ? len - size + ((task.msg.readUInt32BE(16) & 0xFFFFFF00) ? 0 : 4) : 15 + versionPos, len - 0x24);

        const expectedCrc = task.msg.slice(len - 0x24, task.msg.length - 4).toString('hex');
        const computedCrc = hmac(task.msg.slice(0, len - 0x24), this.session_key ?? this.context.key).toString('hex');

        if (expectedCrc !== computedCrc) {
            throw new Error(`HMAC mismatch in ${describeFrame(task.msg)}`);
        }

        let decryptedMsg;
        const decipher = crypto.createDecipheriv('aes-128-ecb', this.session_key ?? this.context.key, null);
        decipher.setAutoPadding(false)
        decryptedMsg = decipher.update(cleanMsg);
        decipher.final();
        //remove padding
        decryptedMsg = decryptedMsg.slice(0, (decryptedMsg.length - decryptedMsg[decryptedMsg.length-1]) )

        let parsedPayload;
        try {
            if (hasVersionHeader(decryptedMsg)) {
                decryptedMsg = decryptedMsg.slice(15)
            }
            let res =  JSON.parse(decryptedMsg)
            if('data' in res) {
                let resdata = res.data
                resdata.t = res.t
                parsedPayload = resdata//res.data //for compatibility with tuya-mqtt
            } else {
                parsedPayload = res;
            }
        } catch (_) {
            parsedPayload = decryptedMsg;
        }

        if (cmd === 4) { // CommandType.RENAME_GW
            this._tmpRemoteKey = parsedPayload.subarray(0, 16);
            const calcLocalHmac =  hmac(this._tmpLocalKey, this.session_key ?? this.context.key).toString('hex')
            const expLocalHmac = parsedPayload.slice(16, 16 + 32).toString('hex')
            if (expLocalHmac !== calcLocalHmac) {
                throw new Error('HMAC mismatch(keys)');
            }
            const payload = {
                data: hmac(this._tmpRemoteKey, this.context.key),
                encrypted: true,
                cmd: 5 //CommandType.RENAME_DEVICE
            }
            this._send(payload);
            clearTimeout(this._socket._connTimeout);

            this.session_key = Buffer.from(this._tmpLocalKey)
            for( let i=0; i<this._tmpLocalKey.length; i++) {
                this.session_key[i] = this._tmpLocalKey[i] ^ this._tmpRemoteKey[i]
            }

            this.session_key = encrypt34(this.session_key, this.context.key);
            clearTimeout(this._socket._connTimeout);

            this.connected = true;
            this.update();
            this.emit('connect');
            if (this._socket._pinger)
                clearTimeout(this._socket._pinger);
            this._socket._pinger = setTimeout(() => this._socket._ping(), 1000);

            return callback();
        }

        if (cmd === 10 && parsedPayload === 'json obj data unvalid') {
            this.log.debug(`${this.context.name} (${this.context.version}) didn't respond with its current state.`);
            this.emit('change', {}, this.state);
            return callback();
        }

        switch (cmd) {
            case 8:
            case 10:
            case 16:
                if (parsedPayload) {
                    if (parsedPayload.dps) {
                        this._handleDps(parsedPayload);
                    } else {
                        this.log.debug(`Malformed message from ${this.context.name} with command ${cmd}:`, describePayload(decryptedMsg));
                        this.log.debug(`Raw message from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeFrame(task.msg));
                    }
                }
                break;

            default:
                this.log.debug(`Odd message from ${this.context.name} with command ${cmd}:`, describePayload(decryptedMsg));
                this.log.debug(`Raw message from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeFrame(task.msg));
        }

        callback();
    }

    // A handler throws when a frame fails its integrity check, e.g. a 3.4
    // device that drops the session replies to the key negotiation with a bare
    // error frame signed with neither key. The queue runs outside any caller's
    // try/catch, so an uncaught throw here used to take down the whole child
    // bridge. Treat it as a broken session instead: reconnect this one device.
    _handleMessageSafely(msgHandler, task, callback) {
        let called = false;
        const done = (...args) => {
            if (called) return;
            called = true;
            callback(...args);
        };

        try {
            msgHandler(task, done);
        } catch (ex) {
            this.log.debug(`Dropping the session with ${this.context.name} after a bad message: ${describeError(ex)}`);
            done();
            if (this._socket && !this._socket.destroyed) this._socket.emit('error', ex);
        }
    }

    /*
     * 3.5+ Protocol message handler (0x6699 frames, AES-128-GCM). Also used for any
     * newer version a device may report (e.g. 3.6) until a format change is documented.
     */
    _msgHandler_3_5(task, callback) {
        if (!(task.msg instanceof Buffer)) return callback();

        const len = task.msg.length;
        if (len < 22 ||
            task.msg.readUInt32BE(0) !== 0x00006699 ||
            task.msg.readUInt32BE(len - 4) !== 0x00009966) return callback();

        const declaredLen = task.msg.readUInt32BE(14);
        if ((len - 22) < declaredLen) return callback();

        const cmd = task.msg.readUInt32BE(10);

        if (cmd === 7 || cmd === 13) return callback(); // ignoring
        if (cmd === 9) {
            if (this._socket._pinger) clearTimeout(this._socket._pinger);
            this._socket._pinger = setTimeout(() => {
                this._socket._ping();
            }, (this.context.pingGap || 20) * 1000);
            return callback();
        }

        const iv = task.msg.slice(18, 30);
        const encrypted = task.msg.slice(30, len - 20); // remove tag + footer
        const tag = task.msg.slice(len - 20, len - 4);
        const aad = task.msg.slice(4, 18); // UUUU + seq + cmd + len (14 bytes)

        let decrypted;
        try {
            const decipher = crypto.createDecipheriv('aes-128-gcm', this.session_key ?? this.context.key, iv);
            decipher.setAAD(aad);
            decipher.setAuthTag(tag);
            decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
        } catch(ex) {
            this.log.debug(`Failed to decrypt message from ${this.context.name} (${this.context.version}) with command ${cmd}:`, describeError(ex));
            return callback();
        }

        // strip return code if present (first 4 bytes)
        let payload = decrypted;
        if (decrypted.length > 4) {
            try {
                JSON.parse(decrypted.toString('utf8'));
            } catch(_) {
                payload = decrypted.slice(4);
            }
        }

        // remove leading version header ("3.x" + 12 bytes), whichever 3.x the device used
        if (hasVersionHeader(payload)) payload = payload.slice(15);

        // Attempt JSON parse
        let parsedPayload;
        try {
            parsedPayload = JSON.parse(payload.toString('utf8'));
            if (parsedPayload && parsedPayload.data) {
                const tmp = parsedPayload;
                parsedPayload = tmp.data;
                parsedPayload.t = tmp.t;
            }
        } catch(_) {
            parsedPayload = payload; // may be buffer during key exchange
        }

        // ---- Handle 3‑way key exchange ----
        if (cmd === 4 && Buffer.isBuffer(parsedPayload)) {
            this._tmpRemoteKey = parsedPayload.subarray(0, 16);
            const calcLocalHmac = hmac(this._tmpLocalKey, this.context.key).toString('hex');
            const expLocalHmac = parsedPayload.slice(16, 48).toString('hex');
            if (calcLocalHmac !== expLocalHmac) {
                throw new Error('HMAC mismatch(keys)');
            }

            const payloadToSend = {
                data: hmac(this._tmpRemoteKey, this.context.key),
                encrypted: true,
                cmd: 5 // CommandType.RENAME_DEVICE equivalent
            };
            this._send(payloadToSend);
            clearTimeout(this._socket._connTimeout);

            // derive session key
            let tmpKey = xorBuffers(this._tmpLocalKey, this._tmpRemoteKey);
            this.session_key = encrypt35(tmpKey, this.context.key, this._tmpLocalKey.slice(0, 12));

            this.connected = true;
            this.update();
            this.emit('connect');
            if (this._socket._pinger) clearTimeout(this._socket._pinger);
            this._socket._pinger = setTimeout(() => this._socket._ping(), 1000);
            return callback();
        }

        // Some 3.5 devices refuse the state query until their data-points are
        // refreshed. Without a first state the accessory never registers its
        // HomeKit handlers, so ask for the data-points; the device reports them in
        // a regular status push.
        if ((cmd === 10 || cmd === 16) && payload.toString('utf8') === 'json obj data unvalid') {
            this.log.debug(`${this.context.name} (${this.context.version}) didn't respond with its current state.`);
            this._refreshConfiguredDataPoints();
            return callback();
        }

        switch (cmd) {
            case 8:
            case 10:
            case 16:
                if (parsedPayload && parsedPayload.dps) {
                    this._handleDps(parsedPayload);
                } else {
                    this.log.debug(`Malformed message from ${this.context.name} with command ${cmd}:`, describePayload(payload));
                }
                break;
            default:
                this.log.debug(`Odd message from ${this.context.name} with command ${cmd}:`, describePayload(payload));
        }

        callback();
    }

    update(o) {
        const dps = {};
        let hasDataPoint = false;
        o && Object.keys(o).forEach(key => {
            if (!isNaN(key)) {
                dps['' + key] = o[key];
                hasDataPoint = true;
            }
        });

        if (this.context.fake) {
            if (hasDataPoint) this._fakeUpdate(dps);
            return true;
        }

        let result = false;
        if (hasDataPoint) {
            const t = (Date.now() / 1000).toFixed(0);
            const payload = {
                devId: this.context.id,
                uid: '',
                t,
                dps
            };
            const data = this._protocolVersion >= 3.4
                ? {
                    data: {
                        ...payload,
                        ctype: 0,
                        t: undefined
                    },
                    protocol: 5,
                    t
                }
                : payload;
            const group = this.context.lanGroup;
            result = this._send({
                data: group ? {cid: group.cid, ctype: 2, dps, mbid: group.mbid} : data,
                cmd: group || this._protocolVersion >= 3.4 ? 13 : 7
            });
            // A non-true result here is the socket reporting backpressure (or a
            // closed connection), not necessarily a dropped command; callers that
            // care already check the boolean. Keep it as a debug breadcrumb.
            if (result !== true) this.log.debug(`${this.context.name}: socket write returned ${JSON.stringify(result)}.`);
            if (this.context.sendEmptyUpdate && !this.context.lanGroup) {
                this._send({cmd: this._protocolVersion >= 3.4 ? 13 : 7});
            }
        } else {
            result = this._send({
                data: {
                    gwId: this.context.id,
                    devId: this.context.id
                },
                cmd: this._protocolVersion >= 3.4 ? 16 : 10
            });
        }

        return result;
    }

    // Gateway sub-devices (Bluetooth mesh, Zigbee) have no LAN connection of
    // their own: the gateway relays them, addressed by their node id ("cid").
    // Envelopes follow tinytuya's: 3.3 puts cid beside dps on commands 7/10,
    // 3.4+ wraps it in a protocol 5 `data` block on commands 13/16.
    updateSubDevice(cid, o) {
        const dps = {};
        o && Object.keys(o).forEach(key => {
            if (!isNaN(key)) dps['' + key] = o[key];
        });
        if (!Object.keys(dps).length) return false;

        const t = Math.floor(Date.now() / 1000);
        if (this._protocolVersion >= 3.4) {
            return this._send({cmd: 13, data: {protocol: 5, t, data: {cid, ctype: 0, dps}}});
        }
        return this._send({cmd: 7, data: {t, cid, dps}});
    }

    querySubDevice(cid) {
        if (this._protocolVersion >= 3.4) return this._send({cmd: 16, data: {cid}});
        return this._send({cmd: 10, data: {t: Math.floor(Date.now() / 1000), cid}});
    }

    // On a Galaxy Link device, ctype 2 addresses the light group, not a sub-device.
    _isSubDeviceReport(data) {
        return !!(this.context.isGateway && data.cid && !(this.context.lanGroup && data.ctype === 2));
    }

    _handleDps(data) {
        if (this._isSubDeviceReport(data)) {
            this.emit('subdevice-change', String(data.cid), data.dps);
            return;
        }
        this._change(data.dps);
    }

    _refreshConfiguredDataPoints() {
        const dpId = Object.keys(this.context)
            .filter(option => /^dp([A-Z]|$)/.test(option))
            .map(option => Number(this.context[option]))
            .filter(id => Number.isInteger(id) && id > 0);

        if (dpId.length) this._send({cmd: 18, data: {dpId: [...new Set(dpId)]}}); // CommandType.UPDATEDPS
    }

    _change(data) {
        if (!isNonEmptyPlainObject(data)) return;
        this.emit('report', data);

        const changes = {};
        Object.keys(data).forEach(key => {
            if (data[key] !== this.state[key]) {
                changes[key] = data[key];
            }
        });

        if (isNonEmptyPlainObject(changes)) {
            this.state = {...this.state, ...data};
            this.emit('change', changes, this.state);
        }
    }

    _send(o) {
        if (this.context.fake) return;
        if (this._invalidKey || this._invalidLanGroup) return false;
        if (!this.connected) return false;

        if (this._protocolVersion < 3.2) return this._send_3_1(o);
        if (this._protocolVersion < 3.4) return this._send_3_3(o);
        if (this._protocolVersion < 3.5) return this._send_3_4(o);
        return this._send_3_5(o);
    }

    _send_3_1(o) {
        const {cmd, data} = {...o};

        let msg = '';

        //data
        if (data) {
            switch (cmd) {
                case 7: {
                    const cipher = crypto.createCipheriv('aes-128-ecb', this.context.key, '');
                    let encrypted = cipher.update(JSON.stringify(data), 'utf8', 'base64');
                    encrypted += cipher.final('base64');

                    const hash = crypto.createHash('md5').update(`data=${encrypted}||lpv=${this.context.version}||${this.context.key}`, 'utf8').digest('hex').substr(8, 16);

                    msg = this.context.version + hash + encrypted;
                    break;
                }

                case 10:
                    msg = JSON.stringify(data);
                    break;

            }
        }

        const payload = Buffer.from(msg);
        const prefix = Buffer.from('000055aa00000000000000' + cmd.toString(16).padStart(2, '0'), 'hex');
        const suffix = Buffer.concat([payload, Buffer.from('000000000000aa55', 'hex')]);

        const len = Buffer.allocUnsafe(4);
        len.writeInt32BE(suffix.length, 0);

        return this._socket.write(Buffer.concat([prefix, len, suffix]));
    }

    _send_3_3(o) {
        const {cmd, data} = {...o};

        // If sending empty dp-update command, we should not increment the sequence
        if (cmd !== 7 || data) this._sendCounter++;

        const hex = [
            '000055aa', //header
            this._sendCounter.toString(16).padStart(8, '0'), //sequence
            cmd.toString(16).padStart(8, '0'), //command
            '00000000' //size
        ];
        //version ("3.x" + 12 null bytes, e.g. '332e33...' for 3.3)
        if (cmd === 7 && !data) hex.push('00000000');
        else if (cmd !== 9 && cmd !== 10) hex.push(Buffer.concat([Buffer.from(this.context.version), Buffer.alloc(12)]).toString('hex'));
        //data
        if (data) {
            const cipher = crypto.createCipheriv('aes-128-ecb', this.context.key, '');
            let encrypted = cipher.update(Buffer.from(JSON.stringify(data)), 'utf8', 'hex');
            encrypted += cipher.final('hex');
            hex.push(encrypted);
        }
        //crc32
        hex.push('00000000');
        //tail
        hex.push('0000aa55');

        const payload = Buffer.from(hex.join(''), 'hex');
        //length
        payload.writeUInt32BE(payload.length - 16, 12);
        //crc
        payload.writeInt32BE(getCRC32(payload.slice(0, payload.length - 8)), payload.length - 8);

        return this._socket.write(payload);
    }

    _send_3_4(o) {
        let {cmd, data} = {...o};

        //data
        if (!data) {
            data = Buffer.allocUnsafe(0);
        }
        if (!(data instanceof Buffer)) {
            if (typeof data !== 'string') {
                data = JSON.stringify(data);
            }

            data = Buffer.from(data);
        }

        if (cmd !== 10 &&
          cmd !== 9 &&
          cmd !== 16 &&
          cmd !== 3 &&
          cmd !== 5 &&
          cmd !== 18) {
            // Add version header (the version the device reported, e.g. '3.4')
            // check this: mqc_very_pcmcd_mcd(int a1, unsigned int a2)
            const buffer = Buffer.alloc(data.length + 15);
            Buffer.from(this.context.version).copy(buffer, 0);
            data.copy(buffer, 15);
            data = buffer;
        }

        const padding=0x10 - (data.length & 0xf);
        let buf34 = Buffer.alloc((data.length + padding), padding);
        data.copy(buf34);
        data = buf34
        const encrypted = encrypt34(data, this.session_key ?? this.context.key)

        const encryptedBuffer = Buffer.from(encrypted);
        // Allocate buffer with room for payload + 24 bytes for
        // prefix, sequence, command, length, crc, and suffix
        const buffer = Buffer.alloc(encryptedBuffer.length + 52);
        // Add prefix, command, and length
        buffer.writeUInt32BE(0x000055AA, 0);
        buffer.writeUInt32BE(cmd, 8);
        buffer.writeUInt32BE(encryptedBuffer.length + 0x24, 12);

        // If sending empty dp-update command, we should not increment the sequence
        if ((cmd !== 7 && cmd !== 13) || data) {
            this._sendCounter++;
            buffer.writeUInt32BE(this._sendCounter, 4);
        }

        // Add payload, crc, and suffix
        encryptedBuffer.copy(buffer, 16);
        const calculatedCrc = hmac(buffer.slice(0, encryptedBuffer.length + 16), this.session_key ?? this.context.key);// & 0xFFFFFFFF;
        calculatedCrc.copy(buffer, encryptedBuffer.length + 16);
        buffer.writeUInt32BE(0x0000AA55, encryptedBuffer.length + 48);

        return this._socket.write(buffer);
    }

    /*
     * 3.5+ Protocol send (0x6699 frames, AES-128-GCM). Also used for any newer version
     * a device may report (e.g. 3.6) until a format change is documented.
     */
    _send_3_5(o) {
        let {cmd, data} = {...o};
        // data processing similar to 3.4
        if (!data) data = Buffer.allocUnsafe(0);
        if (!(data instanceof Buffer)) {
            if (typeof data !== 'string') data = JSON.stringify(data);
            data = Buffer.from(data);
        }

        if (cmd !== 10 && cmd !== 9 && cmd !== 16 && cmd !== 3 && cmd !== 5 && cmd !== 18) {
            // Version header uses the version the device reported (3.5, or newer like 3.6)
            const buffer = Buffer.alloc(data.length + 15);
            Buffer.from(this.context.version).copy(buffer, 0);
            data.copy(buffer, 15);
            data = buffer;
        }

        const iv = crypto.randomBytes(12);

        // Increment sequence counter unless empty dp-update
        if ((cmd !== 7 && cmd !== 13) || data.length) this._sendCounter++;

        const unknownBuf = Buffer.alloc(2); // always 0x0000
        const seqBuf = Buffer.alloc(4);
        seqBuf.writeUInt32BE(this._sendCounter, 0);
        const cmdBuf = Buffer.alloc(4);
        cmdBuf.writeUInt32BE(cmd, 0);
        const lenField = 12 + data.length + 16; // iv + payload + tag
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(lenField, 0);

        const aad = Buffer.concat([unknownBuf, seqBuf, cmdBuf, lenBuf]);

        const key = this.session_key ?? this.context.key;
        const cipher = crypto.createCipheriv('aes-128-gcm', key, iv);
        cipher.setAAD(aad);
        const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
        const tag = cipher.getAuthTag();

        const prefixBuf = Buffer.from('00006699', 'hex');
        const footerBuf = Buffer.from('00009966', 'hex');

        const packet = Buffer.concat([
            prefixBuf,
            unknownBuf,
            seqBuf,
            cmdBuf,
            lenBuf,
            iv,
            encrypted,
            tag,
            footerBuf
        ]);

        return this._socket.write(packet);
    }

    _fakeUpdate(dps) {
        this.log.debug('Fake update:', describeDps(dps));
        Object.keys(dps).forEach(dp => {
            this.state[dp] = dps[dp];
        });
        setTimeout(() => {
            this.emit('report', dps);
            this.emit('change', dps, this.state);
        }, 1000);
    }
}

/* ------------------ Helper utilities ------------------- */
const encrypt34 = (data, encryptKey) => {
    const cipher = crypto.createCipheriv('aes-128-ecb', encryptKey, null);
    cipher.setAutoPadding(false);
    let encrypted = cipher.update(data);
    cipher.final();
    return encrypted;
};

// 3.5 encryption helper (AES‑128‑GCM). Returns ciphertext buffer.
const encrypt35 = (data, encryptKey, iv) => {
    const cipher = crypto.createCipheriv('aes-128-gcm', encryptKey, iv);
    cipher.setAAD(Buffer.alloc(0));
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
    /* auth tag is cipher.getAuthTag() but not required here */
    return encrypted;
};

const hmac = (data, hmacKey) => {
    return crypto.createHmac('sha256', hmacKey).update(data, 'utf8').digest();
};

// Payloads of protocol 3.2+ may start with a 15-byte version header: "3.x" followed by
// 12 bytes. Match any "3.<digit>" so replies still parse when the device answers with a
// different minor version than the one we connected with.
const hasVersionHeader = buf =>
    buf.length >= 15 && buf[0] === 0x33 && buf[1] === 0x2e && buf[2] >= 0x30 && buf[2] <= 0x39;

const xorBuffers = (a, b) => {
    const len = Math.min(a.length, b.length);
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i++) out[i] = a[i] ^ b[i];
    return out;
};

const crc32LookupTable = [];
(() => {
    for (let i = 0; i < 256; i++) {
        let crc = i;
        for (let j = 8; j > 0; j--) crc = (crc & 1) ? (crc >>> 1) ^ 3988292384 : crc >>> 1;
        crc32LookupTable.push(crc);
    }
})();

const getCRC32 = buffer => {
    let crc = 0xffffffff;
    for (let i = 0, len = buffer.length; i < len; i++) crc = crc32LookupTable[buffer[i] ^ (crc & 0xff)] ^ (crc >>> 8);
    return ~crc;
};

module.exports = TuyaAccessory;
