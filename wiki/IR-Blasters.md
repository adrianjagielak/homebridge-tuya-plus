# IR blasters

Many Tuya Wi-Fi IR blasters (category `wnykq`, such as the S06 and S09 hubs) have a temperature and humidity sensor built in. The `IRBlaster` type shows it in HomeKit as a temperature sensor and a humidity sensor on one accessory, read over the LAN.

Add the blaster to the `TuyaLan` platform's `devices` list:

```json5
{
    "name": "Bedroom IR Blaster",
    "type": "IRBlaster",
    "id": "bf0123456789abcdefxxxx",
    "key": "0123456789abcdef",

    /* Optional, defaults shown */
    "dpCurrentTemperature": 101,       // temperature data point
    "currentTemperatureDivisor": 10,   // 101 reports tenths of a degree
    "dpCurrentHumidity": 102,          // humidity data point, in percent
    "noHumidity": false                // hide the humidity sensor
}
```

These are the data points on the S06 and S09. To check yours, look at the device's data points with `tuya-lan` or in the Tuya IoT Platform: a reading such as `{"101": 269, "102": 65}` means 26.9 °C and 65 %.

Until the blaster has sent a reading, HomeKit shows the sensor as No Response rather than a made-up value. Humidity is clamped to 0–100 %.

A blaster accepts a single LAN connection, so don't also run another integration (another plugin, Home Assistant, a script) against it.

## Sending IR

`lib/TuyaIr.js` holds the building blocks for device types that drive appliances through a blaster. The blaster's `ir_send` data point (`201`) takes a code as JSON:

```json
{"control": "send_ir", "head": "", "key1": "1<base64>", "type": 0, "delay": 300}
```

The base64 payload is the pulse train: little-endian 16-bit durations in microseconds, starting with a mark. `irSendCommand(pulses)` builds that value, and `pulseDistance(bytes, timing)` encodes bytes the way most air conditioner remotes do. With an encoder for a remote's protocol, the plugin can send any of that remote's commands without learning them first, and without the cloud.
