# Contributing to homebridge-myairthings

Thank you for helping. [DEVELOPMENT.md](DEVELOPMENT.md) explains the layout, the invariants, and the commands. Read its invariants before you change behavior.

## Making a change

1. Fork the repository and clone your fork.
2. Run `npm install`.
3. Create a branch named for the kind of change, such as `fix/battery-level` or `feat/mold-tile`.
4. Make the change, with tests for new or changed behavior.
5. Run the commands in [DEVELOPMENT.md](DEVELOPMENT.md#commands), and commit `dist/` with the source.
6. Update the docs that describe the behavior you changed. Each fact lives in one place: settings and behavior in [docs/README-DETAILED.md](docs/README-DETAILED.md), Airthings API facts in [docs/API.md](docs/API.md).
7. Open a pull request.

## Pull request titles

Pull requests are squash-merged, and the title becomes the commit that release-please reads to choose the next version and write the changelog. Use [Conventional Commits](https://www.conventionalcommits.org), for example `fix: keep the battery service after a restart`. [RELEASING.md](RELEASING.md#version-bumps) lists which prefixes release. Do not edit `CHANGELOG.md` by hand.

## Reporting bugs and requesting features

Use the issue templates. **Never paste a client secret or an access token.** Monitor names appear in the log, so read it before you paste it.

For a security problem, follow [SECURITY.md](SECURITY.md) instead of opening an issue.
