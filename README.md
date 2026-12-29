<p align="center">
  <img src="https://raw.githubusercontent.com/adrianjagielak/homebridge-tuya-plus/main/assets/Tuya-Plugin-Branding.png" height="100" alt="Homebridge Tuya Plus">
</p>

<h1 align="center">homebridge-tuya-plus</h1>

<p align="center">
  <b>Local control of Tuya smart-home devices in Apple Home.</b><br>
  Fast, private, and still working when the internet isn't.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/homebridge-tuya-plus"><img src="https://img.shields.io/npm/v/homebridge-tuya-plus?label=npm" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/homebridge-tuya-plus"><img src="https://img.shields.io/npm/dm/homebridge-tuya-plus" alt="npm downloads"></a>
  <a href="https://github.com/adrianjagielak/homebridge-tuya-plus/actions/workflows/test.yml"><img src="https://img.shields.io/github/actions/workflow/status/adrianjagielak/homebridge-tuya-plus/test.yml?branch=main&amp;label=tests" alt="Test status"></a>
  <a href="https://homebridge.io"><img src="https://img.shields.io/badge/homebridge-v1.8%2B%20%7C%20v2-491F59?logo=homebridge&amp;logoColor=white" alt="Homebridge v1.8+ and v2"></a>
  <a href="https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/homebridge-tuya-plus" alt="MIT license"></a>
</p>

