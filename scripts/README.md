# Maintenance scripts

CI can't talk to a real Airthings account, so that's what these are for. They aren't in the published package, and they aren't part of the test suite. They use the compiled plugin in `dist/`, so run `npm run build` first.

The client id and secret come from `AIRTHINGS_CLIENT_ID` and `AIRTHINGS_CLIENT_SECRET`, or the script asks you for them and doesn't show the secret while you type. **You can't pass the secret as a command-line argument**, because it would end up in your shell history and in the process list.

## smoke.js

This runs one read-only poll with the plugin's own code. It gets a token, reads the account and device lists and a page of sensors, converts the units, and works out the tile word for each monitor. Run it before a release that changes what the plugin asks Airthings for, or how it reads a sample.

```bash
npm run build
node scripts/smoke.js
```

If you see a `missing` line, the device has that sensor but the sample had no value for it. Usually that means the plugin can't convert the unit, and the `[info]` line above it tells you which unit. The script exits with a non-zero status if Airthings rejects the client, if the poll doesn't finish, or if no monitor has a sensor that the plugin knows.

The output shows what's in your account: the names, types, and readings of your monitors. It shows only the last four characters of each serial number. Read it before you attach it to a public issue.
