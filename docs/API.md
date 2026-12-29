# Airthings consumer API

The calls this plugin makes, and how it reads the answers. The [OpenAPI description](https://consumer-api.airthings.com/openapi.yaml) is the reference for paths, payload fields, and rate-limit headers. What the plugin then shows in HomeKit is in [README-DETAILED.md](README-DETAILED.md).

The plugin uses the consumer API only. It never writes to Airthings.

## Calls

| Call | Method and URL |
| --- | --- |
| Token | `POST https://accounts-api.airthings.com/v1/token` |
| Accounts | `GET https://consumer-api.airthings.com/v1/accounts` |
| Devices | `GET https://consumer-api.airthings.com/v1/accounts/{accountId}/devices` |
| Sensors | `GET https://consumer-api.airthings.com/v1/accounts/{accountId}/sensors?unit=metric&pageNumber={n}` |
| Thresholds | `GET https://consumer-api.airthings.com/v1/accounts/{accountId}/devices/{serialNumber}/thresholds?unit=metric` |

The token request is the client-credentials body from the [Airthings authorization guide](https://consumer-api-doc.airthings.com/docs/api/authorization), sent as JSON with the scope `read:device:current_values`. The client id and secret never go in a URL. The access token is reused until a minute before it expires, and sent as `Authorization: Bearer` on the other calls.

An account id is placed in a URL only when it is 1 to 128 letters, digits, `_`, or `-`, so it cannot change the path. A serial number is placed in a URL only when it is 4 to 32 letters or digits, as the device list sent it.

## Devices

The plugin reads `serialNumber`, `name`, `type`, `productName`, and `sensors` from each device.

- `serialNumber` is the accessory's identity. The HomeKit UUID is generated from `homebridge-myairthings:` plus the serial in lowercase. A serial must be 4 to 32 letters or digits, or the device is skipped and logged.
- `productName`, such as Corentium Home 2, is the model. When it is missing, the model comes from `type`: `VIEW_PLUS` becomes View Plus. Some types are internal code names, such as `RAVEN_RADON` for the Corentium Home 2, so `productName` comes first.
- `sensors` decides which services the accessory gets. An empty list means nothing to publish. When the field is missing, the previous list for that serial is kept, also through a restart. A device with no recognized sensor is not published.

An account with no usable id is skipped and logged. When an account was skipped, or a device had no readable serial, the list is not complete. An incomplete list never counts toward [removing an accessory](README-DETAILED.md#removal).

## Samples

Each record has `serialNumber`, `recordedAt`, `batteryPercentage`, and a list of `sensorType`, `value`, `unit`, and `recordedAt`. A sensor that is missing from the latest sample keeps its earlier value there, with its own earlier `recordedAt`, so the plugin leaves out a value that is more than three hours older than its sample. When `recordedAt` is missing or cannot be read, the plugin reads the deprecated `recorded` field instead, as UTC, since it has no time zone.

| `sensorType` | Unit read |
| --- | --- |
| `radonShortTermAvg`, `radonLongTermAvg` | Bq/m³. pCi/L is converted |
| `temp` | °C. °F is converted |
| `humidity` | % |
| `pressure` | hPa or mbar. Pa and inHg are converted |
| `co2` | ppm |
| `voc` | ppb, or µg/m³ |
| `pm25`, `pm1` | µg/m³ |
| `mold` | index |
| `lux`, `light` | lux |
| `sla`, `soundLevel` | dB |

A value in an unknown unit is skipped and logged once. Any other sensor name is logged once per device as unmapped.

HomeKit wants VOC as a mass. Airthings reports ppb and does not publish a molar mass, so the plugin converts with isobutylene at 25 °C, the usual reference gas for VOC sensors. Eve gets the ppb value unchanged.

## Thresholds

The thresholds call returns the ranges that the Airthings app rates a monitor's readings with, as `GOOD`, `FAIR`, or `POOR`. They are the ranges set for that monitor in the app or, where none are set, Airthings' defaults. For models whose thresholds can be changed in the app, the defaults depend on the account's country.

- The plugin reads the ranges for `radonShortTermAvg`, `co2`, `pm25`, `pm1`, `voc`, and `humidity`, the sensors that count for the tile. Airthings also sends ranges for `temp`, but temperature does not change the color of a monitor. A range's `from` is inclusive and its `to` exclusive. A `null` bound is no bound.
- Bounds are converted with the same units as a sample. A sensor in a unit the plugin does not convert uses Airthings' defaults, except PM1, which has none. A value in a range with any other rating keeps the tile from being Good.
- A monitor's ranges are read on the first poll, after the samples, and again every six hours. Only monitors with one of those sensors are asked.
- A failed read is logged once. A network failure, 408, or 5xx is tried again after 30 minutes, and a 429 after the wait it names. A 401, 403, other 4xx, or an answer the plugin cannot read is tried again after six hours. A failed read does not fail the poll. Until a read succeeds, the last ranges stay in use.
- No ranges are read while 10 or fewer requests are left in the hour. A poll starts no new read after its ranges reads have taken 15 seconds, so new samples are not held back. The monitors left over are read on the next poll.

How the ranges set the tile is in [README-DETAILED.md](README-DETAILED.md#air-quality-tile).

## Rate limit and paging

Airthings allows 120 requests an hour per account, shared by the account, device, sensor, and thresholds calls. Each poll reads one sensor page per account. The account and device lists are read on the first poll, and then every sixth poll or when the last ones are 30 minutes old, whichever comes first. At the default 300 second interval that is about 16 requests an hour. At the 60 second minimum it is about 80. Thresholds add one request per monitor every six hours.

`X-RateLimit-Remaining` and `X-RateLimit-Reset` are honored. After a 429, the plugin waits for `Retry-After` or `X-RateLimit-Retry-After`, or 60 seconds when neither is sent. A wait is capped at 15 minutes.

Sensor pages hold 50 records. The plugin reads at most five pages per account, and logs when it reaches that cap.

## Errors

| Answer | What the plugin does |
| --- | --- |
| 400, 401, or 403 from the token request | The client is rejected. Airthings answers a wrong secret with 400, not 401. The plugin retries after 5 seconds, then waits longer each time until it reaches the poll interval. It never retries more often than every five minutes after that. |
| 401 or 403 on another call | The plugin gets a new token and tries once more. A second refusal means the client is rejected. |
| Network failure, unreadable response, 408, or 5xx | Airthings is unreachable for this poll. The next poll is at the normal interval. |
| 429 | The plugin waits as described above. |
| An account list with no usable id | Logged. Cached monitors stay. |
| Any other status, including a 3xx | Logged. Redirects are never followed. |
