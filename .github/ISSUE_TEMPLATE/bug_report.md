---
name: Bug Report
about: Something doesn't work the way it should
title: '[Bug] '
labels: bug
assignees: ''
---

> **Never paste a client secret or an access token.** Anyone who has the secret can read the monitors on your account. The plugin never logs it. If you paste a platform block, replace `clientId` and `clientSecret` with `00000000-0000-0000-0000-000000000001` and `00000000-0000-0000-0000-000000000002`.

## Description

What's going wrong?

## Environment

- **Plugin version**:
- **Homebridge version**:
- **Node.js version**:
- **Operating system**:
- **Monitor type**: View Plus, View Radon, Wave Mini, or the `type` string from the log
- **Which part**: tile word / a reading / discovery / removal / PagerDuty

## Steps to Reproduce

1.
2.
3.

## Expected Behavior

What did you expect to see in the Home app, and in Eve if you use it?

## Actual Behavior

What did you see instead?

## Logs

Run Homebridge in debug mode (`homebridge -D`), and include the lines from startup and everything around the problem. The startup lines begin with `My Airthings`. Paste only this plugin's lines, because Homebridge prints your HomeKit setup code when it starts. The log has the names of your monitors in it, so read it before you paste it.

<details>
<summary>Click to expand logs</summary>

```
Paste the log here
```

</details>

## Configuration

Paste your MyAirthings platform block, with the client id and client secret swapped for the made-up ones above.

```json
{
  "platform": "MyAirthings",
  "name": "My Airthings",
  "clientId": "00000000-0000-0000-0000-000000000001",
  "clientSecret": "00000000-0000-0000-0000-000000000002"
}
```

## Additional Context

Anything else that could help.
