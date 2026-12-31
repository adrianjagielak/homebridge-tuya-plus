This is the current list of supported devices type that work with this plugin.
If you are looking for verified configurations for your specific device, please refer to Supported Devices.



|Device  |Type|Notes  |
|:---|:---:|:---|
|Smart Plug|`Outlet`<sup>[1](#outlets)</sup>|Smart plugs that just turn on and off <small>([instructions](#outlets))</small>|
|Smart Light Bulb Socket|`SimpleLight`|Light sockets that just turn on and off|
|Simple Light Bulb|`SimpleLight`|Light bulbs that just turn on and off|
|Tunable White Light Bulb|`TWLight`<sup>[2](#tunable-white-light-bulbs)</sup>|Bulbs with tunable white and dimming functionality <small>([instructions](#tunable-white-light-bulbs))</small>|
|White and Color Light Bulb|`RGBTWLight`<sup>[3](#white-and-color-light-bulbs)</sup>|Colored bulbs with tunable white and dimming functionality <small>([instructions](#white-and-color-light-bulbs))</small>|
|Smart Power Strip|`MultiOutlet`<sup>[4](#smart-power-strips)</sup>|Smart power strips that have sequential data-points and allow each outlet to be turned on and off individually <small>([instructions](#smart-power-strips))</small>|
|Non-sequential Power Strip|`CustomMultiOutlet`<sup>[5](#non-sequential-power-strips)</sup>|Smart power strips that have non-sequential data-points for each outlet <small>([instructions](#non-sequential-power-strips))</small>|
|Multi-channel Light Switch|`CustomMultiLight`<sup>[5](#multi-channel-light-switches)</sup>|Multi-gang wall switches / light controllers whose channels should appear as lights, not outlets <small>([instructions](#multi-channel-light-switches))</small>|
|Multi-gang Light Switch|`MultiLight`<sup>[5](#multi-gang-light-switches-with-separate-accessories)</sup>|Multi-gang light switches with sequential data-points, with each gang as an accessory of its own <small>([instructions](#multi-gang-light-switches-with-separate-accessories))</small>|
|Barely Smart Power Strip|`Outlet`|Smart power strips that don't allow individual control of the outlets|
|Air Conditioner|`AirConditioner`<sup>[6](#air-conditioners)</sup>|Cooling and heating devices <small>([instructions](#air-conditioners))</small>|
|Heat Convector|`Convector`<sup>[7](#heat-convectors)</sup>|Heating panels <small>([instructions](#heat-convectors))</small>|
|Simple Dimmer|`SimpleDimmer`<sup>[8](#simple-dimmers--wled-dimmers)</sup>|Dimmer switches with power control <small>([instructions](#simple-dimmers--wled-dimmers))</small>|
|WLED Dimmer|`WledDimmer`<sup>[8](#simple-dimmers--wled-dimmers)</sup>|Dimmer switches with power control, plus optional WLED brightness sync and preset-effect switches <small>([instructions](#simple-dimmers--wled-dimmers))</small>|
|Simple Heater|`SimpleHeater`<sup>[9](#simple-heaters)</sup>|Heating solutions with only temperature control <small>([instructions](#simple-heaters))</small>|
|Garage Door|`GarageDoor`<sup>[10](#garage-doors)</sup>|Smart garage doors or garage door openers <small>([instructions](#garage-doors))</small>|
|Simple Garage Door|`SimpleGarageDoor`<sup>[10](#simple-garage-doors)</sup>|Sliding gate openers and garage door controllers with open/stop/close action DPs and a simple three-value status DP <small>([instructions](#simple-garage-doors))</small>|
|Simple Blinds|`SimpleBlinds`<sup>[11](#simple-blinds)</sup>|Smart blinds and smart switches that control blinds <small>([instructions](#simple-blinds))</small>|
|Vertical Blinds with Tilt|`VerticalBlindsWithTilt`<sup>[11](#vertical-blinds-with-tilt)</sup>|Smart vertical blinds with open/close and panel rotation <small>([instructions](#vertical-blinds-with-tilt))</small>|
|Percent Control Blinds|`PercentBlinds`<sup>[11](#percent-control-blinds)</sup>|Blinds that natively report and accept a percentage position via a `percent_control` datapoint <small>([instructions](#percent-control-blinds))</small>|
|Smart Plug w/ White and Color Lights|`RGBTWOutlet`<sup>[12](#outlets-with-white-and-color-lights)</sup>|Smart plugs that have controllable RGBTW LEDs <small>([instructions](#outlets-with-white-and-color-lights))</small>|
|Smart Fan Regulator|`Fan`<sup>[more](#smart-fan-regulators-and-accessories)</sup>|Smart Fan Regulators that have controllable Speeds <small>([instructions](#smart-fan-regulators-and-accessories))</small>|
|Smart Fan with Light|`FanLight`<sup>[more](#smart-fan-with-light)</sup>|Smart Fan devices that have controllable Speeds, Directions and a built-in Light<small>([instructions](#smart-fan-with-light))</small>|
|Air Purifier|`AirPurifier`<sup>[more](#air-purifiers)</sup>|Air purifiers with fan-speed, auto mode and optional air-quality sensor <small>([instructions](#air-purifiers))</small>|
|Dehumidifier|`Dehumidifier`<sup>[more](#dehumidifiers)</sup>|Dehumidifiers with target humidity and fan-speed control <small>([instructions](#dehumidifiers))</small>|
|Oil Diffuser / Humidifier|`OilDiffuser`<sup>[more](#oil-diffusers--humidifiers)</sup>|Aroma diffusers / humidifiers with mist control and an optional colour light <small>([instructions](#oil-diffusers--humidifiers))</small>|
|Water Valve / Sprinkler|`watervalve`<sup>[more](#water-valves--single-sprinklers)</sup>|A single irrigation/shower/faucet valve with an optional run timer <small>([instructions](#water-valves--single-sprinklers))</small>|
|Simple Dimmer (fixed brightness DP)|`SimpleDimmer2`<sup>[more](#simple-dimmers--wled-dimmers)</sup>|Variant of `SimpleDimmer` whose brightness is fixed to DP `3` <small>([instructions](#simple-dimmers--wled-dimmers))</small>|
|Smart Switch|`Switch`<sup>[13](#switch)</sup>|Smart switches that just turn on and off <small>([instructions](#switch))</small>|
|Irrigation System|`IrrigationSystem`<sup>[more](#irrigation-systems--sprinklers)</sup>|Multi-zone irrigation controllers and sprinkler timers <small>([instructions](#irrigation-systems--sprinklers))</small>|
|Presence Sensor|`OccupancySensor`|ZY-M100 presence sensors with a light level reading <small>([instructions](Occupancy-Sensors.md))</small>|
|Contact Sensor|`ContactSensor`|Door and window sensors <small>([instructions](Cloud-Sensors.md))</small>|
|Smoke Sensor|`SmokeSensor`|Smoke detectors <small>([instructions](Cloud-Sensors.md))</small>|
|Leak Sensor|`LeakSensor`|Water leak and gas detectors <small>([instructions](Cloud-Sensors.md))</small>|
|IR Blaster|`IRBlaster`|The temperature and humidity sensor of Wi-Fi IR blasters <small>([instructions](IR-Blasters.md))</small>|
|IR Air Conditioner|`IRAirConditioner`|Any air conditioner with an IR remote, through a Wi-Fi IR blaster <small>([instructions](IR-Air-Conditioners.md))</small>|




## Additional Parameters

### Switch
These are swich gangs

```json5
{
    "name": "My Switch",
    "type": "Switch",
    "manufacturer": "Tuya",
    "model": "Tuya Switch",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Define number of switches it support. Default: 1 */
    "switchCount": 3,
}
```

To put the switches in different rooms, see [Separate accessories for each gang](#separate-accessories-for-each-gang).

### Outlets
These are plugs with a single outlet that can only be turned on or off.

```json5
{
    "name": "My Outlet",
    "type": "Outlet",
    "manufacturer": "EZH",
    "model": "Wifi Mini Smart Life Outlet",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* If your device provides energy parameters, define these */

    /* Datapoint identifier for voltage reporting */
    "voltsId": 9,

    /* Datapoint identifier for amperage reporting */
    "ampsId": 8,

    /* Datapoint identifier for wattage reporting */
    "wattsId": 7,

    /* Often voltage is reported divided by 10; if that is
       not the case for you, override the default */
    "voltsDivisor": 10,

    /* Often amperage is reported divided by 1000; if that is
       not the case for you, override the default */
    "ampsDivisor": 1000,

    /* Often wattage is reported divided by 10; if that is
       not the case for you, override the default */
    "wattsDivisor": 10,

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for power. Default: "1" */
    "dpPower": 1
}
```

> The energy-reporting options (`voltsId` / `ampsId` / `wattsId`) are unset by default — add them only if your plug reports those values. The divisors shown above (`10` / `1000` / `10`) are the defaults.

### Tunable White Light Bulbs
These are light bulbs that let you control the brightness and tune the bulb's light from warm white to daylight white.

Newer bulbs use the data points `20` (power), `22` (brightness) and `23` (color-temperature) with values up to `1000`. They are recognized as soon as they report these, if the config doesn't name any of the bulb's data points. If a newer bulb always shows as off, add them to the config, along with `"minBrightness": 10`, `"scaleBrightness": 1000` and `"scaleWhiteColor": 1000`.

```json5
{
    "name": "My Tunable White Bulb",
    "type": "TWLight",
    "manufacturer": "Iotton",
    "model": "Smart White Bulb",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for power. Default: "1" */
    "dpPower": 1,

    /* Override the default datapoint identifier for brightness. Default: "2" */
    "dpBrightness": 2,

    /* Override the default datapoint identifier for color-temperature. Default: "3" */
    "dpColorTemperature": 3,

    /* Optional. A second, separately switched light on the same device, such as
       the night light / ambient ring of a ceiling light or downlight (Tuya code
       `switch_night_light`, usually DP 54). Shown as an extra light named
       "<name> Night Light". */
    "dpNightLight": 54,

    /* Minimum white temperature mired value
       (See https://en.wikipedia.org/wiki/Mired). Default: 0 */
    "minWhiteColor": 140,

    /* Maximum white temperature mired value. Default: 600 */
    "maxWhiteColor": 400
}
```

### White and Color Light Bulbs
These are bulbs that can produce white light as well as colors and allow you to control the brightness. They also let you tune the color-temperature of the white light.

Newer bulbs use the data points `20` (power), `21` (mode), `22` (brightness), `23` (color-temperature) and `24` (color) with values up to `1000`. They are recognized as soon as they report these, if the config doesn't name any of the bulb's data points. If a newer bulb always shows as off, add them to the config, along with `"colorFunction": "HSB"` and `"minBrightness": 10`.

There are three kinds of color devices: (1) the most common ones use 14 characters to represent the color (`HEXHSB`), (2) others use 12 characters for the color (`HSB`), and (3) newer ones report a JSON object such as `{"h": 342, "s": 1000, "v": 1000}` (`JSON`). The `colorFunction` defaults to `HEXHSB` but can be overriden in the config block to properly use the second type. JSON colors are recognised automatically and, like `HSB`, default the brightness and white scales to 1000.

It is common for `HEXHSB` devices to use white color temperature and brightness values from 0 to 255 (scale of `255`). It is also common for `HSB` devices to use white color temperature and brightness values from 0 to 1000 (scale of `1000`). If a device doesn't follow these common values, `scaleWhiteColor` and `scaleBrightness` can help.

```json5
{
    "name": "My Colored Bulb",
    "type": "RGBTWLight",
    "manufacturer": "Novostella",
    "model": "Color Changing Floor Light",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for power. Default: "1" */
    "dpPower": 1,

    /* Override the default datapoint identifier for mode (white vs color). Default: "2" */
    "dpMode": 2,

    /* Override the default datapoint identifier for brightness. Default: "3" */
    "dpBrightness": 3,

    /* Override the default datapoint identifier for color-temperature of the whites. Default: "4" */
    "dpColorTemperature": 4,

    /* Override the default datapoint identifier for color. Default: "5" */
    "dpColor": 5,

    /* Optional. A second, separately switched light on the same device, such as
       the night light / ambient ring of a ceiling light (Tuya code
       `switch_night_light`, usually DP 54). Shown as an extra light named
       "<name> Night Light". */
    "dpNightLight": 54,

    /* Override the mode phrases the device uses for white vs colour
       (both "cmdColour" and "cmdColor" spellings are accepted).
       Defaults: "white" / "colour" */
    "cmdWhite": "white",
    "cmdColor": "colour",

    /* Minimum white temperature mired value
       (See https://en.wikipedia.org/wiki/Mired). Default: 140 */
    "minWhiteColor": 140,

    /* Maximum white temperature mired value. Default: 400 */
    "maxWhiteColor": 400,

    /* Override the color format (default: HEXHSB)
       Only use if your device is not recognized correctly
       Using HSB or JSON defaults the scale of brightness and white color to 1000 */
    "colorFunction": "HEXHSB",

    /* Override the default brightness scale. Default: 255 (1000 in HSB mode) */
    "scaleBrightness": 255,

    /* Override the default color temperature scale. Default: 255 (1000 in HSB mode) */
    "scaleWhiteColor": 255
}
```

### Smart Power Strips
These device can have any number of controllable outlets. To let the plugin know how many your device supports, add an additional parameter named `outletCount`.

```json5
{
    "name": "My Power Strip",
    "type": "MultiOutlet",
    "manufacturer": "GeekBee",
    "model": "Smart Wifi Power Strip",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",
    /* This device has 3 outlets and 2 USB ports, all individually controllable. Default: 1 */
    "outletCount": 5
}
```

To put the outlets in different rooms, see [Separate accessories for each gang](#separate-accessories-for-each-gang).

### Non-sequential Power Strips
Some smart power strips don't have sequential data-points. Using `CustomMultiOutlet` you can introduce the data-points.

```json5
{
    "name": "My Power Strip",
    "type": "CustomMultiOutlet",
    "manufacturer": "GeekBee",
    "model": "Smart Wifi Power Strip",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",
    /* Introduce your data-points here; add more as needed. */
    "outlets": [
        {
            "name": "Outlet 1",
            "dp": 1
        },
        {
            "name": "Outlet 2",
            "dp": 2
        },
        {
            "name": "USB 1",
            "dp": 7
        }
    ]
}
```

To put the outlets in different rooms, see [Separate accessories for each gang](#separate-accessories-for-each-gang).

### Multi-channel Light Switches
Multi-gang wall switches and light controllers (e.g. 2-gang on/off switches) whose channels drive lights. `CustomMultiLight` takes the same `outlets` list as `CustomMultiOutlet`, but exposes each channel as a HomeKit light instead of an outlet, so it gets a bulb icon and responds to Siri's "turn on the lights".

```json5
{
    "name": "Hallway",
    "type": "CustomMultiLight",
    "manufacturer": "Ledvance",
    "model": "Smart+ 2-gang switch",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",
    /* One entry per channel; each shows up as "<name> - <device name>". */
    "outlets": [
        {
            "name": "Ceiling",
            "dp": 1
        },
        {
            "name": "LED strip",
            "dp": 2
        }
    ]
}
```

To put the lights in different rooms, see [Separate accessories for each gang](#separate-accessories-for-each-gang).

### Multi-gang Light Switches with Separate Accessories
`MultiLight` is a shorter way to set up a light switch whose gangs use data-points `1`, `2`, `3` and so on. Each gang is always an accessory of its own, named after the device and its number, such as "Hallway 1".

```json5
{
    "name": "Hallway",
    "type": "MultiLight",
    "manufacturer": "Tuya",
    "model": "3-gang light switch",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",
    /* The number of gangs. Default: 1 */
    "lightCount": 3
}
```

### Separate Accessories for Each Gang
HomeKit keeps an accessory in one room. By default, a multi-gang device is one accessory, so all its gangs are in the same room, even when you show them as separate tiles. Set `separateAccessories` to `true` to make each gang an accessory of its own, which you can name and put in any room. It works with `Switch`, `MultiOutlet`, `CustomMultiOutlet` and `CustomMultiLight`:

```json5
{
    "name": "Back Door",
    "type": "CustomMultiLight",
    "manufacturer": "Tuya",
    "model": "2-gang wall switch",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",
    "outlets": [
        {
            "name": "Laundry",
            "dp": 1
        },
        {
            "name": "Backyard",
            "dp": 2
        }
    ],
    /* Make each gang an accessory of its own. Default: false */
    "separateAccessories": true
}
```

> **Note:** Turning `separateAccessories` on or off replaces the device's accessories in HomeKit, so you'll need to set up the rooms, scenes and automations for its gangs again. The same goes for a single gang if you change its `dp`, and for all of them if you switch between lights, outlets and switches. Renaming a gang is safe.

The gangs still share one connection to the device. If you set a `serialNumber`, each gang adds its data-point to it, such as `ABC123-1`.

#### Coming from `homebridge-tuya-community`
Your multi-gang lights can keep their HomeKit rooms, scenes and automations. Before you start Homebridge with this plugin for the first time:

- `MultiLight` works as it is.
- For `CustomMultiLight`, add `"separateAccessories": true`. The rest of its config works as it is: `lights` is accepted as another name for `outlets`. Without the option, its lights become one new accessory, and the old ones are removed from HomeKit.

Back up Homebridge first, and keep the plugin on the same bridge as before.

### Air Conditioners
These devices have cooling and/or heating capabilities; they could also have _dry_, _fan_, or others modes but HomeKit's definition doesn't facilitate modes other than _heat_, _cool_, and _auto_. By default, _heat_, _cool_ and _auto_ modes are enabled; to let the plugin know that a device doesn't have heating, cooling or auto capabilities, add an additional parameter named `noHeat`, `noCool` or `noAuto` and set it to `true`.

Tuya devices don't follow a unified pattern for naming the modes, for example cooling mode is called _COOL_ on Kogan's KAPRA14WFGA but _cold_ on Igenix's IG9901WIFI and most "standard" Tuya AC (category `kt`) firmwares. The phrases are also **case-sensitive**. By default, the plugin uses the phrases _COOL_, _HEAT_ and _AUTO_ while communicating with your device; if your device uses different phrases (a very common case — many ACs report lowercase `cold` / `hot` / `auto` / `wet` / `wind`), override them with `cmdCool`, `cmdHeat` and `cmdAuto`. If the modes don't switch at all, this is almost always the reason.

> **Tip — finding the exact phrases.** The phrases are the raw values of the `mode` data-point (DP `4`). You can read them from the [Tuya IoT Platform](https://iot.tuya.com) → _Cloud → API Explorer → Query Things Data Model_ (or _Get Device Specification_) for your device. For example, a device whose `mode` enum range is `["auto","cold","wet","wind","hot"]` needs `cmdCool: "cold"`, `cmdHeat: "hot"`, `cmdAuto: "auto"`. Some devices use numbers instead: if `"0"` is auto, `"1"` is cool and `"4"` is heat, set `cmdCool: "1"`, `cmdHeat: "4"`, `cmdAuto: "0"`.

The fan speed data-point (DP `5`, `windspeed`) is usually an **enum of string values** like `"1"`, `"2"`, `"3"`. Set `fanSpeedSteps` to the number of speeds (e.g. `3`); this both maps HomeKit's 0–100 % slider onto the right number of steps and — importantly — sends the speed as a string, which these firmwares require. Without it the fan may silently ignore speed changes.

For devices that use named string values such as `"low"`, `"middle"` and `"high"`, set `fanSpeedValues` instead:

```json5
{
    "fanSpeedValues": [
        "low",
        "middle",
        "high"
    ]
}
```

This maps HomeKit's 0–100% slider across the configured values in order. For the example above:
- 0% → Off (turns the AC off)
- 1–34% → "low"
- 35–67% → "middle"
- 68–100% → "high"

Many ACs have no child-lock data-point; if yours doesn't, set `noChildLock: true` so the plugin doesn't add a (non-functional) lock control. Likewise, set `noRotationSpeed: true` if the device has no fan-speed control.

Additional parameters can be found in the sample below.

```json5
{
    "name": "My Air Conditioner",
    "type": "AirConditioner",
    "manufacturer": "Kogan",
    "model": "KAPRA14WFGA",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* This device has no cooling function */
    "noCool": true,

    /* This device has no heating function */
    "noHeat": true ,

    /* This device has no auto function */
    "noAuto": true,

    /* Override cooling phrase (case-sensitive; e.g. "cold" on many devices) */
    "cmdCool": "COOL",

    /* Override heating phrase (case-sensitive; e.g. "hot" on many devices) */
    "cmdHeat": "HEAT",

    /* Override auto phrase (case-sensitive; e.g. "auto" on many devices) */
    "cmdAuto": "AUTO",

    /* Number of fan speeds; also sends the speed as a string (required by most ACs) */
    "fanSpeedSteps": 3,

    /* This device has no fan-speed control */
    "noRotationSpeed": true,

    /* This device has no child-lock data-point */
    "noChildLock": true,

    /* This device has no oscillation (swinging) function */
    "noSwing": true,

    /* For ACs whose swing DP is an enum rather than a boolean (e.g. "0" / "1"):
       the value to send when swing is switched on, and the value that means
       "not swinging". Any other value is shown as swinging. Set both or neither.
       Default: true / false */
    "swingOnValue": "1",
    "swingOffValue": "0",

    /* Minimum temperature supported, in Celsius (°C). Default: 10 */
    "minTemperature": 15,

    /* Maximum temperature supported, in Celsius (°C). Default: 35 */
    "maxTemperature": 40,

    /* Temperature change steps, in Celsius (°C). Default: 1 */
    "minTemperatureSteps": 1,

    /* Only if your firmware reports/accepts temperatures scaled by 10 (e.g. 170 = 17.0 °C). Default: 1 */
    "temperatureDivisor": 10,

    /* Override the temperatureDivisor for just the current temperature, if it
       differs from the setpoint scale. Default: same as temperatureDivisor */
    "currentTemperatureDivisor": 10,

    /* Override the temperatureDivisor for just the setpoint, if it differs from
       the current-temperature scale. Default: same as temperatureDivisor */
    "thresholdTemperatureDivisor": 10,

    /* --- Data-point overrides (only if your device differs from the defaults) --- */

    "dpActive": 1,              /* on/off.                       Default: "1"   */
    "dpThreshold": 2,           /* target temperature setpoint.  Default: "2"   */
    "dpCurrentTemperature": 3,  /* current temperature.          Default: "3"   */
    "dpMode": 4,                /* mode (cool/heat/auto).        Default: "4"   */
    "dpRotationSpeed": 5,       /* fan speed.                    Default: "5"   */
    "dpChildLock": 6,           /* child lock.                   Default: "6"   */
    "dpTempUnits": 19,          /* temperature display units.    Default: "19"  */
    "dpSwingMode": 104          /* swing / oscillation.          Default: "104" */
}
```

### Heat Convectors
The heating panels have a _low_ or _high_ setting but since HomeKit's definition doesn't accommodate that, I have mapped it to `Fan Speed`; be aware that when the fan speed slider is at the lowest value, it turns the device off. By default, the plugin uses _LOW_ and _HIGH_ to request these settings and these commands can be configured using `cmdLow` and `cmdHigh`; if your device uses _Low_ and _High_, add these two additional parameters to your config. Additional parameters can be found in the sample below.

If your signature doesn't have a variation of _low_ or _high_, `SimpleHeater` would be the correct device `type` to use and not this one.

```json5
{
    "name": "My Heat Convector",
    "type": "Convector",
    "manufacturer": "Gorenje",
    "model": "OptiHeat 2000 EWP",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier of activity. Default: "7" */
    "dpActive": 7,

    /* Override the default datapoint identifier for the desired temperature. Default: "2" */
    "dpDesiredTemperature": 2,

    /* Override the default datapoint identifier for the current temperature. Default: "3" */
    "dpCurrentTemperature": 3,

    /* Override the default datapoint identifier for rotation speed. Default: "4" */
    "dpRotationSpeed": 4,

    /* Override the default datapoint identifier for child-lock. Default: "6" */
    "dpChildLock": 6,

    /* Override the default datapoint identifier for temperature-display units. Default: "19" */
    "dpTemperatureDisplayUnits": 19,

    /* Override phrase for low setting. Default: "LOW" */
    "cmdLow": "Low",

    /* Override phrase for high setting. Default: "HIGH" */
    "cmdHigh": "High",

    /* Flip the speed slider so LOW sits at 1% and HIGH at 100%
       (instead of the reverse). Default: false */
    "enableFlipSpeedSlider": true,

    /* This device does not provide locking the physical controls. Default: false */
    "noChildLock": true,

    /* This device has no function to change the temperature units. Default: false */
    "noTemperatureUnit": true,

    /* Minimum temperature supported, in Celsius (°C). Default: 15 */
    "minTemperature": 15,

    /* Maximum temperature supported, in Celsius (°C). Default: 35 */
    "maxTemperature": 35,

    /* Temperature step for the HomeKit slider, in °C. Default: 1 */
    "minTemperatureSteps": 1
}
```

#### Fan heaters: more levels, Cool / Auto modes and oscillation
Some wall-mounted fan heaters put more than _low_ and _high_ on the same data point, e.g. an enum of `"1"` (1000 W), `"2"` (2000 W), `"auto"` (the heater picks the power from its thermostat) and `"off"` (fan only). These optional parameters expose all of them; leave them out and the convector behaves exactly as described above.

* `fanSpeedValues`: the heat levels on `dpRotationSpeed`, low to high. They are spread evenly over the speed slider (with two levels: up to 50% is the first, above 50% the second) and replace `cmdLow`/`cmdHigh`. The slider snaps to the level's position, and reads 0 while the device runs a level that isn't listed (its Cool or Auto mode).
* `coolModeValue`: the `dpRotationSpeed` value that HomeKit's **Cool** mode selects, typically a fan-only setting.
* `autoModeValue`: the `dpRotationSpeed` value that HomeKit's **Auto** mode selects, typically a thermostat-driven setting.
* `heatModeValue`: the heat level set when switching to **Heat** from Cool or Auto. Default: the last `fanSpeedValues` entry (or `cmdHigh`).
* `dpSwing`: a boolean oscillation data point, shown as the Home app's **Oscillate** switch.
* `powerOnModeValue`: the `dpRotationSpeed` value set whenever the device is switched on, whatever switched it on (HomeKit, the Tuya app or the device's own button), e.g. a heat level so the heater never starts in fan-only mode. A mode picked in HomeKit to switch it on, or a level the device reports together with the power on, is kept.
* `swingOnPowerOn`: `true` switches oscillation (`dpSwing`) back on whenever the device is switched on, for heaters that turn it off at every power on. Switching it off in HomeKit afterwards still works.

With `coolModeValue` or `autoModeValue` set, the Home app's mode picker offers them next to Heat. The Home app needs a cooling threshold to draw those modes, so the accessory also exposes one; heaters have a single setpoint, so that threshold is display-only and never sent to the device (in Auto, only the lower handle, the heating threshold, is the real setpoint).

```json5
{
    "name": "Bathroom Heater",
    "type": "Convector",
    "manufacturer": "Axelair",
    "model": "Sirocco RSPL2000",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",
    "dpActive": 1,
    "dpDesiredTemperature": 2,
    "dpCurrentTemperature": 3,
    "dpRotationSpeed": 5,
    "fanSpeedValues": ["1", "2"],
    "coolModeValue": "off",
    "autoModeValue": "auto",
    "dpSwing": 102,
    "powerOnModeValue": "2",
    "swingOnPowerOn": true,
    "noChildLock": true,
    "noTemperatureUnit": true,
    "minTemperature": 10,
    "maxTemperature": 49
}
```

### Simple Dimmers / WLED Dimmers
These are switches that allow turning on and off, and dimming. Three distinct types are available:

- `SimpleDimmer` — a plain dimmer with power and brightness control.
- `SimpleDimmer2` — identical to `SimpleDimmer`, but its brightness data-point is **fixed to DP `3`** (a `dpBrightness` value is ignored). Use it only if your dimmer reports brightness on DP `3` and `SimpleDimmer` doesn't work. `dpPower` (default `"1"`) is still configurable.
- `WledDimmer` — a dimmer that can additionally drive a [WLED](https://kno.wled.ge/) controller (e.g. a Tuya-based relay/dimmer feeding power to a WLED strip). With none of the WLED options below configured, it behaves exactly like a `SimpleDimmer`.

All three types accept:

- `forcePowerWrite`: set to `true` if the dimmer ignores on/off from HomeKit while dimming still works. The plugin normally skips a power command when the dimmer already appears to be in that state; some dimmers don't report their power state reliably, so a needed command gets skipped. Default: `false`.

The following options apply to `WledDimmer` only (they are ignored by `SimpleDimmer`):

- `syncBrightnessToWled`: set to the WLED device IP (e.g. "192.168.1.50" or "192.168.1.50:80") to sync HomeKit brightness changes directly to WLED over HTTP, keeping the Tuya dimmer at 100%. This talks to the WLED controller directly on your **LAN**, independently of how the Tuya dimmer is reached — so if the Tuya dimmer is ever on the cloud fallback (because the LAN is down), the WLED sync is best-effort and may not go through until the LAN is back.
- `ignoreBrightness`: set to `true` when the Tuya device is only an on/off switch (no brightness data point) but HomeKit brightness should still drive WLED. The plugin never reads or writes `dpBrightness` — it does not force that data point to 100%, and it does not mirror it to WLED. Use this together with `syncBrightnessToWled`. Default: `false`.
- `presetEffects`: array of effect configs to expose as switches in HomeKit (each turns on a WLED fx preset, optionally with staticColor).

```json5
{
    "name": "My WLED Dimmer",
    "type": "WledDimmer",
    "manufacturer": "TESSAN",
    "model": "Smart Dimmer Switch",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for power */
    "dpPower": 1,

    /* Override the default datapoint identifier for brightness */
    "dpBrightness": 2,

    /* Override the default datapoint identifier for scaleBrightness. Common values are 255 or 1000 */
    "scaleBrightness": 1000,

    /* WLED sync: forward brightness to a WLED instance instead of using the Tuya dimmer's level */
    "syncBrightnessToWled": "192.168.1.123",

    /* On/off switch with no brightness data point. Brightness still goes to WLED. Default: false */
    "ignoreBrightness": true,

    /* Optional preset effect switches (for WLED) */
    "presetEffects": [
      { "name": "Solid", "fx": 0, "staticColor": "#FFFFFF" },
      { "name": "Rainbow", "fx": 2 }
    ]
}
```

### Simple Heaters
While defined mainly to develop a more robust device type, this can be used to control a heating device by only setting a desired temperature.

```json5
{
    "name": "My Simple Heater",
    "type": "SimpleHeater",
    "manufacturer": "Branded",
    "model": "Simple",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for being active. Default: "1" */
    "dpActive": 1,

    /* Override the default datapoint identifier for the desired temperature. Default: "2" */
    "dpDesiredTemperature": 2,

    /* Override the default datapoint identifier for the current temperature. Default: "3" */
    "dpCurrentTemperature": 3,

    /* If your device reports temperatures in multiples of the real value, introduce it here.
       e.g., if your device reports 155 for 15.5°C, use the value 10. Default: 1 */
    "temperatureDivisor": 1,

    /* Divisor applied only to the desired (target) temperature, if it differs
       from the current-temperature scale. Default: same as temperatureDivisor */
    "thresholdTemperatureDivisor": 1,

    /* Offset added to every temperature (reading and setpoint), in °C.
       Use to correct a device that consistently reads high or low. Default: 0 */
    "temperatureOffset": 0,

    /* Offset added only to the displayed current temperature, in °C
       (handy for a wall-mounted sensor). Default: same as temperatureOffset */
    "currentTemperatureOffset": 0,

    /* Minimum temperature supported, in Celsius (°C). Default: 15 */
    "minTemperature": 15,

    /* Maximum temperature supported, in Celsius (°C). Default: 35 */
    "maxTemperature": 35,

    /* Temperature step for the HomeKit slider, in °C. Default: 1 */
    "minTemperatureSteps": 1
}
```

### Garage Doors
While still in early testing, you can use this to open and close the garage doors. If your garage door or garage door opener does more that just open and close, for example reports its position or detects obstacles, please create an issue and paste your signature with any information you can provide; this is so we can build a better solution for you together.

The default data-points depend on the `manufacturer` you set: `dpAction`/`dpStatus` default to `"101"`/`"102"` for Kogan, `"1"`/`"101"` for Wofea, and `"1"`/`"2"` for everything else. Override them below if your device differs.

```json5
{
    "name": "My Garage Door",
    "type": "GarageDoor",
    "manufacturer": "eWeLink",
    "model": "WiFi Switch Garage Door Controller",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for triggering the opener */
    "dpAction": 1,

    /* Override the default datapoint identifier for the state of the door */
    "dpStatus": 2,

    /* If the app reports open when the door is closed,
       and reports closed when it is open */
    "flipState": true,

    /* Generic doors only: the values the status DP reports for open and
       closed, if they aren't true/false (e.g. 1/0). Default: true / false */
    "statusOpen": true,
    "statusClosed": false,

    /* Generic doors only: the values written to the action DP to open and
       close. A pulse relay that toggles the door (usually `switch_1` with a
       separate `doorcontact_state` sensor) takes true for both. Default: true / false */
    "openActionValue": true,
    "closedActionValue": false
}
```

When HomeKit asks for a state the door isn't in, the open/close command is always sent, even if the action DP already holds that value (for example a relay left on after the door was moved with its remote). A repeated request for the state the door is already in sends nothing.

**Manufacturer-specific defaults.** Most openers report a plain boolean state on a numeric data-point. Some report string states and use different action/status data-points; set `manufacturer` and the plugin picks sensible defaults for you (each still overridable with `dpAction`/`dpStatus`):

| `manufacturer` | `dpAction` | `dpStatus` | State values |
|---|---|---|---|
| _(any other)_ | `1` | `2` | boolean (`true`/`false`) |
| `Kogan` | `101` | `102` | strings (`opened` / `openning` / `opening` / `closing` / `closed`) |
| `Wofea` | `1` | `101` | boolean (`true`/`false`) |
| `Daspi` | `1` | `7` | strings (`full_opened` / `opening` / `open_softstop` / `full_closed` / `closing` / `close_softstop`); commands are capitalized `Open` / `Close` |

### Simple Garage Doors
For sliding gate openers and garage door controllers that expose momentary
open/stop/close action DPs plus a single status DP that reports the gate's
movement. The controller only distinguishes three states — `11` (stopped),
`12` (opening or open) and `13` (closing or closed) — so the plugin collapses
them for HomeKit: `11`/`12` are treated as **OPEN** and `13` as **CLOSED**.
Both the current and target door state are mirrored straight from this DP, so
HomeKit stays in sync however the gate was operated (Home app, a physical
remote, the Tuya app, ...).

Opening is direct: the controller reverses on its own, so an open command is
fired straight away even while the gate is closing. Closing is asymmetric — the
controller ignores a close command while the gate is actively moving. So unless
the status DP already reads `11` (stopped, e.g. after a partial-open or an
external stop, where close is accepted immediately), a close is sent as
**stop → wait `stopBeforeCloseMs` → close**. There is no obstruction detection.

#### Controllers with distinct open/closed values

Some controllers report a value for each endpoint, plus either one value
shared by both directions of travel or a separate value per direction. Set
these device options (they are **values on the state DP**, not DP
identifiers). For a shared moving value, e.g. `3` open / `4` moving / `5` closed:

```json
"stateOpen": 3,
"stateMoving": 4,
"stateClosed": 5
```

For a value per direction, e.g. `2` opening / `3` open / `4` closing / `5` closed:

```json
"stateOpen": 3,
"stateOpening": 2,
"stateClosing": 4,
"stateClosed": 5
```

Setting any one of them switches the device to this model. `stateOpen` and
`stateClosed` default to `3`/`5`; `stateMoving` defaults to `4` unless
`stateOpening` or `stateClosing` is set. All values must differ (an invalid
value falls back to its default, and duplicates fall back to the 11/12/13
model, each with a warning in the log). Values not listed — such as a brief
`11` some controllers report as a close starts — are ignored. Leave them all
unset to keep the behavior above. To find your controller's values, turn on
`debug.logStateChanges`, then open and close the gate and watch the state DP.

HomeKit then shows native **Open**, **Closed**, **Opening** and **Closing**
states. Per-direction values are used as reported. A shared moving value says
nothing about direction, so the plugin infers it:

| Before | Reported | HomeKit |
|---|---|---|
| Fully closed | moving | Opening |
| Fully open | moving | Closing |
| Already moving, after a command from HomeKit | moving | the direction of that command |
| Any | open / closed | Open / Closed |

This works the same whether the gate was moved from HomeKit, a physical remote
or the Tuya app, and both the current and target door state follow it, so a
gate opened by a remote can be closed from the Home app straight away. The last
endpoint is remembered across restarts. What the plugin can't see: a reversal
or stop made outside HomeKit while the gate is already moving, since the
controller keeps reporting the same moving value; HomeKit catches up when the
next endpoint is reported.

A fully open gate is closed directly, a moving gate gets
**stop → wait `stopBeforeCloseMs` → close**, and a fully closed gate needs no
command. After a partial open's stop is delivered, HomeKit shows **Stopped**
(no stopped value has been confirmed on these controllers, so the travel value
stays as it was). That state is
remembered across restarts and cleared by the next command or endpoint. From
there the partial switch OFF or Force Close closes the gate, and Force Open
resumes opening (the main toggle's target is still Open, so it would only close).

**Limit switches (optional, advanced).** Many of these controllers also expose
`l_open`/`l_close` limit switch DPs. They are unreliable on some hardware, so
they are ignored unless you set `dpLimitOpen`/`dpLimitClosed` — and only do
that after checking in the Tuya app or API that each reads `true` exactly when
the gate is at that end. When set, an active limit switch is taken as the
endpoint even if the state DP still reads moving. A definite open/closed state
value always wins over the limit switches, both switches active at once is
ignored, and limit switches can't tell a moving gate from one stopped part-way.
They only take effect together with the state options above.

```json
"stateOpen": 3,
"stateMoving": 4,
"stateClosed": 5,
"dpLimitClosed": 106,
"dpLimitOpen": 107
```

```json5
{
    "name": "My Sliding Gate",
    "type": "SimpleGarageDoor",
    "manufacturer": "Generic",
    "model": "Generic Sliding Gate Controller",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for the open action */
    "dpOpen": 101,

    /* Override the default datapoint identifier for the close action */
    "dpClose": 102,

    /* Override the default datapoint identifier for the stop action
       (used by the partial-open feature and the stop-before-close) */
    "dpStop": 103,

    /* Override the default datapoint identifier for the reported state.
       11 (stopped) and 12 (opening/open) are treated as OPEN; 13
       (closing/closed) is treated as CLOSED. Word values are understood too:
       "open"/"opening"/"stopped" are OPEN, "closed"/"closing" are CLOSED
       (e.g. a controller whose Tuya `status` DP is 124). */
    "dpState": 105,

    /* Optional. For controllers with distinct open/closed values and one
       shared moving value — see "Controllers with distinct open/closed
       values" above. Leave unset for 11/12/13 or word controllers. */
    "stateOpen": 3,
    "stateMoving": 4,
    "stateClosed": 5,

    /* Optional. The controller ignores a close while the gate is moving,
       so unless the state DP already reads 11 (stopped), or stateOpen,
       the plugin sends
       stop, waits this many milliseconds, then sends close. Tune to about
       how long the gate takes to halt after a stop. Default 1500. */
    "stopBeforeCloseMs": 1500,

    /* Optional. If set, exposes an extra stateful switch that is ON while
       the gate is open, opening or parked part-way. Tapping it
       ON triggers a partial-open: the gate opens and then stops itself
       this many milliseconds after it actually starts moving, leaving the
       gate partially open. Tapping it OFF triggers a standard full close.
       Useful for letting someone pass through briefly. Leave unset to skip
       the switch. */
    "partialOpenMs": 2000,

    /* Optional. Exposes extra Force Open and Force Close momentary
       switches alongside the main GarageDoorOpener. They fire the same
       open/close actions as the main toggle, but being plain switches
       they can be used in HomeKit automations (which won't accept
       GarageDoorOpener targets directly). Default false. */
    "forceSwitches": true
}
```

### Simple Blinds
Normally the blinds don't report their position. This plugin attempts to time the movements to guesstimate the positions. You can adjust a few parameters to make it really close for you.

```json5
{
    "name": "My Simple Blinds",
    "type": "SimpleBlinds",
    "manufacturer": "TeePao",
    "model": "Roller Switch",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Data-point that carries the open/close/stop command. Default: "1" */
    "dpAction": 1,

    /* Which set of command words this blind understands. Default: 1
         1 → "open" / "close" / "stop"
         2 → "on" / "off" / "stop"
         3 → "1" / "2" / "3"
       Set cmdOpen/cmdClose/cmdStop below to override individual words. */
    "dpBlindType": 1,

    /* Override the individual command words (defaults follow dpBlindType above) */
    "cmdOpen": "open",
    "cmdClose": "close",
    "cmdStop": "stop",

    /* How many seconds does it take to fully open from a fully closed state. Default: 45 */
    "timeToOpen": 45,

    /* How many seconds it spends tightening the blinds while closing. Default: 0 */
    "timeToTighten": 0,

    /* If the app reports open when the blinds are closed,
       and reports closed when they are open. Default: false */
    "flipState": true
}
```

### Vertical Blinds with Tilt
Support for Tuya/Graywind Smart Vertical Blinds with open/close (retract/extend) AND panel rotation (tilt). In order to handle setting both the open/close position AND the rotation simultaneously with an automation, configure the timeToClose value in seconds to be at least the amount of time it takes your blinds to close. The rotation command will be queued up to send after this delay. On my 7-foot-wide blinds, this was 20 seconds. Default is 30.

#### Minimal Configuration
```json
{
  "name": "Bedroom Blinds",
  "type": "VerticalBlindsWithTilt",
  "id": "032000123456789abcde",
  "key": "0123456789abcdef"
}
```

#### Full Configuration
All of these are optional — the defaults are `dpAction: "1"`, `dpTilt: "2"`, `dpTiltState: "3"` and `timeToClose: 30` (seconds).
```json
{
  "name": "Living Room Blinds",
  "type": "VerticalBlindsWithTilt",
  "manufacturer": "Tuya",
  "model": "Smart Vertical Blinds",
  "id": "032000123456789abcde",
  "key": "0123456789abcdef",
  "dpAction": 1,
  "dpTilt": 2,
  "dpTiltState": 3,
  "timeToClose": 30
}
```

### Percent Control Blinds
These are blinds or roller shades that natively report their current position and accept a target position as a percentage via a `percent_control` datapoint. Unlike `SimpleBlinds`, no timing calibration is needed — the device reports its actual position directly.

#### Minimal Configuration
```json
{
    "name": "My Blinds",
    "type": "PercentBlinds",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef"
}
```

#### Full Configuration
```json5
{
    "name": "My Blinds",
    "type": "PercentBlinds",
    "manufacturer": "Tuya",
    "model": "Smart Roller Blind",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for setting target position (0–100) */
    "dpPercentControl": "2",

    /* Override the default datapoint identifier for reading current position (0–100).
       Use "3" if your device reports position on a separate datapoint from control. */
    "dpPercentState": "2",

    /* If the device reports 0 as fully open instead of fully closed, flip the range */
    "flipState": true,

    /* Optional. Datapoint that reports live travel direction (Tuya "work_state" /
       "control", usually "7"). When set, the Home app shows "Opening…"/"Closing…"
       while the motor is moving and settles to the resting position when it stops.
       Many motors only report their position (dpPercentState) once travel ends, so
       without this the tile jumps straight to the target. Leave it out if your
       device doesn't have such a datapoint. */
    "dpWorkState": "7",

    /* Optional. Only used with dpWorkState, to override the reported values that
       mean opening/closing. Defaults recognise opening/open/up and closing/close/down. */
    "opening": "opening",
    "closing": "closing"
}
```

### Outlets with White and Color Lights
These are plugs with a single outlet that that have controllable white and colored LEDs on them.

There are three kinds of color devices: (1) the most common ones use 14 characters to represent the color (`HEXHSB`), (2) others use 12 characters for the color (`HSB`), and (3) newer ones report a JSON object such as `{"h": 342, "s": 1000, "v": 1000}` (`JSON`). The `colorFunction` defaults to `HEXHSB` but can be overriden in the config block to properly use the second type. JSON colors are recognised automatically and, like `HSB`, default the brightness and white scales to 1000.

It is common for `HEXHSB` devices to use white color temperature and brightness values from 0 to 255 (scale of `255`). It is also common for `HSB` devices to use white color temperature and brightness values from 0 to 1000 (scale of `1000`). If a device doesn't follow these common values, `scaleWhiteColor` and `scaleBrightness` can help.

```json5
{
    "name": "My Colored Outlet",
    "type": "RGBTWOutlet",
    "manufacturer": "EZH",
    "model": "Wifi Colored Smart Life Outlet",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* If your device provides energy parameters, define these */

    /* Datapoint identifier for voltage reporting */
    "voltsId": 9,

    /* Datapoint identifier for amperage reporting */
    "ampsId": 8,

    /* Datapoint identifier for wattage reporting */
    "wattsId": 7,

    /* Often voltage is reported divided by 10; if that is
       not the case for you, override the default */
    "voltsDivisor": 10,

    /* Often amperage is reported divided by 1000; if that is
       not the case for you, override the default */
    "ampsDivisor": 1000,

    /* Often wattage is reported divided by 10; if that is
       not the case for you, override the default */
    "wattsDivisor": 10,

    /* Additional parameters to override defaults only if needed */

    /* Override the default datapoint identifier for outlet power. Default: "101" */
    "dpPower": 101,

    /* Override the default datapoint identifier for light power. Default: "1" */
    "dpLight": 1,

    /* Override the default datapoint identifier for mode (white vs color). Default: "2" */
    "dpMode": 2,

    /* Override the default datapoint identifier for brightness. Default: "3" */
    "dpBrightness": 3,

    /* Override the default datapoint identifier for color-temperature of the whites. Default: "4" */
    "dpColorTemperature": 4,

    /* Override the default datapoint identifier for color. Default: "5" */
    "dpColor": 5,

    /* Override the mode phrases the device uses for white vs colour
       (both "cmdColour" and "cmdColor" spellings are accepted).
       Defaults: "white" / "colour" */
    "cmdWhite": "white",
    "cmdColor": "colour",

    /* Minimum white temperature mired value
       (See https://en.wikipedia.org/wiki/Mired). Default: 140 */
    "minWhiteColor": 140,

    /* Maximum white temperature mired value. Default: 400 */
    "maxWhiteColor": 400,

    /* Override the color format (default: HEXHSB)
       Only use if your device is not recognized correctly
       Using HSB or JSON defaults the scale of brightness and white color to 1000 */
    "colorFunction": "HEXHSB",

    /* Override the default brightness scale. Default: 255 (1000 in HSB mode) */
    "scaleBrightness": 255,

    /* Override the default color temperature scale. Default: 255 (1000 in HSB mode) */
    "scaleWhiteColor": 255
}
```

### Smart Fan Regulators and Accessories
These are accessories that may act as a regulator switch or an inbuilt regulator to your ceiling fan. Supported features include on/off switching, speed controls (generally managed through two buttons, one speed at a time in each direction, up and down), direction control (forward/reverse), and optional oscillation (swing). There are two kinds of regulator devices: (1) the most common ones use 3 speed controls, and (2) others use 5 speed controls which are found compatible with most fan regulators in India, Australia, and the UK.

Every option below is optional — the defaults match a common 3-speed fan. The data-point keys are **`dpFanOn` / `dpRotationSpeed` / `dpFanDirection`**.

```json5
{
    "name": "My Fan",
    "type": "Fan",
    "manufacturer": "HomeMate",
    "model": "HomeMate 5-Speed Smart Touch-Controlled Fan Regulator",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Data-point for fan on/off. Default: "1" */
    "dpFanOn": "1",

    /* Data-point for fan speed. Default: "3" */
    "dpRotationSpeed": "3",

    /* Data-point for direction control (forward/reverse). Default: "2" */
    "dpFanDirection": "2",

    /* Number of speed steps the fan supports (e.g. 5 for India/AU/UK regulators).
       Default: 3 */
    "maxSpeed": 3,

    /* Override the default datapoint identifier of direction control (forward/reverse) */
    "dpFanDirection": 63,

    /* Speed to use when the fan is switched on from off. Default: 1 */
    "fanDefaultSpeed": 1,

    /* Send the speed value as a string (e.g. "3") rather than a number.
       Most fans require this; turn off only if yours ignores string speeds.
       Default: true */
    "useStrings": true,

    /* Send fan on/off and speed together in one legacy control packet.
       Set false if your firmware ignores multi-DP packets. Default: true */
    "useMultiState": true,

    /* Data-point of the oscillation switch (a boolean DP). When set, a Swing
       (oscillation) control appears in the Home app. Omit if the fan can't oscillate. */
    "dpSwing": 4,

    /* For fans whose oscillation DP is an enum of sweep angles rather than a
       boolean (e.g. "OFF" / "30" / "75" / "120"): the value to send when
       oscillation is switched on, and the value that means "not oscillating".
       Any other value is shown as oscillating. Set both or neither.
       Default: true / false */
    "swingOnValue": "120",
    "swingOffValue": "OFF",

    /* Data-point of a second, vertical oscillation axis. When set, a separate
       switch named "<name> Vertical Swing" appears in the Home app. Accepts the
       same on/off values as above.
       Omit if the fan has a single oscillation axis. */
    "dpSwingVertical": 6,
    "swingVerticalOnValue": "60",
    "swingVerticalOffValue": "OFF",

    /* Drop the direction control entirely — for fans whose "direction" DP is
       actually a mode enum (e.g. nature/sleep/smart), so HomeKit won't write
       forward/reverse into it. Default: false */
    "noDirection": true
}
```

Standing and tower fans (Tuya category `fs`) commonly use DP `2` as a mode enum (e.g. `"0"` normal / `"1"` nature / `"2"` sleep) rather than a direction. The `Fan` type's default `dpFanDirection` is `2`, so writing forward/reverse into it can make the fan reject commands, including "turn off". Set `"noDirection": true` for those fans. Their oscillation DP is often an enum too (e.g. `"0"`/`"1"`), so set `swingOnValue`/`swingOffValue` as well.

### Smart Fan with Light
These are accessories that combine fan and lighting control in one device. Supported features include on/off switching, speed control, direction control (forward/reverse), as well as light power, brightness, and color temperature controls. There are multiple kinds of devices with different speed and light control capabilities.

> **Key names.** This accessory uses **`dpFanOn`**, **`dpRotationSpeed`**, **`dpFanDirection`**, **`dpLightOn`** and **`dpColorTemp`**. Brightness is on Tuya's standard 10–1000 scale and colour temperature on Tuya's 0–1000 scale (mapped to the mired range below; see `scaleWhiteColor` and `invertColorTemp` for fans that differ). Every option is optional; defaults are shown.

```json5
{
    "type": "FanLight",
    "name": "My Fan with Light",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",
    "manufacturer": "Hunter Pacific International",
    "model": "Polar v2 Fan",

    /* --- Fan --- */

    /* Data-point for fan on/off. Default: "60" */
    "dpFanOn": 60,

    /* Data-point for fan speed. Default: "62" */
    "dpRotationSpeed": 62,

    /* Data-point for direction control (forward/reverse). Default: "63" */
    "dpFanDirection": 63,

    /* Number of speed steps the fan supports. Default: 6 */
    "maxSpeed": 6,

    /* Speed used when the fan is switched on from off. Default: 1 */
    "fanDefaultSpeed": 1,

    /* Send values as strings rather than numbers, for both the fan speed and
       the light's brightness / colour temperature. Default: true */
    "useStrings": true,

    /* Override "useStrings" for the fan speed alone. Defaults to "useStrings"
       (see the note below on fans that want a different type per side) */
    "useStringsFan": true,

    /* Send each data point in its own packet instead of combining fan
       power + speed into one. Default: false (see note below) */
    "singleDpWrites": false,

    /* --- Light --- */

    /* Expose the light at all. Set false for a fan with no light. Default: true */
    "useLight": true,

    /* Data-point for light on/off. Default: "20" */
    "dpLightOn": 20,

    /* Expose a brightness slider. Default: true */
    "useBrightness": true,

    /* Data-point for brightness. Default: "22" */
    "dpBrightness": 22,

    /* Raw Tuya values for 0 % and 100 % brightness. Defaults: 10 and 1000.
       Set 0 and 100 for fans whose brightness DP is a plain percentage */
    "brightnessMin": 10,
    "brightnessMax": 1000,

    /* Expose a colour-temperature control. Default: true */
    "useColorTemp": true,

    /* Data-point for colour temperature (Tuya 0–1000 scale). Default: "23" */
    "dpColorTemp": 23,

    /* Coolest colour temperature, in mireds (~6500 K). Default: 154 */
    "minWhiteColor": 154,

    /* Warmest colour temperature, in mireds (~2700 K). Default: 370 */
    "maxWhiteColor": 370,

    /* Top of the colour-temperature DP's range, for fans that don't use
       Tuya's 0–1000 (e.g. 100 for a 0–100 DP). Default: 1000 */
    "scaleWhiteColor": 1000,

    /* Set to true if the colour-temperature DP runs cool-to-warm
       (0 = coolest) instead of warm-to-cool. Default: false */
    "invertColorTemp": false,

    /* Override "useStrings" for the light alone. Defaults to "useStrings" */
    "useStringsLight": true
}
```

#### When the fan and the light want different value types

On most fans a single `useStrings` covers the whole device. Some (e.g. the **Treatlife DS03**) disagree between the two halves — the speed data point takes one type and the light's brightness / colour-temperature data points take the other — which shows up as one half of the accessory working while the other silently ignores commands. Set `useStringsFan` and/or `useStringsLight` to override `useStrings` for just that side; whichever you leave out keeps following `useStrings`, so existing configs are unaffected.

```json5
{
    "type": "FanLight",
    "name": "My Fan with Light",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Speed wants a plain number, brightness and colour temperature want strings */
    "useStringsFan": false,
    "useStringsLight": true
}
```

If the light, brightness and turning the fan **off** all work, but turning the fan **on** or changing its speed is silently ignored, your fan's firmware most likely rejects LAN packets that carry more than one data point at once (some `fsd` ceiling fans behave this way). Set `"singleDpWrites": true` to send the fan power and speed as separate packets — matching how the Tuya cloud issues these commands:

```json5
{
    "type": "FanLight",
    "name": "My Fan with Light",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    "dpFanOn": 60,
    "dpRotationSpeed": 62,

    /* Send each data point in its own packet instead of combining them. */
    "singleDpWrites": true
}
```

#### Lights that use `On`/`Off` text values instead of a boolean

Some fans (e.g. the **Orient AEON V.C.**) type their light data point as an *enum of text values* — it sends `"On"` / `"Off"` strings rather than a boolean. With such a fan the light appears in HomeKit but toggling it does nothing, because the plugin's default light handling expects a boolean. Set `"lightUseEnum": true` to make the plugin read and write the text values instead. The command strings default to `"On"` / `"Off"` and can be overridden with `lightOnCommand` / `lightOffCommand`.

#### Direction carried on a shared "mode" data point

On some fans, forward/reverse is not its own data point — it is one of several values of a shared *mode* data point (e.g. a `Windmode` enum with values like `Normal`, `Reverse`, `Sleep`, `Breeze`). Point `dpFanDirection` at that data point and set `directionForwardCommand` / `directionReverseCommand` to the values it uses (they default to `"forward"` / `"reverse"`). HomeKit's clockwise/counter-clockwise direction toggle then maps onto `Normal` / `Reverse`. Any other mode value (`Sleep`, `Breeze`, …) set from the Tuya app simply reads back as the forward direction.

> Note: because direction shares the mode data point, selecting a normal speed writes `Normal` to it, so the fan can only be in one mode at a time — this mirrors how the physical fan works. Modes that HomeKit has no control for (Turbo, Sleep, Breeze) and the countdown timer are not exposed; set them from the Tuya / Smart Life app.

A full example for the Orient AEON V.C. (Power = DP 1, WindSpeed enum `"1"`–`"5"` = DP 2, Windmode = DP 3, Light enum `"On"`/`"Off"` = DP 101):

```json5
{
    "type": "FanLight",
    "name": "Orient AEON Fan",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Power (boolean) */
    "dpFanOn": 1,

    /* WindSpeed enum "1".."5" — parsed as levels 1..5 and sent as strings */
    "dpRotationSpeed": 2,
    "maxSpeed": 5,
    "useStrings": true,

    /* Light is an "On"/"Off" enum, not a boolean; no brightness/colour temp */
    "dpLightOn": 101,
    "lightUseEnum": true,
    "useBrightness": false,
    "useColorTemp": false,

    /* Direction lives on the Windmode data point as Normal/Reverse */
    "dpFanDirection": 3,
    "directionForwardCommand": "Normal",
    "directionReverseCommand": "Reverse"
}
```

> On this fan, reverse airflow only runs at the lower speeds — that limit is enforced by the fan's own firmware, not the plugin, so the HomeKit speed slider still shows the full range.

#### Discrete stepped brightness, enum colour temperature, and fan mode switches (e.g. Ventair Skyfan DC)

Some DC ceiling fans with integrated CCT lights (such as the **Ventair Skyfan DC**, model `decomin-3 ceilingfan`) differ from Tuya's standard `10..1000` numeric light scales and expose dedicated operating modes:

* **Stepped brightness (`brightnessSteps`):** When brightness is an integer step range `1..N` (e.g. `1..5`) rather than `10..1000`, set `"brightnessSteps": 5` so levels `1..5` map evenly to `20%..100%` in HomeKit (and `0%` turns the light off).
* **Enum colour temperature (`colorTempValues`):** When colour temperature is a discrete enum (e.g. `["Warmwhite", "Naturalwhite", "Coolwhite"]`) rather than a `0..1000` number, list the values ordered **warmest to coolest** in `colorTempValues` (array or comma-separated string). HomeKit's colour-temperature wheel and presets map directly onto those enum values.
* **Fan operating modes (`dpFanMode`, `fanModes`, `fanModeNormalCommand`):** Point `dpFanMode` at the mode enum DP (e.g. `2` with `Normal`, `ECO`, `Sleep`) to expose `ECO Mode` and `Sleep Mode` switches inside the fan accessory. Turning an active mode switch off (or changing the manual fan speed) returns the fan to `fanModeNormalCommand` (default `"Normal"`).
* **Independent power & speed writes (`useMultiState: false`):** Setting `"useMultiState": false` makes toggling fan power write only `dpFanOn` (preserving the fan's last speed on the controller and avoiding slider race conditions when turning on to a specific speed in Apple Home).

```json5
{
    "type": "FanLight",
    "name": "Skyfan DC",
    "manufacturer": "Ventair",
    "model": "Skyfan DC",
    "id": "01265300xxxxxxxxxxxx",
    "key": "0123456789abcdef",

    "dpFanOn": 1,
    "dpFanMode": 2,
    "dpRotationSpeed": 3,
    "dpFanDirection": 8,
    "dpLightOn": 15,
    "dpBrightness": 16,
    "dpColorTemp": 19,

    "maxSpeed": 5,
    "brightnessSteps": 5,
    "colorTempValues": ["Warmwhite", "Naturalwhite", "Coolwhite"],
    "fanModes": ["ECO", "Sleep"],
    "useStrings": false,
    "useMultiState": false
}
```

### Irrigation Systems / Sprinklers

Multi-valve Tuya irrigation/sprinkler controllers (the battery-powered Wi-Fi "faucet timers" that expose several `switch_*` valves and a `battery_percentage`) are exposed as a single, fully-fledged HomeKit **Irrigation System** accessory:

* one **Irrigation System** tile that contains every zone,
* one **Valve** per zone (`ValveType = Irrigation`) — each with its own on/off, its own **Duration** picker and a live countdown,
* an optional **Battery** service (level, low-battery warning, and — for solar/USB-C rechargeable units that report it — live charging status),
* a **Leak Detected** characteristic on the system tile for controllers with a rain sensor (`rain_sensor_state`, DP `49`) — HomeKit reports a leak while it's raining, so you can be notified or automate on it.

Because these devices are slow to respond, all zone changes that happen close together — turning the whole system on/off, or running a scene that toggles several zones — are merged into a **single** Tuya command instead of a burst of them.

> **⚠️ Can't connect locally?** Most of these are battery-powered **"sleepy"** devices that **cannot be controlled over the LAN at all** — they sleep to save battery and only ever reach Tuya's cloud. If discovery never finds yours (or it won't connect), control it over the **[Tuya Cloud](https://github.com/adrianjagielak/homebridge-tuya-plus/blob/main/wiki/Tuya-Cloud-Setup.md)** instead: add cloud credentials once and set `"cloud": true` on the device. Everything below works the same — data-points are just addressed by their Tuya *code* (e.g. `switch_1`), which the plugin logs on startup.

```json5
// Cloud example (also needs a top-level "cloud" credentials block — see the Tuya Cloud Setup guide)
{
    "name": "Garden Irrigation",
    "type": "IrrigationSystem",
    "id": "bfae6739xxxxxxxxxxxxxx",   // the cloud Device ID
    "cloud": true,
    "valveCount": 4
}
```

#### Minimal Configuration

The defaults match the common 4-zone layout (valves A–D on data-points `1`–`4`, battery on `46`):

```json5
{
    "name": "Garden Irrigation",
    "type": "IrrigationSystem",
    "manufacturer": "Generic",
    "model": "4-Zone Water Timer",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef"
}
```

#### Per-zone timers and "indefinite" mode

Each zone has its own **Duration**. When a zone is switched on it runs for that duration and is then closed automatically. Two mechanisms enforce this together:

* a **software timer** in the plugin drives HomeKit's live countdown and the precise (sub-minute) shut-off while Homebridge is connected — it also closes a zone that was switched on at the device or that was already running when Homebridge restarted; and
* the device's **own countdown timer**, when the controller exposes one (`countdown_1..n`, DP `17..` by default). When a zone is switched **on**, its run length (whole minutes) is sent to the hardware countdown in the *same command* as the switch, so the valve still closes on schedule **even if Homebridge or the network drops out while it's running** — the hardware closes itself. This is on by default whenever the device reports these data-points; set `nativeCountdown: false` to fall back to the software timer alone.

> On these controllers the countdown is **not** a passive setting — *writing it starts a run and opens the zone*. So the plugin only ever sets it while switching a zone on (or for a zone that's already running); it is **never** written on connect or while a zone is off. The two mechanisms are belt-and-suspenders: the hardware countdown handles the offline case, and the software timer still switches the zone off after its Duration if the hardware countdown is unreliable. A zone switched on at the device with no usable countdown is given one (so it still auto-closes offline); a valid countdown the device set itself (e.g. a duration chosen in the Tuya app) is left alone.

If a zone can't be switched off because the device is offline or doesn't respond, the plugin logs a warning, keeps showing the zone as on and sends "off" again until the zone is closed, you start a new run, or the zone's own countdown has ended.

* Set a zone's duration to **`0`** to make it run **indefinitely** (until it is switched off again) — handy for long, manual watering tasks. (No finite hardware countdown is sent, so the device won't auto-close it either.)
* The hardware countdown is whole **minutes**, capped by the device at **120 min**; HomeKit's Duration is in seconds. The value written is bounded by `maxDuration` (default `7200`s = 120 min) — lower `maxDuration` to e.g. `3600` to cap zone runs at 60 minutes.
* Apple's Home app only offers duration presets up to **1 hour**. For longer runs (up to `maxDuration`) or to preset "indefinite" zones, set `defaultDuration` / the per-valve `defaultDuration` in the config, or use the Eve app.

#### Master ("toggle all") switch

Switching the whole Irrigation System tile **off** closes every open zone, and switching it **on** opens every zone — each as one combined command (mirroring the physical "all" button many of these controllers have). Either direction can be disabled with `masterTurnsOffAllZones` / `masterTurnsOnAllZones`.

#### Rain sensor

Controllers with a rain sensor report it on `rain_sensor_state` (DP `49`, an enum of `rain` / `no_rain`). The plugin surfaces this as a **Leak Detected** characteristic **on the Irrigation System tile itself** — `rain` reads as "leak detected", anything else as "no leak". HomeKit can then show the rainfall state and drive notifications or automations from it (e.g. skip a watering scene while it's raining).

It's deliberately carried on the system tile rather than as a separate sensor accessory: a standalone sensor makes the Home app split the sprinkler into sub-accessories and blocks control from the main tile. There's nothing to turn on — it's present by default, and stays "no leak" on controllers that don't report a rain sensor. The data-point defaults to DP `49` and can be remapped with `dpRainState` (e.g. to the `rain_sensor_state` code on a cloud device).

#### Full Configuration

```json5
{
    "name": "Garden Irrigation",
    "type": "IrrigationSystem",
    "manufacturer": "Generic",
    "model": "4-Zone Water Timer",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* --- Zones --- */
    /* Simple: number of valves on sequential data-points 1, 2, 3, … */
    "valveCount": 4,
    /* …or, for custom names / non-sequential data-points, define them explicitly
       (this overrides valveCount). defaultDuration is in seconds; 0 = indefinite.
       dpCountdown is the device's built-in auto-off timer for the zone; it
       defaults to the switch dp + 16 (so switch 1 → countdown 17) and only needs
       setting for code-addressed or non-standard zones. */
    "valves": [
        { "name": "Front Lawn", "dp": 1, "defaultDuration": 900 },
        { "name": "Back Lawn",  "dp": 2, "defaultDuration": 900 },
        { "name": "Flower Beds","dp": 3, "defaultDuration": 600 },
        { "name": "Drip Line",  "dp": 4, "defaultDuration": 0, "dpCountdown": 20 }
    ],

    /* --- Timers --- */
    "defaultDuration": 600,   /* default per-zone run time, seconds (0 = indefinite) */
    "maxDuration": 7200,      /* upper bound advertised to HomeKit, seconds */
    "nativeCountdown": true,  /* mirror durations to the device's own countdown timer
                                 (countdown_1.., DP 17..) so zones still auto-close
                                 offline; set false for software-timer-only */

    /* --- Master switch behaviour --- */
    "masterTurnsOnAllZones": true,
    "masterTurnsOffAllZones": true,
    "commandDebounce": 500,   /* ms window for merging zone changes into one command */

    /* --- Rain sensor (shown as Leak Detected on the system tile) --- */
    "dpRainState": 49,   /* enum rain/no_rain DP; omit to use the default, or if not reported */

    /* --- Battery (omit / set noBattery:true if mains-powered) --- */
    "dpBattery": 46,
    "lowBatteryThreshold": 20,
    "dpCharging": 101,   /* boolean charging-status DP (solar / USB-C); omit if not reported */
    /* "noBattery": true, */
}
```

### Air Purifiers
Air purifiers exposed as a HomeKit Air Purifier with on/off, an auto mode, fan-speed control and (optionally) an air-quality sensor. The data-points are fixed; only the options below are configurable.

```json5
{
    "name": "My Air Purifier",
    "type": "AirPurifier",
    "manufacturer": "Proscenic",
    "model": "A8",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Map the fan speed onto a fixed number of discrete steps instead of a
       continuous slider. Some firmwares need this for speed changes to
       register. Default: off (continuous) */
    "noRotationSpeed": true,

    /* Number of discrete speed steps to use when noRotationSpeed is set (1–99).
       Has no effect unless noRotationSpeed is enabled. Default: 100 */
    "fanSpeedSteps": 3,

    /* Override the device's "auto" mode phrase (case-sensitive). Default: "AUTO" */
    "cmdAuto": "AUTO",

    /* Add an Air Quality sensor service (PM2.5 / air-quality level). Default: false */
    "showAirQuality": true,

    /* Name for the air-quality sensor service. Default: "Air Quality" */
    "nameAirQuality": "Air Quality",

    /* This device has no child-lock data-point. Default: false */
    "noChildLock": true
}
```

### Dehumidifiers
Dehumidifiers exposed as a HomeKit Humidifier/Dehumidifier with a target-humidity slider, current humidity and temperature, and optional fan-speed and child-lock controls. The data-points default to the values below and can each be overridden for devices that number them differently.

```json5
{
    "name": "My Dehumidifier",
    "type": "Dehumidifier",
    "manufacturer": "Generic",
    "model": "Smart Dehumidifier",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Target-humidity bounds advertised to HomeKit, in %. Defaults: 40 / 80 */
    "minHumidity": 40,
    "maxHumidity": 80,

    /* Target-humidity step, in %. Default: 5 */
    "humiditySteps": 5,

    /* This device has no fan-speed control. Default: false */
    "noSpeed": true,

    /* Fan-speed slider bounds and step. Defaults: 1 / 2 / 1 */
    "minSpeed": 1,
    "maxSpeed": 2,
    "speedSteps": 1,

    /* For devices whose fan speed is a word rather than a number: the values,
       lowest first. The slider then has one stop per value and minSpeed /
       maxSpeed / speedSteps are ignored. */
    "fanSpeedValues": ["low", "high"],

    /* This device has no child-lock data-point — hides the lock control entirely. Default: false */
    "noChildLock": true,

    /* Keep the child-lock control visible but make toggling it a no-op
       (useful if the device exposes the lock DP but doesn't honour writes). Default: false */
    "noLock": true,

    /* Data-point overrides. Defaults shown. The older `dps<Name>` spelling
       (e.g. "dpsHumidity") is still accepted. */
    "dpActive": 1,
    "dpHumidity": 4,              /* target humidity */
    "dpFanSpeed": 6,
    "dpChildLock": 7,
    "dpTankState": 11,
    "dpCurrentTemperature": 103,
    "dpCurrentHumidity": 104
}
```

For example, a Pro Breeze 20L compressor dehumidifier reports power on DP 1, target humidity (30–80%) on 2, fan speed as `"low"`/`"high"` on 4, room humidity on 6, room temperature on 7 and child lock on 16:

```json5
{
    "name": "Dehumidifier",
    "type": "Dehumidifier",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",
    "minHumidity": 30,
    "dpHumidity": 2,
    "dpFanSpeed": 4,
    "fanSpeedValues": ["low", "high"],
    "dpCurrentHumidity": 6,
    "dpCurrentTemperature": 7,
    "dpChildLock": 16
}
```

### Oil Diffusers / Humidifiers
Aroma diffusers and humidifiers with mist on/off, mist intensity (speed) and an optional colour light. Mode/colour command phrases vary by manufacturer and are auto-detected for several known brands (BelleLife, Geeni, Asakuki); override them only if your device differs.

```json5
{
    "name": "My Diffuser",
    "type": "OilDiffuser",
    "manufacturer": "Generic",
    "model": "Aroma Diffuser",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Data-point for the mist (humidifier) on/off. Default: "1" */
    "dpActive": 1,

    /* Data-point for mist intensity / speed. Default: "2" */
    "dpRotationSpeed": 2,

    /* Number of mist-intensity steps. Default: 2 */
    "maxSpeed": 2,

    /* Data-point for the light on/off. Default: "5" */
    "dpLight": 5,

    /* Data-point for light mode (white vs colour). Default: "6" */
    "dpMode": 6,

    /* Data-point for light colour / brightness value. Default: "8" */
    "dpColor": 8,

    /* Data-point for a colour-temperature value, if your diffuser reports one.
       Unset by default: these diffusers have no such data-point, and HomeKit's
       temperature slider is served by writing the matching colour instead. */
    "dpColorTemperature": 4,

    /* Data-point for the water-level status. Default: "9" */
    "dpWaterLevel": 9,

    /* Override the white / colour mode phrases if your device disagrees
       (both British "cmdColour" and American "cmdColor" are accepted).
       Defaults: "white" / "colour" */
    "cmdWhite": "white",
    "cmdColor": "colour"
}
```

### Water Valves / Single Sprinklers
A single irrigation/shower/faucet valve exposed as a HomeKit Valve, with an optional auto-shutoff run timer. For multi-zone controllers use `IrrigationSystem` instead.

If the valve is offline or doesn't respond when the timer ends, the plugin logs a warning, keeps showing the valve as on and sends "off" again until the valve is closed or you start a new run. If your valve has its own countdown, set `dpCountdown`: it then closes on time even while it's offline.

```json5
{
    "name": "My Valve",
    "type": "watervalve",
    "manufacturer": "Generic",
    "model": "Smart Water Valve",
    "id": "032000123456789abcde",
    "key": "0123456789abcdef",

    /* Additional parameters to override defaults only if needed */

    /* Data-point for the valve on/off. Default: "1" */
    "dpPower": 1,

    /* HomeKit valve type. One of "IRRIGATION", "SHOWER_HEAD", "WATER_FAUCET"
       (case-sensitive); anything else shows as a generic valve. Default: generic */
    "valveType": "IRRIGATION",

    /* Default run time, in seconds, when the valve is switched on. Default: 600 */
    "defaultDuration": 600,

    /* Don't expose the run timer (Set/Remaining Duration) at all. Default: false */
    "noTimer": false,

    /* Data-point of the device's own countdown, in seconds (often `countdown_1`).
       When set, the device runs the timer instead of Homebridge: a run started in
       HomeKit writes it (the device shows it and turns off by itself), and a
       countdown set from the Tuya app or the device shows up in HomeKit.
       Turning on without a countdown (e.g. the physical button) runs until
       turned off. Default: unset (Homebridge runs the timer) */
    "dpCountdown": 7,

    /* Longest duration offered to HomeKit, in seconds; match the device's
       countdown limit. Only used with dpCountdown. Default: 3600 */
    "maxDuration": 7200
}
```
