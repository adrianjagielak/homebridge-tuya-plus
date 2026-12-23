# Gateway sub-devices (Bluetooth mesh, Zigbee)

Some Tuya devices never join your Wi-Fi: Bluetooth mesh bulbs, Zigbee sensors and switches, and other sub-devices that talk to a **gateway** (hub) instead. They don't have a local key or an IP address of their own, but the gateway does, and it relays them over the LAN. The plugin can control them through the gateway, without the cloud.

## What you need

- The **gateway's** Tuya ID and local key, found the same way as for any other device ([Get local keys](Get-Local-Keys-for-Your-Devices.md)).
- Each **sub-device's** Tuya ID and **node ID** (also called CID). The node ID is a short hex string such as `01290e105e`. You can find it:
  - On the Tuya IoT Platform: **API Explorer → Device Management → Query Sub-Devices** (`GET /v1.0/devices/{gateway_id}/sub-devices`) lists every sub-device with its `node_id`.
  - In the `devices.json` written by `python -m tinytuya wizard`, as `node_id`.

## Configuration

List the gateway under the top-level `gateways`, then add each sub-device under `devices` as usual, with the gateway's ID in `gatewayId` and its node ID in `cid`. Sub-devices don't take a `key`.

```json5
{
    "platform": "TuyaLan",
    "gateways": [
        {
            "name": "Hub",                     // used in the log only
            "id": "bfd5ad19468c4c6af2xxxx",
            "key": "0123456789abcdef"
            // "ip" and "version" only if the gateway can't be discovered;
            // "forceVersion" only if its detected version misbehaves
        }
    ],
    "devices": [
        {
            "name": "Dining Light",
            "type": "TWLight",
            "id": "bf460895daf2372dd7xxxx",    // the sub-device's own Tuya ID
            "gatewayId": "bfd5ad19468c4c6af2xxxx",
            "cid": "01290e105e",
            "dpPower": 20,
            "dpBrightness": 22,
            "dpColorTemperature": 23,
            "scaleBrightness": 1000,
            "scaleWhiteColor": 1000
        }
    ]
}
```

Every device type works as a sub-device; pick the one that matches it and set its data points as for any other device.

The gateway itself doesn't appear in HomeKit. If it has functions of its own that you want there (a siren or a night light, for example), add it under `devices` as well, with its own `type`, `id` and `key`. Both entries share one connection.

## How it works

- The gateway is discovered on the LAN like any other device, and the plugin keeps **one connection** to it for all of its sub-devices (Tuya devices accept a single local connection).
- On every (re)connect the plugin asks the gateway for each sub-device's state, and then follows the gateway's status reports.
- With a [Tuya Cloud](Tuya-Cloud-Setup.md) block configured, a sub-device falls back to the cloud (by its own Tuya ID) while the gateway can't be reached, exactly like a Wi-Fi device.
- The accessory is identified by the sub-device's Tuya ID, so moving an existing cloud-only entry onto a gateway keeps it in HomeKit.

## Limitations

- **Verified hardware:** a Tuya multi-mode gateway (PRO X2P) on protocol 3.3 with Bluetooth mesh tunable-white lights. The 3.4 and 3.5 envelopes follow [tinytuya](https://github.com/jasonacox/tinytuya) but haven't been tested on hardware yet; reports are welcome.
- **Offline sub-devices:** the gateway answers with the last state it knew, so a sub-device that's powered off can still look reachable in HomeKit, and commands to it are silently lost.
- Battery-powered sub-devices report only when they wake up.
