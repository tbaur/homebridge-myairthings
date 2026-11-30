# Security Policy

## Supported Versions

Only the latest release is supported, on the Homebridge and Node.js versions in `package.json` `engines`.

## Reporting a Vulnerability

Do not open a public issue. Use GitHub's [private vulnerability reporting](https://github.com/tbaur/homebridge-myairthings/security/advisories/new), and include a description, how to reproduce it, and the impact.

## The client secret

Homebridge stores the Airthings client id and client secret in plain text in `config.json`, as it does for every plugin. Anyone who can read that file can read the monitors on the account, so protect it and its backups like a password file. Use a dedicated Airthings API client for this plugin, so you can delete it without affecting anything else. If the secret leaks, delete the client in the Airthings dashboard and create a new one.

`AIRTHINGS_CLIENT_ID` and `AIRTHINGS_CLIENT_SECRET` override the config file when they are set. They are credentials too.

## What the plugin does to protect it

- The secret is sent only to `accounts-api.airthings.com`, in the body of an HTTPS request. The access token is sent only to `consumer-api.airthings.com`.
- Neither is written to a log, to the accessory cache, or into an error message. Log text is also redacted by shape, so a token echoed back by a server is removed.
- Redirects are never followed, so a credential cannot be forwarded to another host.
- Every request has a connect deadline, a total deadline, and a size limit on the response.
- Text from Airthings, such as a monitor name, has control characters replaced and is shortened before it is logged, so it cannot forge a log line.
- An account id is checked before it is placed in a URL.
- When PagerDuty signals are on, the signal store holds only condition names and summaries, never a credential. Its directory is created with mode `0700` and the file with mode `0600`.
- The plugin has no runtime dependencies. CI audits dependencies, scans for committed credentials, and pins GitHub Actions to commit SHAs. Releases are published from CI with npm provenance.

## Response Timeline

- **Acknowledgment**: Within 48 hours
- **Initial assessment**: Within 1 week
- **Fix timeline**: Depends on severity
  - Critical: 24-48 hours
  - High: 1 week
  - Medium: 2 weeks
  - Low: Next release
