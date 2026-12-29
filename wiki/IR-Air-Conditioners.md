# IR air conditioners

A Tuya Wi-Fi IR blaster (category `wnykq`, such as the S06 and S09 hubs) can drive any air conditioner that has an IR remote. The `IRAirConditioner` type sends codes learned from the AC's remote through the blaster over the LAN, without the cloud. The blaster's temperature reading becomes the AC's current temperature.

HomeKit's air conditioner tile only offers auto, heat and cool, so the AC's other modes get tiles of their own on the same accessory: a **Fan** tile for fan-only mode and a **Dehumidifier** tile for dry mode, which also shows the blaster's humidity. Switching one of the three on puts the AC in that mode; switching the active one off turns the AC off.

IR only goes one way, so the plugin can't read the AC's state: HomeKit shows what it last asked for. If you use the physical remote, HomeKit is out of step until its next change. Switching the AC off from HomeKit always sends the off code, even when HomeKit thinks it's off already. A temperature or fan speed you set while HomeKit thinks it's off is sent when you switch it on.

## 1. Learn the remote

An AC remote doesn't send buttons. Every press sends the whole state (mode, fan speed, temperature), so the plugin needs a code for each state you want to reach from HomeKit. The `tuya-lan-ir-learn` command walks you through them and writes a code file.

1. Add the blaster to the `TuyaLan` devices list with its `id` and `key` (any `type`, for example `IRBlaster`). The command reads the key from there.
2. Stop Homebridge's connection to the blaster: a blaster takes one LAN connection at a time. Stopping Homebridge (or the Tuya child bridge) while you learn is the simplest way.
3. Run the command on a computer on the same network, naming the modes, fan speeds and temperatures your remote has:

```sh
npx -p homebridge-tuya-plus tuya-lan-ir-learn --device "Bedroom IR Blaster" --out bedroom-ac.json \
    --modes cool,heat,dry,fan --fans low,mid,high,auto --temps 18-30
```

The command shows one state at a time, for example `cool, fan low, 24 °C`. Make the remote send exactly that state: set it up pointed away from the blaster (or with the blaster covered), then aim at the blaster for the last press. For a run of temperatures, start one degree below the first one and press temperature up once per step. Each code is saved as soon as it arrives.

Type `s` and Enter to skip a state, `r` to learn the previous one again, and `q` to stop. Run the same command again to carry on where you stopped. To add more to a finished file, keep the same kind of `--fans` and `--temps` for the modes it already has.

| Option | Default | |
| --- | --- | --- |
| `--modes` | `cool` | Any of `auto`, `cool`, `heat`, `dry`, `fan` |
| `--fans` | none | Fan speeds, slowest first. HomeKit's fan slider steps through them in this order. Name them as you like, but not with plain numbers, which are read as temperatures: use `speed1,speed2`, not `1,2`. |
| `--temps` | `18-30` | Temperatures in °C, such as `18-30` or `20,22,24` |
| `--modes-without-temp` | `fan` | Modes the remote sends without a temperature |
| `--modes-without-fan` | none | Modes the remote sends without a fan speed, such as `dry` on many remotes |
| `--ip`, `--protocol` | found on the LAN | The blaster's address and Tuya protocol version, if discovery can't find it |
| `--id`, `--key` | from the config | Use these instead of `--device` |
| `--dp-send`, `--dp-learn` | `201`, `202` | The blaster's `ir_send` and `ir_study_code` data points, if yours differ |

Learning everything takes a while (cool with four speeds from 18 to 30 °C is 52 codes). Learning fewer temperatures is fine: the plugin uses the nearest learned temperature, and the first learned fan speed when a speed is missing.

## 2. Configure the air conditioner

Copy the code file next to Homebridge's `config.json`, then add the air conditioner with the blaster's `id` and `key`. A device can only be configured once, so this replaces the blaster's own entry (such as an `IRBlaster`) if it has one; the air conditioner shows the blaster's temperature and humidity instead.

```json5
{
    "name": "Bedroom AC",
    "type": "IRAirConditioner",
    "id": "bf0123456789abcdefxxxx",
    "key": "0123456789abcdef",
    "irCodesFile": "bedroom-ac.json",

    /* Optional */
    "noHeat": true,                    // hide heat mode even if it was learned
    "noAuto": false,                   // hide auto mode even if it was learned
    "minTemperature": 18,              // narrow the learned temperature range
    "maxTemperature": 28,
    "noFanMode": false,                // hide the Fan (fan-only) tile
    "noDryMode": false,                // hide the Dehumidifier (dry) tile
    "noHumidity": false,               // with noDryMode: hide the separate humidity sensor
    "dpCurrentTemperature": 101,       // blaster data points (defaults shown)
    "currentTemperatureDivisor": 10,
    "dpCurrentHumidity": 102,
    "dpIrSend": 201
}
```

HomeKit offers only the modes, fan speeds and temperature range in the code file. A relative `irCodesFile` is read from the Homebridge storage directory. Restart Homebridge after changing the file.

HomeKit's air conditioner tile needs a current temperature and its dehumidifier tile a current humidity. Both come from the blaster, and show No Response if it doesn't report them. For a blaster that only measures temperature, set `noDryMode` and `noHumidity`.

## The code file

The layout follows [SmartIR](https://github.com/smartHomeHub/SmartIR)'s code files: `off`, then mode → fan speed → temperature → code. Either level can be left out where the remote ignores it. A number is always a temperature, so a fan speed needs a name that isn't one.

```json5
{
    "off": "<code>",
    "cool": {
        "low":  {"24": "<code>", "25": "<code>"},
        "high": {"24": "<code>", "25": "<code>"}
    },
    "dry": {"24": "<code>"},           // no fan speed
    "fan": {"low": "<code>", "high": "<code>"}  // no temperature
}
```

A code is what the blaster reports while learning: the pulse train as base64. A file with the codes under `commands`, as SmartIR's are, is read too, but SmartIR's own codes are in Broadlink's format and won't work on a Tuya blaster.

One blaster drives one air conditioner, and it accepts a single LAN connection, so don't also run another integration (another plugin, Home Assistant, a script) against it.
