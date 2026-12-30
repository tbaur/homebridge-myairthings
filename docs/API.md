# Airthings consumer API

These are the calls the plugin makes, and how it reads the answers. For the paths, payload fields, and rate-limit headers, see Airthings' own [OpenAPI description](https://consumer-api.airthings.com/openapi.yaml). For what the plugin then shows in HomeKit, see [README-DETAILED.md](README-DETAILED.md).

The plugin only uses the consumer API, and it never writes anything to Airthings.

## Calls

| Call | Method and URL |
| --- | --- |
| Token | `POST https://accounts-api.airthings.com/v1/token` |
| Accounts | `GET https://consumer-api.airthings.com/v1/accounts` |
| Devices | `GET https://consumer-api.airthings.com/v1/accounts/{accountId}/devices` |
| Sensors | `GET https://consumer-api.airthings.com/v1/accounts/{accountId}/sensors?unit=metric&pageNumber={n}` |
| Thresholds | `GET https://consumer-api.airthings.com/v1/accounts/{accountId}/devices/{serialNumber}/thresholds?unit=metric` |

The token request is the client-credentials body from the [Airthings authorization guide](https://consumer-api-doc.airthings.com/docs/api/authorization), sent as JSON with the scope `read:device:current_values`. The client id and secret never go in a URL. The plugin uses the same access token until a minute before it expires, and sends it as `Authorization: Bearer` with the other calls.

An account id only goes in a URL if it's 1 to 128 letters, digits, `_`, or `-`, so it can't change the path. A serial number only goes in a URL if it's 4 to 32 letters or digits. It's used just as the device list sent it.

## Devices

The plugin reads `serialNumber`, `name`, `type`, `productName`, and `sensors` from each device.

- `serialNumber` is the accessory's identity. The plugin makes the HomeKit UUID from `homebridge-myairthings:` plus the serial number in lowercase. If a serial number isn't 4 to 32 letters or digits, the plugin skips the device and logs it.
- `productName`, such as Corentium Home 2, is the model. If it's missing, the model comes from `type`: `VIEW_PLUS` becomes View Plus. Some types are internal code names, such as `RAVEN_RADON` for the Corentium Home 2, so `productName` comes first.
- `sensors` decides which services the accessory gets. If the list is empty, there's nothing to show. If the field is missing, the plugin keeps the last list it had for that serial number, even after a restart. A device without a sensor that the plugin knows doesn't get an accessory.

The plugin skips an account that has no usable id, and logs it. If it skipped an account, or a device had no readable serial number, the list isn't complete, and it never counts toward [removing an accessory](README-DETAILED.md#removal).

## Samples

Each record has `serialNumber`, `recordedAt`, `batteryPercentage`, and a list of `sensorType`, `value`, `unit`, and `recordedAt`. If a sensor is missing from the newest sample, Airthings still sends its earlier value, with its own earlier `recordedAt`. That's why the plugin leaves out a value that's more than three hours older than its sample. If `recordedAt` is missing or can't be read, the plugin uses the deprecated `recorded` field instead. That field has no time zone, so the plugin reads it as UTC.

| `sensorType` | Unit read |
| --- | --- |
| `radonShortTermAvg`, `radonLongTermAvg` | Bq/m³. The plugin converts pCi/L |
| `temp` | °C. The plugin converts °F |
| `humidity` | % |
| `pressure` | hPa or mbar. The plugin converts Pa and inHg |
| `co2` | ppm |
| `voc` | ppb, or µg/m³ |
| `pm25`, `pm1` | µg/m³ |
| `mold` | index |
| `lux`, `light` | lux |
| `sla`, `soundLevel` | dB |

If a value is in a unit the plugin doesn't know, it skips the value and logs that once. If it doesn't know a sensor's name, it logs that once for each device, as unmapped.

HomeKit wants VOC as a mass, but Airthings reports ppb and doesn't publish a molar mass. So the plugin converts it as if it were isobutylene at 25 °C, which is the usual reference gas for VOC sensors. Eve gets the ppb value as it is.

## Thresholds

This call returns the ranges that the Airthings app uses to rate a monitor's readings as `GOOD`, `FAIR`, or `POOR`. They're the ranges set for that monitor in the app, or Airthings' defaults if none are set. For models where you can change the ranges in the app, the defaults depend on the country of the account.

- The plugin reads the ranges for `radonShortTermAvg`, `co2`, `pm25`, `pm1`, `voc`, and `humidity`, because those are the sensors that count for the tile. Airthings also sends ranges for `temp`, but temperature doesn't change the color of a monitor. A range includes its `from` and stops just before its `to`. `null` means that there's no limit on that side.
- The plugin converts the ranges in the same way as a sample. If a sensor's ranges are in a unit it can't convert, it uses Airthings' defaults. PM1 has no defaults. If a value is in a range with any other rating, the tile can't be Good.
- The plugin reads a monitor's ranges on the first poll, after the samples, and again every six hours. It only asks about monitors that have one of those sensors.
- If it can't read the ranges, it logs that once, keeps using the last ones, and tries again later. The poll itself still counts as a success. After a network failure, 408, or 5xx, it tries again in 30 minutes. After a 429, it waits as long as the answer says. After a 401, 403, other 4xx, or an answer it can't read, it tries again in six hours.
- It doesn't read ranges when there are 10 or fewer requests left in the hour. It also stops starting new reads once they've taken 15 seconds in one poll, so they don't hold back new samples. The next poll reads the monitors that are left.

[README-DETAILED.md](README-DETAILED.md#air-quality-tile) explains how the ranges set the tile.

## Rate limit and paging

Airthings allows 120 requests an hour for each account, and the account, device, sensor, and thresholds calls all count. Each poll reads one page of sensors per account. The plugin reads the account and device lists on the first poll, and then every sixth poll or when the last ones are 30 minutes old, whichever comes first. With the default interval of 300 seconds, that's about 16 requests an hour. With the minimum of 60 seconds, it's about 80. Thresholds add one request per monitor every six hours.

The plugin respects `X-RateLimit-Remaining` and `X-RateLimit-Reset`. After a 429, it waits as long as `Retry-After` or `X-RateLimit-Retry-After` says, or 60 seconds if the answer has neither. It never waits more than 15 minutes.

A page of sensors holds 50 records. The plugin reads at most five pages per account, and logs it if it reaches that limit.

## Errors

| Answer | What the plugin does |
| --- | --- |
| 400, 401, or 403 from the token request | Airthings has rejected the client. For a wrong secret it answers 400, not 401. The plugin tries again after 5 seconds, then waits longer each time until it reaches the poll interval. After that, it never tries more often than every five minutes. |
| 401 or 403 on another call | The plugin gets a new token and tries once more. If that's refused too, Airthings has rejected the client. |
| Network failure, unreadable response, 408, or 5xx | The plugin treats Airthings as unreachable for this poll, and polls again at the normal interval. |
| 429 | The plugin waits as described above. |
| An account list with no usable id | The plugin logs it. The monitors you already have stay. |
| Any other status, including a 3xx | The plugin logs it. It never follows a redirect. |
