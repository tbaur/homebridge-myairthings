# Development

HomeKit talks to the platform, which decides which accessories exist. A session runs one poll at a time, and the client is the part that talks to Airthings. The code in `readings/` only calculates. It has no timers and doesn't know about HomeKit.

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

| Path | What's in it |
| --- | --- |
| `src/platform.ts` | Accessory lifecycle, discovery, removal, and the poll loop |
| `src/session.ts` | One poll: device list, samples, and the wait until the next one |
| `src/api/` | HTTPS, the token, the API calls, payload parsing, and rate-limit headers |
| `src/readings/` | Unit conversion, freshness, the rating ranges, the tile word, and the per-monitor log lines |
| `src/devices/` | HomeKit services and characteristics for one monitor |
| `src/diagnostics/` | The optional health line |
| `src/utils/` | Config validation, names, redaction, errors, and what is cached on an accessory |
| `src/airthings-signals.ts` | Which PagerDuty signals are active |
| `src/pagerduty-signals.ts` | The signal-store writer, copied from homebridge-pagerduty. Don't edit it |
| `src/settings.ts` | Constants, with the reason for each |
| `scripts/` | A read-only smoke test against a real account. See [scripts/README.md](scripts/README.md) |

Facts about Airthings are in [docs/API.md](docs/API.md). What users see is in [docs/README-DETAILED.md](docs/README-DETAILED.md).

## Design principles

- **No runtime dependencies.** HTTPS and SQLite come from Node. `homebridge` is a devDependency, and it's only there for its types. When the plugin runs, it gets HAP from the `api.hap` that Homebridge passes in.
- **`dist/` is committed,** so you can install the plugin straight from git. CI fails if it's different from a fresh build. Don't add a `prepare` script, because it would change files on every `npm install`.
- **Readings only calculate.** Nothing in `src/readings/` imports Homebridge, starts a timer, or opens a socket.
- **Tests never use the network.** They pass in a stand-in for `requestJson`, so nothing in the suite calls Airthings. `tests/setup.js` won't even start if `AIRTHINGS_CLIENT_ID` or `AIRTHINGS_CLIENT_SECRET` is set.
- **Overrides in `package.json`** are only for development packages, and each one is there for a reason. When the reason is gone, remove the override, and check with `osv-scanner scan source -r ./` and a clean `npm ci`.
  - `glob` and `minimatch` keep jest and the eslint tools away from releases that have open advisories.
  - `babel-preset-current-node-syntax` uses this project's Babel 8 as its `@babel/core` peer. Jest 30's preset still depends on Babel 7 syntax plugins that don't have a Babel 8 release, but Babel 8 can parse that syntax by itself. Without the override, `npm ci` prints an `ERESOLVE` warning for each of those plugins.
- **`allowScripts` denies the install scripts** of `@parcel/watcher` and `unrs-resolver`, which jest brings along. Both come with ready-made binaries, and their scripts only build from source or check the binary. If a new package has an install script, `npm ci` lists it, and you approve or deny it with `npm install-scripts`.

## Invariants

- **The platform name is `MyAirthings`.** Homebridge already has a platform named Airthings.
- **A monitor is identified by its serial number, in lowercase.** If you change how the UUID is made from it, every accessory is created again and loses its room and automations.
- **A bad config turns the platform off. It doesn't remove any accessories.**
- **A failed poll never removes a monitor.** It takes three complete device lists in a row without it. A list doesn't count if it's empty, or if it has an account or a device that the plugin couldn't identify.
- **Never show a value that no sample had.** HomeKit starts a new number at 0, so add a service or a number only when it has its first value.
- **The client secret never ends up in a log.** That includes how long it is and how it starts.
- **The tile is the color of the Airthings monitor.** The worst rating decides, using the ranges from the app, and no sensor counts more than another. The tile is never Good while a rated sensor is missing from the sample.
- **An outage doesn't make the plugin poll faster.** All calls count toward one hourly limit, so a retry loop would use it up.
- **`src/pagerduty-signals.ts` is a copy.** Only replace it with a newer copy from `docs/SIGNALS-AGENT.md` in homebridge-pagerduty.

## Commands

Use one of the Node versions listed under `engines` in `package.json`.

```bash
npm install
npm run build                          # commit dist/ with the source
npm run lint                           # warnings are failures
npx tsc --noEmit -p tsconfig.test.json # type-check src and tests
npm test                               # build, then jest with coverage
```

Coverage thresholds are in `jest.config.js`. CI runs these commands on the latest release of each Node line in `engines`, and on 22.13.0, because that's the first 22.x release where `node:sqlite` loads without a flag. On an older 22.x, the PagerDuty signals turn themselves off. The linter and the tests need a newer 22.x than the plugin does.

## Try it

If you want to try a build with your own account but without Homebridge, run one read-only poll:

```bash
npm run build
node scripts/smoke.js
```

To try it in Homebridge, install your checkout with the same npm that Homebridge uses, then restart Homebridge in debug mode:

```bash
npm run build
npm install -g .
homebridge -D
```

If you turn on the `debug` setting, the plugin logs a summary after each poll. Even without it, you see an info line when a reading changes by more than a small step.

## Adding a setting

1. Add it to `AirthingsPlatformConfig` and `ResolvedConfig` in `src/types/`, and validate it in `src/utils/validators.ts`. If the value is missing, use the default. If it has the wrong type, log a warning and use the default, unless the plugin can't run without it.
2. Add it to `config.schema.json`, including the `layout` array. The settings screen only shows the fields in the layout.
3. Add it to the settings table in [docs/README-DETAILED.md](docs/README-DETAILED.md#settings).

## Adding a reading

1. Look up the sensor's name and unit in [docs/API.md](docs/API.md) or the OpenAPI description.
2. Add the name to `src/readings/plan.ts`, and convert the unit in `src/readings/units.ts`.
3. If Airthings counts it for the color of a monitor, add it to `src/readings/quality.ts` and its ranges to `src/readings/thresholds.ts`.
4. Add the service or characteristic in `src/devices/layout.ts` and `src/devices/monitor.ts`. If HomeKit has no characteristic for it, define one in `src/devices/eve.ts`.
5. Add tests for the conversion, the plan, and the value that HomeKit gets.
6. Update the tables in [docs/API.md](docs/API.md#samples) and [docs/README-DETAILED.md](docs/README-DETAILED.md#services).