homebridge-tuya-plus is a community-maintained [Homebridge](https://homebridge.io) plugin that brings Tuya-based devices into HomeKit: the plugs, bulbs, switches and appliances sold under many brands that work with the **Tuya Smart** or **Smart Life** app. It talks to them directly over your local network with Tuya's LAN protocol, so commands don't need a round trip through the cloud. For the few devices that can't be reached locally, an optional Tuya Cloud fallback fills the gap.

It continues the original [homebridge-tuya](https://github.com/iRayanKhan/homebridge-tuya), with many more device types, support for newer Tuya protocols and ongoing fixes.

## Highlights

- **Local first.** Configured devices are found on your network automatically (no fixed IPs needed) and controlled over Tuya's LAN protocol, versions 3.1 to 3.5. Devices that report a newer version run on the 3.5 stack.
- **30+ device types:** lights with Adaptive Lighting, plugs and power strips, switches, dimmers, fans, air conditioners, heaters, purifiers, dehumidifiers, blinds, garage doors and gates, irrigation controllers, valves and sensors.
- **Adjustable per device.** Every type ships with sensible defaults, and you can remap its data points for firmware that does things differently.
- **Optional cloud fallback.** Add Tuya Cloud credentials and any device the LAN can't reach falls back to the cloud, including battery-powered devices that never appear on the LAN and sensors behind a gateway.
- **Energy monitoring** for plugs that report voltage, current and power, shown in apps such as Eve.
- **Group control.** One HomeKit light can drive a whole Galaxy Link light group over the LAN.
- **Gateway sub-devices.** Bluetooth mesh and Zigbee devices behind a Tuya gateway are controlled locally through the gateway's connection.
- **Configured in the Homebridge UI,** with a settings form for almost every device type and option.
- Runs on **Homebridge 1.8+ and 2.x** with Node.js 20, 22, 24 or 26.

## Contents

- [Supported devices](#supported-devices)
- [Getting started](#getting-started)
  - [Switching from homebridge-tuya](#switching-from-homebridge-tuya)
- [Configuration](#configuration)
  - [Data points (DPs)](#data-points-dps)
- [Tuya Cloud fallback](#tuya-cloud-fallback)
- [Galaxy Link LAN groups](#galaxy-link-lan-groups)
- [Gateway sub-devices](#gateway-sub-devices)
- [Troubleshooting](#troubleshooting)
- [Updates and test builds](#updates-and-test-builds)
- [Contributing](#contributing)
- [Credits](#credits)

## Supported devices

Choose the `type` that matches your device. Each type links to its options and examples in the [device type reference](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md). Type names are case-insensitive.

**Lighting**

| Device | `type` | In HomeKit |
| --- | --- | --- |
| On/off bulb or light socket | [`SimpleLight`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md) | On/off |
| Tunable-white bulb | [`TWLight`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#tunable-white-light-bulbs) | Brightness, colour temperature, Adaptive Lighting; optional night light |
| Colour and white bulb or strip | [`RGBTWLight`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#white-and-color-light-bulbs) | Colour, brightness, colour temperature, Adaptive Lighting; optional night light |
| Dimmer | [`SimpleDimmer`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#simple-dimmers--wled-dimmers) | On/off and brightness |
| Dimmer with brightness on DP 3 | [`SimpleDimmer2`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#simple-dimmers--wled-dimmers) | On/off and brightness; same as `SimpleDimmer` with `"dpBrightness": 3` |
| Dimmer that powers a WLED strip | [`WledDimmer`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#simple-dimmers--wled-dimmers) | Brightness synced to WLED; WLED effect switches |
| Multi-gang light switch | [`CustomMultiLight`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#multi-channel-light-switches) | One light per channel |
| Multi-gang light switch with a separate accessory per gang | [`MultiLight`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#multi-gang-light-switches-with-separate-accessories) | One accessory per gang, each with its own room |

**Plugs, power strips and switches**

| Device | `type` | In HomeKit |
| --- | --- | --- |
| Smart plug, or a power strip switched as one | [`Outlet`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#outlets) | On/off; optional energy readings |
| Power strip with individually switched outlets | [`MultiOutlet`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#smart-power-strips) | One outlet per socket or USB port |
| Power strip with non-sequential data points | [`CustomMultiOutlet`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#non-sequential-power-strips) | Named outlets mapped to data points |
| Plug with a colour light | [`RGBTWOutlet`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#outlets-with-white-and-color-lights) | Outlet plus colour light; optional energy readings |
| Wall switch, one or more gangs | [`Switch`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#switch) | One switch per gang |

HomeKit puts all channels of a multi-gang switch or power strip in the same room. To give each one its own room, set [`separateAccessories`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#separate-accessories-for-each-gang).

**Climate and air**

| Device | `type` | In HomeKit |
| --- | --- | --- |
| Air conditioner | [`AirConditioner`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#air-conditioners) | Heat, cool and auto modes, target temperature, fan speed, swing, child lock |
| Any air conditioner with an IR remote, through a Tuya IR blaster | [`IRAirConditioner`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/IR-Air-Conditioners.md) | Power, the cool/heat/auto, fan-only and dry modes, target temperature and fan speed, from codes learned from the remote; the blaster's temperature and humidity |
| Heat convector or panel heater | [`Convector`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#heat-convectors) | Target temperature, low/high heat level, child lock; fan heaters can add more levels, Cool and Auto modes and oscillation |
| Heater with a thermostat only | [`SimpleHeater`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#simple-heaters) | On/off, target and current temperature |
| Fan regulator; ceiling, standing or tower fan | [`Fan`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#smart-fan-regulators-and-accessories) | Speed, direction, oscillation on one or two axes |
| Ceiling fan with a light | [`FanLight`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#smart-fan-with-light) | Fan speed and direction; light with brightness and colour temperature |
| Air purifier | [`AirPurifier`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#air-purifiers) | Speed, auto mode, child lock; optional air-quality sensor |
| Dehumidifier | [`Dehumidifier`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#dehumidifiers) | Target humidity, fan speed, room humidity and temperature, child lock |
| Aroma diffuser or humidifier | [`OilDiffuser`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#oil-diffusers--humidifiers) | Mist level; optional colour light |

**Blinds, garage doors and gates**

| Device | `type` | In HomeKit |
| --- | --- | --- |
| Blinds or curtain switch that doesn't report its position | [`SimpleBlinds`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#simple-blinds) | Position estimated from travel time |
| Blinds that report their position | [`PercentBlinds`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#percent-control-blinds) | Exact position; optional opening/closing state |
| Vertical blinds with tilt | [`VerticalBlindsWithTilt`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#vertical-blinds-with-tilt) | Open/close and slat tilt |
| Garage door opener | [`GarageDoor`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#garage-doors) | Open/close with status; presets for Kogan, Wofea and Daspi |
| Gate or door controller with open, stop and close | [`SimpleGarageDoor`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#simple-garage-doors) | Open/close that stops the gate before closing; optional partial-open and Force Open/Close switches |

**Water**

| Device | `type` | In HomeKit |
| --- | --- | --- |
| Multi-zone irrigation controller | [`IrrigationSystem`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#irrigation-systems--sprinklers) | A valve per zone with its own timer, battery, rain sensor; works over the cloud for battery-powered timers |
| Single valve, sprinkler or faucet | [`watervalve`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#water-valves--single-sprinklers) | Valve with an optional run timer |

**Sensors**

| Device | `type` | In HomeKit |
| --- | --- | --- |
| Presence sensor (ZY-M100) | [`OccupancySensor`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Occupancy-Sensors.md) | Occupancy and light level |
| Door or window contact sensor | [`ContactSensor`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Cloud-Sensors.md) | Open/closed and battery |
| Smoke detector | [`SmokeSensor`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Cloud-Sensors.md) | Smoke alarm and battery |
| Water leak or gas detector | [`LeakSensor`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Cloud-Sensors.md) | Leak alarm and battery |
| Wi-Fi IR blaster with a temperature and humidity sensor (S06, S09) | [`IRBlaster`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/IR-Blasters.md) | Temperature and humidity |

Contact, smoke and leak sensors also work through the [Tuya Cloud fallback](#tuya-cloud-fallback), which covers sensors behind a gateway (such as Zigbee sensors).

**Device not listed?** Most Tuya devices differ only in their data points, so pick the closest type and adjust it (see [Data points](#data-points-dps)). The [community device configs](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/User-documented-device-config.md) collect setups other users have confirmed. If nothing fits, [open a New Device issue](https://github.com/adrianjagielak/homebridge-tuya-plus/issues/new?template=new-device.md).

## Getting started

### Requirements

- Homebridge 1.8 or newer (2.x included) on Node.js 20.18+, 22.10+, 24 or 26.
- Homebridge on the same network as your devices. Discovery listens for the devices' UDP broadcasts on ports 6666, 6667 and 7000, which don't cross subnets or VLANs. In Docker, use host networking. Devices that can't be discovered can still be reached by IP.
- Each device's **ID** and **local key** (see step 2).

### 1. Install the plugin

In the [Homebridge UI](https://github.com/homebridge/homebridge-config-ui-x), open **Plugins**, search for `homebridge-tuya-plus` and install it. Running it as a child bridge is recommended: the plugin then runs in its own process, so a problem with it can't take your other plugins down.

From a terminal, `sudo hb-service add homebridge-tuya-plus` does the same on the official Homebridge images and packages, or `npm install -g homebridge-tuya-plus` on a global npm install of Homebridge.

### 2. Get each device's ID and local key

The plugin needs two values for every device: its **device ID** and its **local key**, the secret the device uses to encrypt its LAN traffic. The Tuya apps don't show the local key, but a free Tuya IoT Platform developer account does. Follow [Get local keys for your devices](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Get-Local-Keys-for-Your-Devices.md).

> **Note:** A device gets a new local key every time it's removed and added again in the Tuya Smart or Smart Life app. If a device stops responding after you re-pair it, fetch its key again.

### 3. Add your devices

Open the plugin's settings in the Homebridge UI, add a device, choose its type, and fill in its name, ID and key. Or add the platform to `config.json` yourself, with one entry per device in `devices`:

```json
{
  "platforms": [
    {
      "platform": "TuyaLan",
      "devices": [
        {
          "name": "Hallway Light",
          "type": "SimpleLight",
          "id": "032000123456789abcde",
          "key": "0123456789abcdef"
        }
      ]
    }
  ]
}
```

Restart Homebridge, or just the plugin's child bridge. The plugin finds each device on the network, usually within seconds. If you run the plugin on a new child bridge, add that bridge to the Home app with the QR code the Homebridge UI shows for it.

If a control doesn't work as expected, the device probably uses different data points from the type's defaults: see [Data points](#data-points-dps).

### Switching from homebridge-tuya

This plugin keeps homebridge-tuya's `TuyaLan` platform, its device types and the way it identifies accessories, so an existing config works as it is. Back up Homebridge, uninstall `homebridge-tuya` (two plugins can't both provide `TuyaLan`), then install this plugin and restart. Keep it on the same bridge as before, and HomeKit should recognise the accessories it already knows, with their rooms and automations.

Coming from `homebridge-tuya-community`? The same steps apply. If you use its multi-gang light types, read [how to keep those lights](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md#coming-from-homebridge-tuya-community) before you start Homebridge with this plugin.

## Configuration

Everything lives in one `TuyaLan` platform block. The Homebridge UI's settings form covers nearly all of it; the tables below are a reference for editing `config.json` directly.

### Platform options

| Option | Description |
| --- | --- |
| `platform` | **Required.** Always `TuyaLan`. |
| `name` | The plugin's name in the Homebridge log. Default: `Tuya LAN`. |
| `discoverTimeout` | How long, in milliseconds, to look for a device on the network before connecting to its configured `ip` instead. Default: `60000`. |
| `cloud` | Optional Tuya Cloud credentials. See [Tuya Cloud fallback](#tuya-cloud-fallback). |
| `devices` | **Required.** Your devices, one object each. |

### Device options

These options apply to every device type:

| Option | Description |
| --- | --- |
| `name` | **Required.** The accessory's name in HomeKit. You can rename it in the Home app too. |
| `type` | **Required.** One of the [supported types](#supported-devices). |
| `id` | **Required.** The Tuya device ID. |
| `key` | The local key. Required for LAN control; leave it out for a device that should only use the [cloud](#tuya-cloud-fallback). |
| `ip` | The device's IP address. Only needed when discovery can't find the device, for example on another subnet or VLAN, or in Docker without host networking. Give the device a fixed address in your router first. |
| `version` | Tuya protocol version (`3.1` to `3.5`) for a device reached through `ip`. Detected automatically when the device is discovered; an undiscovered device without it is assumed to use `3.5`. |
| `forceVersion` | Uses this protocol version even if the device advertises another. Only for devices that misbehave with their detected version. |
| `manufacturer`, `model` | Shown in the accessory's details in the Home app. |
| `serialNumber` | Serial number shown in the Home app, at least 2 characters. Default: the end of the device's `id`. |
| `firmwareVersion` | Firmware version shown in the Home app, as a version number like `"1.2.3"`. It's only a label: the plugin doesn't read the real version from the device. |

All other options are specific to a type, such as data-point overrides, speed counts or temperature ranges. The [device type reference](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md) documents each one with its default.

> **Note:** HomeKit tells accessories apart by their `id`, and by their category, which depends on the `type`. Changing a device's `id`, or switching it to a type in a different category (for example from `Outlet` to `SimpleLight`), adds it to HomeKit as a new accessory, so you'll need to set up its room, scenes and automations again.

### Data points (DPs)

A Tuya device exposes each of its functions as a numbered **data point** (DP): DP `1` might be power, DP `2` brightness, and so on. Each type assumes the most common layout, but manufacturers differ, which is why most type options are DP overrides such as `dpPower` or `dpBrightness`. When a device shows up in HomeKit but a control does nothing or shows the wrong value, a DP mismatch is the usual cause.

There are two ways to find your device's data points:

- **In the Homebridge log.** Turn on Homebridge debug mode and restart. When a device connects, the plugin logs its full state, for example `Desk Lamp: initial state (lan) → {"20":true,"21":"white","22":1000,"23":500}`. Operate the device from the Tuya app and watch which DP changes. Text that could be private, such as a picture link or a door code, is logged as `[hidden, 88 characters]`.
- **On the Tuya IoT Platform.** In the cloud project you used to get the local key, open **API Explorer** and run **Query Things Data Model** (under IoT Core → Device Control) for the device. It lists every DP with its ID, code, type and allowed values.

Then override the defaults in the device's entry. Many bulbs, for example, use DPs 20 to 23 and a 0–1000 scale:

```json
{
  "name": "Desk Lamp",
  "type": "TWLight",
  "id": "032000123456789abcde",
  "key": "0123456789abcdef",
  "dpPower": 20,
  "dpBrightness": 22,
  "dpColorTemperature": 23,
  "scaleBrightness": 1000,
  "scaleWhiteColor": 1000
}
```

## Tuya Cloud fallback

Some devices can't be reached on the LAN at all: mostly battery-powered "sleepy" devices, such as irrigation timers, which only ever talk to Tuya's cloud, and sensors behind a gateway. Others drop off the LAN now and then and show **No Response**. For both, add your Tuya Cloud credentials in a top-level `cloud` block:

```json
{
  "platform": "TuyaLan",
  "cloud": {
    "accessId": "your-access-id",
    "accessKey": "your-access-secret",
    "region": "us",
    "username": "you@example.com",
    "password": "your-app-password",
    "countryCode": "1",
    "schema": "smartlife"
  },
  "devices": []
}
```

- `accessId` and `accessKey` are your cloud project's Access ID and Access Secret.
- `region` is the data center of your app account: `us` (the default), `us-e`, `eu`, `eu-w`, `cn`, `in` or `sg`.
- `username`, `password`, `countryCode` (your phone country code) and `schema` (`tuyaSmart` or `smartlife`, whichever app you use) are your app login, used by **Smart Home** projects. Leave them out for a **Custom** project.

With the block in place, the plugin keeps a single cloud session in the background:

- Every device still uses the LAN first. When the LAN can't reach a device, its commands and updates go through the cloud, and it moves back to the LAN once it's reachable again.
- A device configured without a `key` uses only the cloud.
- It's entirely opt-in. Without a `cloud` block nothing cloud-related runs, and existing configs need no changes.
- Data points can be given as numeric IDs or as cloud codes such as `switch_1`; the plugin translates between the two.

You'll need a free cloud project on the Tuya IoT Platform, linked to your app account. The [Tuya Cloud setup guide](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Tuya-Cloud-Setup.md) walks through it, and explains how to keep the free API subscription from expiring. Keep `accessKey` and `password` private, and remove them from any config you share.

## Galaxy Link LAN groups

A light can also control a Tuya **Galaxy Link** group through the group's Wi-Fi member, so one HomeKit light drives the whole group locally. You add a `lanGroup` block with the group's `cid` and `mbid` to the light's existing entry. The plugin includes a finder that reads both from a packet capture of the Tuya app switching the group:

```sh
npx -p homebridge-tuya-plus tuya-lan-group-find --device "Living Room Downlights" tuya-group.pcap
```

Groups need a light that uses Tuya protocol 3.3; on/off has been verified on ALUSSO fittings. Group lights stay on the LAN and never use the cloud fallback, since a cloud command would reach only the Wi-Fi member. See [Galaxy Link LAN groups](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Galaxy-Link-LAN-Groups.md) for the capture steps, configuration, limitations and how to revert.

## Gateway sub-devices

Bluetooth mesh and Zigbee devices have no LAN connection of their own, but their gateway does. List the gateway under a top-level `gateways` block with its ID and local key, then give each sub-device the gateway's ID as `gatewayId` and its node ID as `cid`, in place of a `key`:

```json
{
  "platform": "TuyaLan",
  "gateways": [{"name": "Hub", "id": "bfd5ad19468c4c6af2xxxx", "key": "0123456789abcdef"}],
  "devices": [
    {"name": "Dining Light", "type": "TWLight", "id": "bf460895daf2372dd7xxxx", "gatewayId": "bfd5ad19468c4c6af2xxxx", "cid": "01290e105e"}
  ]
}
```

The plugin keeps one connection to the gateway for all its sub-devices, and the cloud fallback (if configured) still covers them while the gateway is unreachable. See [Gateway sub-devices](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Gateway-Sub-Devices.md) for finding node IDs, data points and limitations.

## Troubleshooting

**A device shows No Response.** Accessories show No Response until their device connects. If one never does:

- Look for `Failed to discover` followed by the device's name in the log. Homebridge and the device must be on the same subnet, because discovery relies on broadcasts; in Docker, use host networking. Otherwise set the device's `ip`, and its `version`.
- Check the local key. It changes whenever the device is re-paired in the Tuya app.
- Close other local connections. Many Tuya devices accept only one LAN connection at a time, so another Homebridge instance, a Home Assistant integration or a script talking to the device can lock the plugin out.
- Battery-powered devices that sleep never appear on the LAN. Use the [cloud fallback](#tuya-cloud-fallback).

Devices that are only reachable over the cloud also show No Response while the connection to Tuya is lost, and come back by themselves.

**A device appears, but a control does nothing or shows the wrong value.** The device uses different data points or values from the type's defaults; see [Data points](#data-points-dps). The [device type reference](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Supported-Device-Types.md) covers the usual suspects for each type, such as air conditioners' mode names (`cmdCool: "cold"`), fan speeds that must be sent as text, and brightness on a 0–1000 rather than 0–255 scale.

**`Port 6666 is in use`** (or 6667, or 7000). Another program on the same machine, often another Tuya plugin, holds a discovery port. The plugin keeps retrying; remove the other plugin, or give the affected devices an `ip` so they don't depend on discovery.

**`Discovered a device that has not been configured yet`.** A Tuya device on your network isn't in your config. This is harmless; add the device if you want it in HomeKit. With the cloud fallback set up, the message includes the device's name.

**Reporting a bug.** Turn on Homebridge debug mode, reproduce the problem, and [open a bug report](https://github.com/adrianjagielak/homebridge-tuya-plus/issues/new?template=bug_report.md) with the plugin's log lines and the device's config entry. The plugin hides keys, account details, addresses and other private values in its log, but not in your config: remove any `key`, `accessKey` and `password` values there first.

## Updates and test builds

Stable releases are published to npm as `latest`, which is what the Homebridge UI installs and updates to. Two pre-release channels let you try changes early:

| npm tag | Contains |
| --- | --- |
| `latest` | Stable releases. |
| `dev` | Every change merged into `main`. May be unstable. |
| `pr-<number>` | A test build of an open pull request, published by a maintainer so it can be tried on real devices. |

To install a channel, add its tag to the package name, for example `sudo hb-service add homebridge-tuya-plus@dev` or `homebridge-tuya-plus@pr-123`. You can also choose the version from the plugin's menu in the Homebridge UI. To go back, install `homebridge-tuya-plus@latest`.

## Contributing

Contributions are welcome, whether that's a new device type, a fix for a device that behaves differently, or a config you've confirmed works.

- **Device not supported?** [Open a New Device issue](https://github.com/adrianjagielak/homebridge-tuya-plus/issues/new?template=new-device.md) and include its data-point model from the Tuya IoT Platform (see [Data points](#data-points-dps)).
- **Have a working config?** Add it to the [community device configs](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/User-documented-device-config.md) so others with the same device can use it.
- **Writing code?** The plugin is plain Node.js (CommonJS, no build step). Each device type is a class in [`lib/`](https://github.com/adrianjagielak/homebridge-tuya-plus/tree/main/lib) registered in [`index.js`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/index.js), with its options in [`config.schema.json`](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/config.schema.json) and Jest tests in [`test/`](https://github.com/adrianjagielak/homebridge-tuya-plus/tree/main/test). [AGENTS.md](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/AGENTS.md) describes the layout, the conventions and the backwards-compatibility rules every change follows: config keys are a public API, and existing accessories must keep their HomeKit identity.

```sh
npm ci          # install dependencies
npm test        # run the Jest tests
npm run lint    # run ESLint
```

CI runs the tests and lint on every pull request. A maintainer can comment `/publish` on a pull request to release it as a [`pr-<number>` test build](#updates-and-test-builds).

## Credits

- [iRayanKhan](https://github.com/iRayanKhan), author of the original [homebridge-tuya](https://github.com/iRayanKhan/homebridge-tuya).
- [AMoo-Miki](https://github.com/AMoo-Miki), author of [homebridge-tuya-lan](https://github.com/AMoo-Miki/homebridge-tuya-lan), which homebridge-tuya was built on.
- [codetheweb](https://github.com/codetheweb), author of [TuyAPI](https://github.com/codetheweb/tuyapi), who kindly passed on the `homebridge-tuya` name.
- [0x5e](https://github.com/0x5e), whose [homebridge-tuya-platform](https://github.com/0x5e/homebridge-tuya-platform) is the source of the cloud sensor codes and battery mappings.
- [oznu](https://github.com/oznu), for the original `config.schema.json` and dependency fixes.
- mxDanger, for the plugin branding.
- Everyone who has [contributed](https://github.com/adrianjagielak/homebridge-tuya-plus/graphs/contributors) code, device configs and bug reports.

## License

[MIT](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/LICENSE)

---

More Homebridge plugins by the maintainer:

- [homebridge-futurehome](https://github.com/adrianjagielak/homebridge-futurehome) ([npm](https://npmjs.com/package/homebridge-futurehome))
- [homebridge-eqiva-swift-bridge](https://github.com/adrianjagielak/eqiva-smart-lock-bridge) ([npm](https://npmjs.com/package/homebridge-eqiva-swift-bridge))
- [homebridge-intex-plus](https://github.com/adrianjagielak/homebridge-intex-plus) ([npm](https://npmjs.com/package/homebridge-intex-plus))
- [homebridge-simple-router-status](https://github.com/adrianjagielak/homebridge-simple-router-status) ([npm](https://npmjs.com/package/homebridge-simple-router-status))
