# Security Policy

## Supported Versions

Only the latest release gets fixes. It supports the Homebridge and Node.js versions listed under `engines` in `package.json`.

## Reporting a Vulnerability

Please don't open a public issue. [Report it privately on GitHub](https://github.com/tbaur/homebridge-myairthings/security/advisories/new) instead. Say what you found, how to reproduce it, and what someone could do with it.

## The client secret

Homebridge keeps your Airthings client id and client secret in plain text in `config.json`, as it does for every plugin. Anyone who can read that file can read the monitors on your account, so protect it, and its backups, like a password file. Create a separate Airthings API client for this plugin, so you can delete it without breaking anything else. If the secret leaks, delete that client in the Airthings dashboard and create a new one.

If you set `AIRTHINGS_CLIENT_ID` and `AIRTHINGS_CLIENT_SECRET`, the plugin uses those instead of the config file. Each one works on its own. Protect them in the same way.

## What the plugin does to protect it

- It only sends the secret to `accounts-api.airthings.com`, in the body of an HTTPS request. It only sends the access token to `consumer-api.airthings.com`.
- It never puts either one in a log, in the accessory cache, or in an error message. It also removes anything from the log that looks like a token, in case a server sends one back.
- It never follows a redirect, so your credentials can't end up at another host.
- Every request has a time limit for connecting, a time limit overall, and a size limit for the response.
- Before it logs text from Airthings, such as a monitor name, it replaces control characters and shortens the text, so nobody can use a name to fake a log line.
- It checks an account id before it puts it in a URL.
- If you turn on PagerDuty signals, the signal store only has the names and summaries of the conditions, never a credential. The plugin creates its directory with mode `0700` and the file with mode `0600`.
- It has no runtime dependencies. CI audits all dependencies, including the development ones, scans for credentials that somebody committed by mistake, and pins GitHub Actions to commit SHAs. Releases are published from CI with npm provenance.

## Response Timeline

- **First reply**: Within 48 hours
- **Initial assessment**: Within 1 week
- **Fix timeline**: Depends on severity
  - Critical: 24-48 hours
  - High: 1 week
  - Medium: 2 weeks
  - Low: Next release
