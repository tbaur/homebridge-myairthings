# homebridge-myairthings

[![Tests](https://github.com/tbaur/homebridge-myairthings/actions/workflows/test.yml/badge.svg)](https://github.com/tbaur/homebridge-myairthings/actions/workflows/test.yml)
[![npm version](https://img.shields.io/npm/v/homebridge-myairthings?style=flat-square)](https://www.npmjs.com/package/homebridge-myairthings)
[![npm downloads](https://img.shields.io/npm/dt/homebridge-myairthings?label=downloads&style=flat-square)](https://www.npmjs.com/package/homebridge-myairthings)
[![Node.js](https://img.shields.io/badge/node-22%20%7C%7C%2024%20%7C%7C%2026-green)](https://nodejs.org)
[![certified-by-homebridge](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-myairthings.json&style=flat)](https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge)
[![Homebridge](https://img.shields.io/badge/homebridge-2.x-purple)](https://homebridge.io)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

**Airthings monitors in Apple Home, with the rest of the readings in Eve.** Each monitor on your Airthings account becomes its own air-quality accessory. Its tile matches the color of the monitor: Good when it's green, Fair when it's yellow, and Poor when it's red.

## Features

- **One accessory per monitor.** The plugin recognizes a monitor by its serial number, so its accessory keeps its room and automations.
- **The tile agrees with the Airthings app.** The worst reading decides. The plugin uses the limits you set for each monitor in the app, or Airthings' defaults if you haven't set any. Radon, CO₂, VOC, particles, and humidity all count.
- **Apple Home shows what it understands:** temperature, humidity, carbon dioxide, PM2.5, VOC, light, and battery, for the sensors each monitor has.
- **Eve shows the rest:** radon (short and long term), air pressure, and VOC in ppb.
- **Keeps working through outages.** If Airthings can't be reached, the sensors keep their last numbers and go inactive. A reading that's more than 24 hours old shows No Response. You won't lose an accessory because a poll failed, or because Airthings left a monitor out of its list once.
- **Optional PagerDuty alerts** through [homebridge-pagerduty](https://github.com/tbaur/homebridge-pagerduty).
- **No analytics and no runtime dependencies.** The plugin only talks to Airthings.

## Quick Start

1. **Install.** In the Homebridge UI, open Plugins, search for `homebridge-myairthings`, and install it. Or run `npm install -g homebridge-myairthings`.
2. **Create an API client.** Sign in at the [Airthings consumer dashboard](https://consumer-api-doc.airthings.com/dashboard), create a client, and copy its id and secret.
3. **Configure.** Enter the client id and secret in the plugin settings, or add this to `config.json`:

   ```json
   {
     "platforms": [
       {
         "platform": "MyAirthings",
         "name": "My Airthings",
         "clientId": "00000000-0000-0000-0000-000000000001",
         "clientSecret": "00000000-0000-0000-0000-000000000002"
       }
     ]
   }
   ```

4. **Restart Homebridge.** Each monitor appears in the Home app after the first poll.

## Requirements

- Homebridge 2
- Node.js 22, 24 or 26. The optional PagerDuty alerts need 22.13 or later. On an older 22, the plugin still works, just without the alerts
- An Airthings account with a consumer API client

## Out of scope

- The Airthings business API. This plugin uses the consumer API.
- Changing a monitor from HomeKit. The plugin can only read.
- Paging you about air quality or a low battery. Use a Home automation on the tile or the battery instead.

## Documentation

- [Settings, services, logs, PagerDuty, and troubleshooting](docs/README-DETAILED.md)
- [The Airthings API calls this plugin makes](docs/API.md)
- [Security](SECURITY.md)
- [Development](DEVELOPMENT.md) and [Contributing](CONTRIBUTING.md)
- [Changelog](CHANGELOG.md)

## Trademarks

homebridge-myairthings is an independent project. It is not affiliated with or endorsed by Airthings or Eve Systems. Airthings is a trademark of Airthings AS. Eve is a trademark of Eve Systems GmbH.

## License

Copyright 2026 tbaur

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) file for details.
