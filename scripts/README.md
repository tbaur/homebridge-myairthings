# Maintenance scripts

Tools for the one thing CI cannot do: talk to a real Airthings account. They are not in the published package and not part of the test suite. They load the compiled plugin from `dist/`, so run `npm run build` first.

The client id and secret come from `AIRTHINGS_CLIENT_ID` and `AIRTHINGS_CLIENT_SECRET`, or from a prompt that does not echo the secret. **No script takes the secret as a command-line argument**, because that would put it in your shell history and in the process list.

## smoke.js

Runs one read-only poll through the plugin's own code: the token, the account and device lists, a sensor page, unit conversion, and the tile word for each monitor. Run it before a release that changes what is requested from Airthings or how a sample is read.

```bash
npm run build
node scripts/smoke.js
```

A `missing` line names a sensor that the device lists but the sample did not fill. That usually means a unit the plugin does not convert, and the `[info]` line above it names the unit. The script exits non-zero when Airthings rejects the client, when the poll does not complete, or when no monitor has a sensor the plugin maps.

The output describes your account: monitor names, types, and readings. Serial numbers are masked. Read it before you attach it to a public issue.
