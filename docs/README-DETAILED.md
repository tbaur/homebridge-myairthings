# Detailed documentation

The [README](../README.md) covers installation. This page covers settings and behavior. The Airthings API calls are in [API.md](API.md).

- [Settings](#settings)
- [Services](#services)
- [Air quality tile](#air-quality-tile)
- [Stale readings](#stale-readings)
- [Removal](#removal)
- [Logs](#logs)
- [PagerDuty](#pagerduty)
- [Troubleshooting](#troubleshooting)

## Settings

| Field | Default | Meaning |
| --- | --- | --- |
| `name` | My Airthings | Shown in the Homebridge log. |
| `clientId` | | From an API client on the Airthings consumer dashboard. |
| `clientSecret` | | From the same API client. |
| `refreshInterval` | 300 | Seconds between polls, from 60 to 3600. A value outside that range uses the nearest limit. A sample goes stale after three hours, so polls are never further apart than one hour. |
| `co2DetectedThreshold` | 1000 | CO₂ in ppm at which the carbon dioxide sensor reports detected, from 400 to 5000. It does not change the air quality tile. |
| `debug` | false | Logs a summary line after each poll. Homebridge shows it only in debug mode. |
| `diagnosticsInterval` | 0 | Seconds between health lines, up to 3600. 0 is off. Values from 1 to 29 use 30. |
| `pagerdutySignals` | false | Write alert conditions for homebridge-pagerduty. See [PagerDuty](#pagerduty). |

The environment variables `AIRTHINGS_CLIENT_ID` and `AIRTHINGS_CLIENT_SECRET` override `clientId` and `clientSecret` when they are set. The log says at startup when one of them is used.

With no client id and no client secret, or with a value it cannot use, the plugin does not start. Cached accessories then stay in their rooms and show No Response until the config is fixed.

## Services

Each monitor is one accessory in the Sensor category. HomeKit has no air quality category. Air Quality is the primary service, and the other services are linked to it, so the Home app shows one tile. A service is added when the monitor's device list entry includes that sensor and a sample has a value for it, so a sensor that has not reported yet is not shown as 0. The service then stays for as long as the monitor lists the sensor. The numbers on the Air Quality service, such as PM2.5 and VOC, are added in the same way. Battery is added once a sample includes a battery level, and then stays.

The accessory name is the monitor's name in the Airthings app, and the plugin updates it after a rename there. Characters HomeKit does not accept in a name, such as `#` or an emoji, become spaces. The plugin cannot see a name you set in the Home app. The model is the product name from Airthings, for example View Plus or Corentium Home 2.

| Reading | Apple Home | Eve |
| --- | --- | --- |
| Radon, short and long term | Not shown, but counts for the tile | Bq/m³ |
| Temperature, humidity | Own services | Same |
| CO₂ | Carbon dioxide service | Same |
| PM2.5 | On the Air Quality service | Same |
| VOC | µg/m³ on the Air Quality service | ppb |
| Air pressure | Not shown | hPa, on the temperature service, or on Air Quality when there is no temperature |
| Light | Light sensor | Same |
| Battery | Battery service | Same |
| PM1, mold risk, sound | Not shown | Not shown. Apps that list every characteristic show them |

Readings that HomeKit does not define are custom characteristics:

| Name | UUID | Source |
| --- | --- | --- |
| Radon | `b42e01aa-ade7-11e4-89d3-123b93f75cba` | Airthings |
| Radon Average | `b42e0a4c-ade7-11e4-89d3-123b93f75cba` | Airthings |
| Air Pressure | `e863f10f-079e-48ff-8f27-9c2605a29f52` | Eve |
| VOC | `e863f10b-079e-48ff-8f27-9c2605a29f52` | Eve |
| PM1 Density | `7c2a9e14-5b30-4d8f-9a61-2e0c8b4f6d13` | This plugin |
| Mold Risk | `1f6d3b80-9c24-4a57-8e10-5b7a2d9c0e46` | This plugin |
| Sound Level | `4e8b1c60-2a75-4f93-b1d8-6c0e9a3f5b27` | This plugin |

## Air quality tile

The tile matches the color that Airthings gives the monitor: Good is green, Fair is yellow, and Poor is red. As there, the worst reading decides. Radon, CO₂, VOC, PM2.5, PM1, and humidity count, as far as the monitor measures them. So smoke from a wildfire turns the tile to Poor although radon is low, and so does very humid or very dry air. Temperature, light, and sound do not count, because Airthings leaves them out too.

Radon is the short-term average, or the long-term average when the sample has no short-term value.

Each reading is rated with the ranges the Airthings app uses for that monitor. Those are the thresholds you set for the monitor in the app or, where you set none, Airthings' defaults, which can depend on your country. A value that none of those ranges covers has no rating and does not count. A change in the app reaches the tile within six hours, or at the next restart.

Until the plugin has read a monitor's ranges, the tile uses Airthings' published defaults:

| Reading | Good | Fair | Poor |
| --- | --- | --- | --- |
| Radon | under 100 Bq/m³ | 100 up to 150 | 150 and above |
| CO₂ | under 800 ppm | 800 up to 1000 | 1000 and above |
| PM2.5 | under 10 µg/m³ | 10 up to 25 | 25 and above |
| VOC | under 250 ppb | 250 up to 2000 | 2000 and above |
| Humidity | 30% up to 60% | 25% up to 30%, or 60% up to 70% | under 25%, or 70% and above |

A bad reading always counts, but the tile is Good only when no rated sensor is missing from the sample. A sensor that is missing could be the bad one, so the tile is then Unknown. When a sensor stops, Airthings keeps sending its last value. The plugin treats a value more than three hours older than the sample as missing. A new monitor needs some hours for its first radon value.

The log line for a change of the tile names the reading that caused it.

The ranges are kept with the accessory, so a restart, or a failed read of the ranges, does not change the tile.

`co2DetectedThreshold` sets the carbon dioxide sensor's detected state. It does not use the app's ranges.

## Stale readings

A sample older than three hours is inactive: the sensors keep the last numbers and report that they are not active. The accessory changes at the three hour mark, without waiting for a poll. A sample with no timestamp, or one more than five minutes ahead of the Homebridge clock, is inactive too.

A sample older than 24 hours is not shown: every sensor of that monitor shows No Response until a new sample arrives. The Home app hardly shows that a sensor is inactive, so an old rating would otherwise look current for as long as an outage lasts. A sample with no timestamp, or one ahead of the clock, counts from when it arrived.

A poll that returns no sample for a monitor changes nothing: the last sample stays, and its age still decides. After three polls in a row that could not reach Airthings, or three in a row that Airthings rejected, every monitor goes inactive. The next good poll makes them active again.

When a new sample does not have a reading that an earlier sample had, the last number stays and its service is inactive until a sample has the reading again. For a number on the Air Quality service, such as PM2.5, the Air Quality service is inactive. The tile still shows a bad reading that the new sample has, and is Unknown otherwise. A temperature, humidity, carbon dioxide, light or battery sensor whose own number is older than 24 hours shows No Response, while the others go on. A number on the Air Quality service stays, inactive, so that one failed sensor does not hide a bad rating.

A restart changes none of this. The plugin keeps each monitor's last sample with its accessory, and when each number was measured, and those ages decide. A number whose age is not known shows No Response. If what was stored for an accessory cannot be read, the accessory shows No Response until Airthings answers.

## Removal

An accessory is removed only when three device lists in a row leave the monitor out. At the default interval, the third list comes about an hour after the first. If the monitor is in a list again before that, its accessory stays and the count starts again. A restart also starts the count again.

These never remove an accessory:

- A failed poll.
- An empty device list, for one account or for all of them. If you removed the last monitor from an account, remove its accessory in the Homebridge settings.
- A list with a device that has no readable serial number, or with an account that has no usable id. The missing monitor could be that one, so the list does not count.

## Logs

Startup:

```text
[My Airthings] Initializing My Airthings platform
[My Airthings] Loading cached accessory: Zone One
[My Airthings] Loading cached accessory: Zone Two
[My Airthings] homebridge-myairthings v1.3.0 → Airthings cloud, polling every 300s
[My Airthings] Restored accessory "Zone One" (View Plus 0000000001)
[My Airthings] Restored accessory "Zone Two" (View Plus 0000000002)
[My Airthings] Registering accessory "Zone Three" (Wave Mini 0000000003)
[My Airthings] Platform ready
[My Airthings] Zone One: Radon 45 Bq/m³, CO2 612 ppm, 20.9°C, 41%, Air good, Battery 87%, sampled 2 min ago (initial)
[My Airthings] Zone Two: Radon 12 Bq/m³, CO2 540 ppm, 21.4°C, 38%, Air good, Battery 92%, sampled 4 min ago (initial)
[My Airthings] Zone Three: VOC 120 ppb, 19.8°C, 44%, Air good, Battery 63%, sampled 1 min ago (initial)
```

The version line is the one a bug report needs most. It is logged before the first poll, so it is there even when Airthings cannot be reached. With `pagerdutySignals` on, `homebridge-pagerduty support is enabled …` comes after the `Initializing` line and any notes about the configuration.

`Restored` is an accessory taken over from the Homebridge cache, with its room and automations. `Registering` is a new one. The model and the serial number follow the name.

`Platform ready` means the first poll has finished. Each monitor's first reading follows it, marked `(initial)`. If the first poll fails, its error comes before `Platform ready`, and the accessory lines and the `(initial)` lines appear when Airthings answers.

After startup, a monitor that joins the account logs `Registering accessory`. A name changed in the Airthings app logs `Renamed accessory "Zone Two" → "Zone Five"`. The first device list that leaves a monitor out logs `"Zone Three" is not in the Airthings device list. It stays until 3 lists in a row leave it out`, and the third logs `Removing accessory "Zone Three", no longer in the Airthings account`.

Other lines:

| Line | When |
| --- | --- |
| `Airthings is unreachable: …` | The first failed poll of an outage. Repeats are debug lines. |
| `Airthings is reachable again after 4 failed polls (18 min)` | The first answer from Airthings after an outage or a rejected client. |
| `Airthings rejected the client credentials` | Once, when Airthings starts rejecting the client. |
| `Airthings rate limit reached. Retry in 60s` | The hourly request budget is spent. The plugin waits and continues. |
| `<name> inactive: <reason>` | Once, when a monitor goes inactive. |
| `<name> shows No Response: no sample from the last 24 hours` | Once, at the first poll after a monitor's last sample is 24 hours old. |
| `Airthings listed no monitors. …` | Once, when a device list is empty although there are accessories. They stay. |
| `"<name>" shows No Response until Airthings answers: …` | At startup, when what was stored for an accessory cannot be read. |
| `<name>: Radon 45 Bq/m³, CO2 612 ppm, 20.9°C, 41%, Air good, Battery 87%, sampled 2 min ago` | The first sample after startup, marked `(initial)`, then each time a reading moves more than a small step since the last line. A reading that moved shows both values, as in `CO2 612 → 845 ppm`. |
| `<name>: Air good → poor (radon 160 Bq/m³)` | The tile changed. The reading in brackets caused it. |
| `<name>: CO2 at or above 1000 ppm (1040)` | CO₂ crossed `co2DetectedThreshold`, in either direction. |
| `<name>: could not read the Airthings rating ranges: …` | The first failed read of a monitor's ranges. The tile keeps the last ranges, or the built-in bands. `… read again` follows when a read succeeds. |
| `<name>: Airthings rating ranges changed` | The ranges for a monitor changed in the Airthings app. |
| `<name>: battery low (9%)` | The battery crossed the low level, recovered, or fell another step. |
| `<name>: sample is 47 min old` | Samples stopped arriving at the monitor's usual rate. `new sample after …` follows when they resume. |
| `poll failed: …` | A fault inside the plugin. The sensors go inactive until the next good poll. |
| `Poll ok: …` | A debug summary after each successful poll, when `debug` is on. |
| `Health: healthy \| devices 2/2 \| rest live \| api p50 80ms p95 120ms (req 1, err 0)` | Every `diagnosticsInterval` seconds. `req` and `err` count polls and failed polls since the previous line, and the times are poll durations. `Diagnostics start` and `Diagnostics stop` lines show totals. |

Values from Airthings, such as monitor names, are cleaned before they are logged. The client secret and access token are never logged.

## PagerDuty

The plugin can page through [homebridge-pagerduty](https://github.com/tbaur/homebridge-pagerduty). It is off until you turn it on, and it needs Node 22.13 or later. On an older Node 22 the plugin logs one warning and runs without it.

1. Turn on **Send Signals to PagerDuty** (`pagerdutySignals`) in this plugin's settings, and restart Homebridge.
2. In homebridge-pagerduty's settings, allow homebridge-myairthings to page, and restart Homebridge again. [Let a plugin page](https://github.com/tbaur/homebridge-pagerduty/blob/main/docs/SIGNALS.md#let-a-plugin-page) explains the options.

Each condition opens a PagerDuty alert while it is present and resolves it when it clears:

| Signal | Severity | Active when |
| --- | --- | --- |
| `auth-failed` | error | Airthings rejects the client id or secret |
| `cloud-offline` | error | Three polls in a row could not reach Airthings |
| `stale.<serial>` | warning | Airthings answers, but that monitor has no sample newer than three hours. The serial is lowercase |

While `auth-failed` or `cloud-offline` is active, every `stale.<serial>` signal is off, so one outage is one page. A rate limit neither opens nor clears a page. Shutting down Homebridge does not clear a page. When a monitor leaves your Airthings account, no page opens for it, and one that is already open resolves when [its accessory is removed](#removal). A page for a monitor that has no accessory resolves with the next device list.

## Troubleshooting

1. **`no client credentials set; My Airthings is not started`.** Add the client id and secret in the plugin settings, then restart Homebridge.
2. **`platform disabled; cached accessories kept`.** A setting could not be used. The lines before it name the setting.
3. **`Airthings rejected the client credentials`.** Check the client id and secret, and that the client still exists in the Airthings dashboard. If you create a new client, update the settings and restart.
4. **`Airthings is unreachable`.** A network failure, a response the plugin could not read, or an Airthings server error. The plugin keeps polling at the normal interval.
5. **`Airthings rate limit reached`.** Airthings allows a limited number of requests an hour per account, shared with anything else that uses the same account. The plugin waits and continues. A longer `refreshInterval` uses fewer requests.
6. **A monitor disappeared from Home.** Three device lists in a row did not have it. See [Removal](#removal).
7. **A reading looks old.** Some monitors upload only every hour or so. See [Stale readings](#stale-readings).
8. **No pages arrive.** Check that `pagerdutySignals` is on, that the startup log has `homebridge-pagerduty support is enabled`, and that homebridge-pagerduty allows this plugin. A line saying `PagerDuty signals need Node 22.13 or later` means this Node version cannot write signals.
