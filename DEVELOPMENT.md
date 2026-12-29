# Development

HomeKit talks to the platform. The platform owns accessory identity. A session runs one poll. The client talks to Airthings. Readings are pure: no timers and no HomeKit.

```mermaid
flowchart LR
  HomeKit --> platform
  platform --> devices["devices/"]
  platform --> session
  session --> client["api/"]
  client --> airthings["Airthings consumer API"]
  session --> readings["readings/"]
  platform --> signals["airthings-signals"]
  signals --> store["pagerduty-signals"]
```

## Layout

| Path | What it holds |
| --- | --- |
| `src/platform.ts` | Accessory lifecycle, discovery, removal, and the poll loop |
| `src/session.ts` | One poll: device list, samples, and the wait until the next one |
| `src/api/` | HTTPS, the token, the API calls, payload parsing, and rate-limit headers |
| `src/readings/` | Unit conversion, freshness, the rating ranges, the tile word, and the per-monitor log lines |
| `src/devices/` | HomeKit services and characteristics for one monitor |
| `src/diagnostics/` | The optional health line |
| `src/utils/` | Config validation, names, redaction, errors, and what is cached on an accessory |
| `src/airthings-signals.ts` | Which PagerDuty signals are active |
| `src/pagerduty-signals.ts` | The signal-store writer, copied from homebridge-pagerduty. Do not edit it |
| `src/settings.ts` | Constants, with the reason for each |
| `scripts/` | A read-only smoke test against a real account. See [scripts/README.md](scripts/README.md) |

Airthings facts live in [docs/API.md](docs/API.md). User-facing behavior lives in [docs/README-DETAILED.md](docs/README-DETAILED.md).

## Design principles

- **No runtime dependencies.** HTTPS and SQLite come from Node. `homebridge` is a devDependency used for types. At runtime, HAP comes from the injected `api.hap`.
- **`dist/` is committed** so a git install works. CI fails if it differs from a fresh build. Do not add a `prepare` script: it dirties the tree on every `npm install`.
- **Readings are pure.** `src/readings/` does not import Homebridge, start a timer, or open a socket.
- **The network is injectable.** Tests pass a stand-in for `requestJson`. Nothing in the suite calls Airthings, and `tests/setup.js` refuses to run if `AIRTHINGS_CLIENT_ID` or `AIRTHINGS_CLIENT_SECRET` is set.
- **Overrides in `package.json`** are for development packages only, and each one has a reason. Remove one when its reason is gone, and check with `osv-scanner scan source -r ./` and a clean `npm ci`.
  - `glob` and `minimatch` keep jest and the eslint tooling off releases with open advisories.
  - `babel-preset-current-node-syntax` resolves its `@babel/core` peer to this project's Babel 8. Jest 30's preset still depends on Babel 7 syntax plugins that have no Babel 8 release, and Babel 8 parses that syntax on its own. Without the override, `npm ci` prints an `ERESOLVE` warning for each plugin.
- **`allowScripts` denies the install scripts** of `@parcel/watcher` and `unrs-resolver`, which jest pulls in. Both ship prebuilt binaries, and their scripts only build from source or check the binary. A new package with an install script makes `npm ci` list it: approve or deny it with `npm install-scripts`.

## Invariants

- **The platform name is `MyAirthings`.** Homebridge already has a platform named Airthings.
- **Identity is the serial number, in lowercase.** Changing how the UUID is derived re-creates every accessory and loses its room and automations.
- **Bad config disables the platform. It does not unregister anything.**
- **A failed poll never removes a monitor.** Only three complete device lists in a row that omit it do. An empty list, or one with an account or a device that could not be identified, does not count.
- **A value that no sample gave is never shown.** HomeKit starts a new number at 0, so a service or a number is added with its first value.
- **The client secret never reaches a log,** not its value, its length, or a prefix.
- **The tile is the color of the Airthings monitor.** The worst rating decides, with the ranges of the app, and no sensor counts more than another. The tile is never good while a rated sensor is missing from the sample.
- **An outage does not speed up polling.** The request budget is shared by every call, so a retry loop would spend it.
- **`src/pagerduty-signals.ts` is a copy.** Replace it only with a newer copy from `docs/SIGNALS-AGENT.md` in homebridge-pagerduty.

## Commands

Use a Node version that `engines` in `package.json` allows.

```bash
npm install
npm run build                          # commit dist/ with the source
npm run lint                           # warnings are failures
npx tsc --noEmit -p tsconfig.test.json # type-check src and tests
npm test                               # build, then jest with coverage
```

Coverage thresholds are in `jest.config.js`. CI runs these commands on every Node line in `engines`, plus 22.13.0, the first 22.x release where `node:sqlite` loads without a flag. On an older 22.x the PagerDuty signals turn themselves off. The linter and the tests need a newer 22.x than the plugin does.

## Try it

To check a build against your account without Homebridge, run one read-only poll:

```bash
npm run build
node scripts/smoke.js
```

To try it in Homebridge, install the checkout with the same npm that Homebridge uses, then restart Homebridge in debug mode:

```bash
npm run build
npm install -g .
homebridge -D
```

With the `debug` setting on, the plugin logs a summary after each poll. Readings are logged as info lines when they change.

## Adding a setting

1. Add it to `AirthingsPlatformConfig` and `ResolvedConfig` in `src/types/`, and validate it in `src/utils/validators.ts`. A missing value uses the default. A value of the wrong type warns and uses the default, unless the plugin cannot run without it.
2. Add it to `config.schema.json`, including the `layout` array. The settings screen shows only the fields in the layout.
3. Add it to the settings table in [docs/README-DETAILED.md](docs/README-DETAILED.md#settings).

## Adding a reading

1. Find the sensor name and unit in [docs/API.md](docs/API.md) or the OpenAPI description.
2. Recognize the name in `src/readings/plan.ts`, and convert the unit in `src/readings/units.ts`.
3. If Airthings counts it for the color of a monitor, add it to `src/readings/quality.ts` and its ranges to `src/readings/thresholds.ts`.
4. Add the service or characteristic in `src/devices/layout.ts` and `src/devices/monitor.ts`. A characteristic HomeKit does not define goes in `src/devices/eve.ts`.
5. Add tests for the conversion, the plan, and the published value.
6. Update the tables in [docs/API.md](docs/API.md#samples) and [docs/README-DETAILED.md](docs/README-DETAILED.md#services).
