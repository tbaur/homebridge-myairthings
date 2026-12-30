# Detailed documentation

The [README](../README.md) shows you how to install the plugin. This page explains every setting and how the plugin behaves. If you want to know which Airthings API calls it makes, see [API.md](API.md).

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
| `name` | My Airthings | The name you see in the Homebridge log. |
| `clientId` | | From an API client on the Airthings consumer dashboard. |
| `clientSecret` | | From the same API client. |
| `refreshInterval` | 300 | How many seconds to wait between polls, from 60 to 3600. If you enter less or more, the plugin uses the nearest limit. A sample goes stale after three hours, so polls are never more than an hour apart. |
| `co2DetectedThreshold` | 1000 | The CO₂ level, in ppm, at which the carbon dioxide sensor reports high carbon dioxide, from 400 to 5000. It doesn't change the air quality tile. |
| `debug` | false | Logs a summary line after each poll. You only see it when Homebridge runs in debug mode. |
| `diagnosticsInterval` | 0 | How many seconds to wait between health lines, up to 3600. 0 turns them off. If you enter 1 to 29, the plugin uses 30. |
| `pagerdutySignals` | false | Tells homebridge-pagerduty when readings stop arriving, so it can page you. See [PagerDuty](#pagerduty). |

If you set the environment variables `AIRTHINGS_CLIENT_ID` and `AIRTHINGS_CLIENT_SECRET`, the plugin uses those instead of `clientId` and `clientSecret`. Each one works on its own. The log tells you at startup when either one is used.

The plugin doesn't start if the client id and secret are missing, or if there's a value it can't use. Your accessories stay in their rooms and show No Response until you fix the config.

## Services

Each monitor is one accessory in the Sensor category, because HomeKit doesn't have a category for air quality. Air Quality is the main service and the others are linked to it, so the Home app shows one tile.

A service appears once Airthings lists that sensor for the monitor and a sample has a value for it. That way, a sensor that hasn't reported yet doesn't show up as 0. After that, the service stays for as long as the monitor lists the sensor. The numbers on the Air Quality service, such as PM2.5 and VOC, work the same way. Battery appears once a sample includes a battery level, and then it stays.

The accessory gets its name from the Airthings app, and if you rename the monitor there, the new name shows up here too. HomeKit doesn't accept some characters in a name, such as `#` or an emoji, so those become spaces. The plugin can't see a name you set in the Home app. The model is the product name from Airthings, such as View Plus or Corentium Home 2.

| Reading | Apple Home | Eve |
| --- | --- | --- |
| Radon, short and long term | Not shown, but it counts for the tile | Bq/m³ |
| Temperature, humidity | Own services | Same |
| CO₂ | Carbon dioxide service | Same |
| PM2.5 | On the Air Quality service | Same |
| VOC | µg/m³ on the Air Quality service | ppb |
| Air pressure | Not shown | hPa, on the temperature service, or on Air Quality if there's no temperature |
| Light | Light sensor | Same |
| Battery | Battery service | Same |
| PM1, mold risk, sound | Not shown | Not shown, but you can see them in apps that list every characteristic |

HomeKit has no characteristic for some readings, so the plugin uses custom ones:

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

The tile matches the color that Airthings gives the monitor: Good is green, Fair is yellow, and Poor is red. As in the app, the worst reading decides. Radon, CO₂, VOC, PM2.5, PM1, and humidity count, if the monitor measures them. That means wildfire smoke turns the tile to Poor even when radon is low, and so does very humid or very dry air. Temperature, light, and sound don't count, because Airthings leaves them out too.

For radon, the plugin uses the short-term average, or the long-term one if the sample doesn't have a short-term value.

Each reading is rated with the same ranges that the Airthings app uses for that monitor. Those are the limits you set in the app. If you haven't set any, they're Airthings' defaults, which can depend on your country. If a value isn't in any of those ranges, it has no rating and doesn't count. When you change a limit in the app, the tile follows within six hours, or when you restart Homebridge.

Until the plugin has read a monitor's ranges, it uses the defaults that Airthings publishes:

| Reading | Good | Fair | Poor |
| --- | --- | --- | --- |
| Radon | under 100 Bq/m³ | 100 up to 150 | 150 and above |
| CO₂ | under 800 ppm | 800 up to 1000 | 1000 and above |
| PM2.5 | under 10 µg/m³ | 10 up to 25 | 25 and above |
| VOC | under 250 ppb | 250 up to 2000 | 2000 and above |
| Humidity | 30% up to 60% | 25% up to 30%, or 60% up to 70% | under 25%, or 70% and above |

A bad reading always counts. But the tile only says Good if every rated sensor is in the sample. If one is missing, it could be the bad one, so the tile says Unknown instead. When a sensor stops working, Airthings keeps sending its last value, so the plugin treats a value as missing once it's more than three hours older than the sample. A new monitor needs some hours before it has its first radon value.

When the tile changes, the log tells you which reading caused it.

The plugin saves the ranges with the accessory, so the tile doesn't change if you restart, or if the plugin can't read the ranges for a while.

`co2DetectedThreshold` is separate. It only decides when the carbon dioxide sensor reports high carbon dioxide, and it doesn't use the ranges from the app.

## Stale readings

Once a sample is more than three hours old, the sensors keep their last numbers but report that they're not active. That happens right at the three hour mark, without waiting for a poll. A sample is also inactive if it has no timestamp, or if it's more than five minutes ahead of the clock on your Homebridge machine.

Once a sample is more than 24 hours old, every sensor of that monitor shows No Response until a new sample arrives. The Home app barely shows that a sensor is inactive, so without this, an old rating would look current for as long as an outage lasts. If a sample has no timestamp, or is ahead of the clock, the 24 hours start when it arrived.

If a poll has no sample for a monitor, nothing changes. The last sample stays, and its age still decides. If the plugin can't reach Airthings three times in a row, or Airthings rejects it three times in a row, every monitor goes inactive. The next good poll makes them active again.

Sometimes a new sample is missing a reading that an earlier one had. In that case the last number stays, and its service is inactive until a sample has the reading again. For a number on the Air Quality service, such as PM2.5, it's the Air Quality service that goes inactive. The tile still shows a bad reading if the new sample has one, and otherwise it says Unknown.

If the number of a temperature, humidity, carbon dioxide, light, or battery sensor is more than 24 hours old, that sensor shows No Response while the others carry on. A number on the Air Quality service stays there, inactive, so that one broken sensor doesn't hide a bad rating.

A restart doesn't change any of this. The plugin saves each monitor's last sample with its accessory, along with the time each number was measured, and goes by those times. If the age of a number isn't known, that number shows No Response. If the plugin can't read what it saved for an accessory, the accessory shows No Response until Airthings answers.

## Removal

The plugin only removes an accessory when Airthings leaves the monitor out of its device list three times in a row. With the default interval, the third list comes about an hour after the first. If the monitor is back before then, its accessory stays and the count starts over. A restart starts the count over too.

These never remove an accessory:

- A failed poll.
- An empty device list, for one account or for all of them. If you've really removed the last monitor from an account, remove its accessory in the Homebridge settings.
- A list where a device has no readable serial number, or where an account has no usable id. That could be the missing monitor, so the list doesn't count.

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

If you report a bug, the line with the version is the most useful one. It's logged before the first poll, so it's there even if Airthings can't be reached. If you've turned on `pagerdutySignals`, you also see `homebridge-pagerduty support is enabled …`, after the `Initializing` line and any notes about your config.

`Restored` means that Homebridge already knew the accessory, so it kept its room and automations. `Registering` means it's new. After the name, you see the model and the serial number.

`Platform ready` means the first poll is done. After it, you see each monitor's first reading, marked `(initial)`. If the first poll fails, you see its error before `Platform ready`, and the accessory lines and the `(initial)` lines come later, when Airthings answers.

Later on, you see `Registering accessory` when you add a monitor to your account, and `Renamed accessory "Zone Two" → "Zone Five"` when you rename one in the Airthings app. The first time a monitor is missing from the device list, you see `"Zone Three" is not in the Airthings device list. It stays until 3 lists in a row leave it out`. The third time, you see `Removing accessory "Zone Three", no longer in the Airthings account`.

Other lines:

| Line | When |
| --- | --- |
| `Airthings is unreachable: …` | The first poll that fails in an outage. After that, you only see it in debug mode. |
| `Airthings is reachable again after 4 failed polls (18 min)` | The first answer from Airthings after an outage or a rejected client. |
| `Airthings rejected the client credentials` | Once, when Airthings starts rejecting the client. |
| `Airthings rate limit reached. Retry in 60s` | You've used up the requests for this hour. The plugin waits, then carries on. |
| `<name> inactive: <reason>` | Once, when a monitor goes inactive. |
| `<name> shows No Response: no sample from the last 24 hours` | Once, at the first poll after a monitor's last sample turns 24 hours old. |
| `Airthings listed no monitors. …` | Once, when a device list is empty but you do have accessories. They stay. |
| `"<name>" shows No Response until Airthings answers: …` | At startup, when the plugin can't read what it saved for an accessory. |
| `<name>: Radon 45 Bq/m³, CO2 612 ppm, 20.9°C, 41%, Air good, Battery 87%, sampled 2 min ago` | The first sample after startup, marked `(initial)`, then each time a reading has moved by more than a small step since the last line. If a reading moved, you see both values, as in `CO2 612 → 845 ppm`. |
| `<name>: Air good → poor (radon 160 Bq/m³)` | The tile changed. The reading in brackets is what caused it. |
| `<name>: CO2 at or above 1000 ppm (1040)` | CO₂ went above or below `co2DetectedThreshold`. |
| `<name>: could not read the Airthings rating ranges: …` | The first time the plugin can't read a monitor's ranges. The tile keeps using the last ones, or the built-in defaults. You see `… read again` once it works. |
| `<name>: Airthings rating ranges changed` | The limits for a monitor changed in the Airthings app. |
| `<name>: battery low (9%)` | The battery got low, recovered, or dropped another step. |
| `<name>: sample is 47 min old` | The monitor hasn't sent samples as often as it usually does. You see `new sample after …` when they start again. |
| `poll failed: …` | Something went wrong inside the plugin. The sensors go inactive until the next good poll. |
| `Poll ok: …` | After each poll that works, if `debug` is on and Homebridge runs in debug mode. |
| `Health: healthy \| devices 2/2 \| rest live \| api p50 80ms p95 120ms (req 1, err 0)` | Every `diagnosticsInterval` seconds. `req` and `err` count the polls and the failed polls since the last line, and the times say how long the polls took. The `Diagnostics start` and `Diagnostics stop` lines show totals. |

The plugin cleans up anything that comes from Airthings, such as monitor names, before it goes in the log. It never logs the client secret or the access token.

## PagerDuty

The plugin can page you through [homebridge-pagerduty](https://github.com/tbaur/homebridge-pagerduty). It's off until you turn it on, and it needs Node 22.13 or later. On an older Node 22, the plugin logs one warning and works without it.

1. Turn on **Send Signals to PagerDuty** (`pagerdutySignals`) in this plugin's settings, and restart Homebridge.
2. In homebridge-pagerduty's settings, allow homebridge-myairthings to page, and restart Homebridge again. [Let a plugin page](https://github.com/tbaur/homebridge-pagerduty/blob/main/docs/SIGNALS.md#let-a-plugin-page) explains the options.

Each of these opens a PagerDuty alert when it starts, and resolves the alert when it's over:

| Signal | Severity | Active when |
| --- | --- | --- |
| `auth-failed` | error | Airthings rejects the client id or secret |
| `cloud-offline` | error | The plugin couldn't reach Airthings three times in a row |
| `stale.<serial>` | warning | Airthings answers, but that monitor has no sample from the last three hours. The serial number is in lowercase |

While `auth-failed` or `cloud-offline` is active, all the `stale.<serial>` signals are off, so you get one page for one outage. Hitting the rate limit doesn't open a page or clear one, and neither does shutting down Homebridge.

If you remove a monitor from your Airthings account, you don't get a page for it. If there's already one open, it resolves when [the accessory is removed](#removal). If a page is for a monitor that has no accessory, it resolves with the next device list.

## Troubleshooting

1. **`no client credentials set; My Airthings is not started`.** Add the client id and secret in the plugin settings, then restart Homebridge.
2. **`platform disabled; cached accessories kept`.** There's a setting the plugin can't use. The lines before this one say which.
3. **`Airthings rejected the client credentials`.** Check the client id and secret, and make sure the client is still in the Airthings dashboard. If you create a new one, update the settings and restart Homebridge.
4. **`Airthings is unreachable`.** Your network is down, Airthings has a problem, or it sent something the plugin couldn't read. The plugin keeps trying at the normal interval.
5. **`Airthings rate limit reached`.** Airthings allows only 120 requests an hour for each account, and anything else that uses your account counts too. The plugin waits, then carries on. If it keeps happening, make `refreshInterval` longer.
6. **A monitor disappeared from Home.** Airthings left it out of its device list three times in a row. See [Removal](#removal).
7. **A reading looks old.** Some monitors only send their readings every hour or so. See [Stale readings](#stale-readings).
8. **No pages arrive.** Check that `pagerdutySignals` is on, that you see `homebridge-pagerduty support is enabled` when Homebridge starts, and that homebridge-pagerduty allows this plugin. If you see `PagerDuty signals need Node 22.13 or later`, your version of Node is too old for this.
