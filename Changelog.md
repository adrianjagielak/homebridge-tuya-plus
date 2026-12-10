# Changelog

All notable changes to this project will be documented in this file. This project uses [semantic versioning](https://semver.org/).

## Unreleased

* [+] **AirConditioner: support enum swing values.** On ACs whose swing data-point is an enum (e.g. `"0"`/`"1"`) rather than a boolean, HomeKit always showed swing as on and switching it did nothing. Set `swingOnValue` and `swingOffValue`, the same options the Fan type has. `dpSwingMode` is now in the settings form too. Without the new options, swing still reads and writes booleans.
* [*] **AirConditioner: accept numeric mode values.** Some ACs use numbers for their modes (e.g. `"0"` auto, `"1"` cool, `"4"` heat), which `cmdCool`, `cmdHeat` and `cmdAuto` rejected with "doesn't appear to be valid". They now accept any letters and digits, like the Convector's `cmdLow` and `cmdHigh`. Existing configs are unaffected.
* [+] **Dehumidifier: configurable data-points, word fan speeds, and live readings.** The `Dehumidifier` type now appears in the Config UI form (it existed in code but was missing from `config.schema.json`), along with its options. Each data-point can be overridden with the same `dp<Name>` options the other types use (`dpActive`, `dpHumidity`, `dpFanSpeed`, `dpChildLock`, `dpTankState`, `dpCurrentHumidity`, `dpCurrentTemperature`); the older, undocumented `dps<Name>` spelling still works. New `fanSpeedValues` (as on `AirConditioner`) supports devices whose fan speed is a word such as `"low"`/`"high"`, giving one slider stop per value. Also fixes three update bugs: the fan-speed slider was handed the whole device state instead of the fan-speed value (at startup and on every change), target-humidity changes were looked up under the literal key `'Humidity'` so they never reached HomeKit, and current humidity, temperature and the water tank were read once at startup and never updated. Existing configs keep their current data-points and numeric fan-speed mapping.
* [+] **Convector: more heat levels, Cool / Auto modes and oscillation for fan heaters.** Some wall-mounted fan heaters put several settings on one data point (e.g. `"1"`/`"2"` heat levels, `"auto"` and a fan-only `"off"`). `fanSpeedValues` spreads the heat levels over the speed slider (replacing `cmdLow`/`cmdHigh`), `coolModeValue` / `autoModeValue` expose the fan-only and automatic settings as HomeKit's Cool / Auto modes (`heatModeValue` picks the level used when going back to Heat), and `dpSwing` adds the Oscillate switch. `powerOnModeValue` picks the level the device starts in whenever it is switched on, and `swingOnPowerOn` turns oscillation back on at power on for heaters that reset it. With Cool or Auto configured, a display-only cooling threshold is exposed too, since the Home app shows no controls for those modes without one. All opt-in: existing convectors are unchanged.
* [*] **Convector: no more `Rotation Speed` warnings for levels outside `cmdLow`/`cmdHigh`.** A level the slider doesn't know (e.g. `auto`) was published as `undefined`, which Homebridge logged as a characteristic warning; it now reads as 0. The current heating state is also refreshed when the device is switched on or off outside HomeKit.
* [+] **WledDimmer: optional `ignoreBrightness` for on/off switches.** Set `"ignoreBrightness": true` together with `syncBrightnessToWled` when the Tuya device is only a power switch (no brightness data point) but HomeKit brightness should still drive WLED. The plugin never reads or writes `dpBrightness`, so it no longer forces that data point to 100% or treats it as a dimmer level. Default remains off, so existing dimmers are unchanged.
* [+] **Log device state changes.** Every data-point change, whether it came in over the LAN or the cloud, is now logged per device (`Kitchen Light: state changed (lan) → {"1":false}`), plus the initial state at startup. These lines go to `debug` by default; set `"debug": { "logStateChanges": true }` on the platform to see them at `info` without turning on the rest of the debug logging. Off by default, so existing logs are unchanged.
* [*] **Declare Node.js 26 support.** The `engines.node` range now includes `^26.0.0`, so Homebridge no longer flags the plugin as incompatible on Node 26. The test workflow now runs on Node 20, 22, 24 and 26.
* [+] **PercentBlinds: animate Opening/Closing mid-travel via an optional work-state data-point.** Many Tuya curtain/roller motors report their position (`dpPercentState`) only once travel finishes, so the Home app jumped straight to the target instead of showing "Opening…"/"Closing…". Set `"dpWorkState"` (Tuya `work_state`/`control`, usually `7`) and the accessory drives HomeKit's `PositionState` from the live direction the motor reports (`opening`/`closing`, with `open`/`up` and `close`/`down` also recognised, overridable via `opening`/`closing`), then settles to STOPPED when the position report arrives. `flipState` inverts the direction to match a flipped position range. Purely opt-in: with no `dpWorkState` the behaviour is unchanged. Also adds `PercentBlinds`, its `dpPercentControl`/`dpPercentState`/`flipState`/`dpWorkState` options, and the new work-state values to `config.schema.json` (the type existed in code but was missing from the Config UI form).
* [+] **Garage door: support DASPI "Passage" openers.** Set `"manufacturer": "Daspi"` on a `GarageDoor` device to select its data-points (`dpAction` `1`, `dpStatus` `7`, still overridable). DASPI reports state as strings on DP `7` (`full_opened`/`opening`/`open_softstop`/`full_closed`/`closing`/`close_softstop`) and takes capitalized `Open`/`Close` commands on DP `1`; the soft-stop phases map to HomeKit's Opening/Closing so the tile animates correctly mid-travel.
* [+] **Tuya Cloud is now a transparent, global fallback for every device.** What started as an experiment to reach battery-powered "sleepy" irrigation timers (which never appear on the LAN) is now a general, optional fallback: add a top-level `cloud` credentials block once and the plugin keeps a single Tuya Cloud/MQTT session alive in the background, falling back to it whenever a device can't be reached on the LAN — a flaky moment, or hardware that's never local. The plugin stays **LAN-first** (local is always tried first and preferred) and cloud remains **strictly opt-in** (nothing runs unless credentials are present).
  * **No per-device configuration.** There is one global session and no per-device cloud settings. Every device automatically uses the LAN first and the cloud as a fallback; a device with no local `key` is reached over the cloud only. Existing LAN configs (numeric data-points) keep working over the cloud — the data-point id↔code map is learned from Tuya's device shadow (`/v2.0/cloud/thing/{id}/shadow/properties`) — and if both transports fail, HomeKit shows "No Response" as before. This mirrors the official Tuya/Smart Life app (LAN when possible, cloud as a backup).
  * Realtime updates arrive over Tuya's **MQTT** message service (via the optional `mqtt` dependency, installed automatically); initial state and control use the Tuya OpenAPI. There is no polling.
  * Works with both **Custom** and **Smart Home** Cloud projects (the latter via app-account login).
  * The **IrrigationSystem** accessory no longer has any cloud-specific handling — like every other accessory it's transport-agnostic, with the LAN+cloud fallback handled underneath.
  * If your devices sometimes drop off the LAN and show "No Response", adding cloud credentials is an easy way to smooth that over. See the wiki: **[Tuya Cloud Setup](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Tuya-Cloud-Setup.md)**.
* [*] **SimpleBlinds: keep the estimated position within 0–100.** The time-based position estimate wasn't clamped, so a stale run start (e.g. the device never echoed a command because its data-point already held that value) extrapolated to positions like `286` or `147382`. HomeKit rejected them (`characteristic was supplied illegal value … exceeded maximum of 100`), and percentage control then started its timed move from that bogus position. The estimate is now bounded by the physical travel range (`minPosition`–100, so `timeToTighten` still works), and reported positions are clamped to 0–100.
* [*] **SimpleBlinds: closing an already-shut blind no longer opens it.** With `timeToTighten` set, a shut blind sits at `minPosition` (below 0), so a request for 0% (e.g. a scene or automation closing the blinds) was read as a move upward: the blind got `open`, and since 0% is an end position there was no stop timer, so it travelled all the way up. Closing now targets `minPosition`, so a shut blind just gets `stop`. Blinds without `timeToTighten` are unaffected.
* [*] **Fix realtime (MQTT) cloud updates being silently dropped** — external changes (physical buttons, the Tuya app, the device's own timers) now show up in HomeKit within a second or two. The decryptor was verifying the AES-GCM auth tag (`decipher.final()`), but Tuya's real status frames don't carry a tag that verifies against the documented AAD, so every realtime message was being thrown away. Now decrypts with `update()` only, matching the official `tuya/tuya-homebridge` and `0x5e/homebridge-tuya-platform` implementations.
* [*] **Fix cloud irrigation valves that could be turned on but not off** — the per-zone write coalescer was dropping any command that matched the last-known `device.state`. Cloud devices never optimistically advance `state` (it only moves once the realtime stream confirms the device), so an "off" issued before the "on" was echoed matched the stale "off" and was discarded — HomeKit showed the zone closed while it kept running. Queued commands are now sent as-is (callers already queue only genuine changes).
* [*] **IrrigationSystem: remove the rain sensor.** It never reported reliably on these devices, and bundling a sensor (a different HomeKit category) in the same accessory forced the Home app to fragment the sprinkler into "sub-accessories" — blocking control from the main tile and hiding the system master on/off. The accessory is now a single, clean sprinkler tile (IrrigationSystem + valves + optional battery); any leftover Contact/Leak sensor service from a previous build is removed automatically on restart. The `noRainSensor`, `rainSensorType`, `rainInverted`, `dpRain` and `rainOnValue` options are gone.
* [*] **IrrigationSystem: add the HAP Service Label service for multi-valve controllers** — an accessory that exposes a collection of same-type services (more than one `Valve`) must include a `ServiceLabel` service to anchor each valve's `ServiceLabelIndex`. It was missing, so stricter Home app clients (notably iOS) scattered the zones as separate tiles instead of nesting them under the single irrigation tile. The service is added automatically (with the Arabic-numerals namespace) whenever there is more than one valve; user-set zone names still take precedence.
* [*] **IrrigationSystem: stop the valve toggle flickering after a press** — tapping a zone briefly snapped back to the old state before settling on the new one. The `Active` getters returned the raw `device.state`, which (for cloud devices) only advances once the realtime stream echoes the write back, so a read in that window reported the pre-press value. The getters now report the value HomeKit already shows (optimistic on press, then confirmed/corrected by device-side change events); they still surface "No Response" while disconnected.
* [*] **Tuya Cloud: report real device online/offline status.** Cloud devices previously always showed as reachable. They now mirror Tuya's `online` flag (read from the device record on connect and re-checked when the realtime stream reconnects), so HomeKit shows **"No Response"** when the device is genuinely offline. If the lookup isn't permitted (the project lacks the device-management API), the device is assumed reachable so control is never blocked.
* [*] **Signal unreachable devices with `HapStatusError`.** The shared getters (`getStateAsync` / `getDividedStateAsync`, used by nearly every accessory's read handlers, plus the irrigation `Active` getter) threw a plain `Error` to make HomeKit show "No Response". Newer Homebridge logs a characteristic warning for that before falling back to a generic status; they now throw `HapStatusError(SERVICE_COMMUNICATION_FAILURE)` directly — same "No Response", no warning spam. No behaviour change for users.
* [*] **Surface write and connection failures to HomeKit, universally across device types.** Previously a command sent to an unreachable device was silently dropped while HomeKit still reported the tap as successful, and several accessories kept showing their last-known state instead of going "No Response" — the clearest example was a LAN gate that logged `skipping write, device not connected` yet still appeared online and "accepted" open/close taps. Now:
  * **Writes** to a disconnected device (or a write the device/cloud rejects) fail the HomeKit operation instead of pretending success. The shared write helpers (`setState` / `setMultiState` / `setMultiStateLegacy` and their `*Async` variants) now signal a communication failure, so accessories whose set handlers swallowed it (garage door, switches/outlets, RGB hue + saturation, blinds, vertical-tilt blinds) report it on a tap.
  * **Reads** that returned a cached/optimistic or constant value (brightness, colour, hue/saturation, blind position/state, garage-door state, valve in-use/duration, heater state, …) now report **"No Response"** when the device is unreachable — matching the read handlers that already did.
  * **Cloud** commands that fail over HTTP (a network error, or a command Tuya rejects) are surfaced too: `TuyaCloudDevice.update()` now resolves to the real command result so the write helper can await it, rather than firing and forgetting.
  * Internal/background writes (auto-shutoff timers, multi-step open/close sequences, debounced batches) stay non-fatal via dedicated non-throwing helpers (`setStateInBackground` / `setMultiStateInBackground` / `setMultiStateLegacyInBackground`), so an unreachable device can never crash Homebridge with an unhandled error.

## 2.0.1 (2021-03-25)
This update includes the following changes:

[+] Fixes [#233](https://github.com/iRayanKhan/homebridge-tuya/issues/233#issue-833662092), where tempature divisor was not applying, thanks @xortuna [#238](https://github.com/iRayanKhan/homebridge-tuya/pull/238)

[!] Note: The next release of this plugin (2.1.0) will change the config to "Tuya", instead of "TuyaLan". No change is needed 'till 2.1.0 is released.
I am in need of beta testers for 2.1.0 once the next beta goes live, please stay tuned in the homebridge discord server for an announcement. 

## 2.0.0 (2021-03-12)
This update includes the following changes:

* [+] Verified by Homebridge. [#264](https://github.com/homebridge/verified/issues/264)
* [!] Note: The next release of this plugin (2.1.0) will change the config to "Tuya", instead of "TuyaLan". No change is needed 'till 2.1.0 is released.


## 1.5.1 (2021-03-02)
This update includes the following changes:

* [+] Fix garage door accessory for Wofea devices, thanks @pelletip [#221](https://github.com/iRayanKhan/homebridge-tuya/pull/221)

* [+] Fix log prefix for the following device types: BaseAccessory, RGBTWLight, SimpleBlinds(1), SimpleBlinds2, SimpleFanLight, SimpleHeater, SimpleLight, TuyaAccessory, and ValveAccessory.

* [!] Warning: V2.0 will be released once this plugin is verified. The platform name will change from TuyaLan to just Tuya. Please be prepared once V2.0 comes out. No action is required at this time. 

## 1.5.0 (2021-02-28)
This update includes the following changes:

* Updated dependencies [#215](https://github.com/iRayanKhan/homebridge-tuya/pull/215) + [#216](https://github.com/iRayanKhan/homebridge-tuya/pull/216)
* Removed plugin prefix from Manufacturer (may have to clear cachedAccessories)
* Fix crash on launch for garage accessory "ReferenceError: dps is not defined" [#201](https://github.com/iRayanKhan/homebridge-tuya/pull/201) Thanks @longzheng
* Added dpStatus configuration for Wofea garage door [#202](https://github.com/iRayanKhan/homebridge-tuya/pull/202) Thanks @longzheng
* Allow more numbers and strings for cmdLow, and cmdHigh [#204](https://github.com/iRayanKhan/homebridge-tuya/pull/204) Thanks @fra-iesus
* Note: If you have custom logic or support for an unsupported accessory, please open a PR so it can be merged in!
* Note: Update to Homebridge v1.3.1 to fix "No Response" for TW/RGBTW Lights. 

## 1.4.0 (2021-02-14)
Happy Valentines day!
This update includes the following changes, courtesy of @davidh2075:

* CachedAccessories Displayname now sync with the configuration [#196](https://github.com/iRayanKhan/homebridge-tuya/pull/196)
* Fix for ECONNRESET spam [#197](https://github.com/iRayanKhan/homebridge-tuya/pull/197)
* Support for Kogan garage door accessory [#198](https://github.com/iRayanKhan/homebridge-tuya/pull/198)


## 1.3.0 (2021-01-25)
* Added Adaptive Lighting to TW/RGBTW bulbs. Thanks @tom-23 [186]


## 1.2.0 (2021-01-05)
* Fix UDP errors in log, thanks @Giocirque [#78]
* Merged fix for simpleFanLightAccessory DS-03 support, thanks @sholleman [#168]


## 1.1 (2020-10-28)
* Added Changelog.md
* Added Oil Diffuser accessory, thanks @nitaybz    (#144) 
* Added Dehumidifier accessory, thanks @fra-iesus  (#143)
* Added AirPurifier  accessory, thanks @dhutchison (#139)

