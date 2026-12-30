# Contributing to homebridge-myairthings

Thanks for helping out. [DEVELOPMENT.md](DEVELOPMENT.md) explains how the code is laid out, which commands to run, and the invariants, which are the things that must stay true. Please read the invariants before you change how something behaves.

## Making a change

1. Fork the repository and clone your fork.
2. Run `npm install`.
3. Create a branch named for the kind of change, such as `fix/battery-level` or `feat/mold-tile`.
4. Make your change. If you add or change behavior, add tests for it.
5. Run the commands in [DEVELOPMENT.md](DEVELOPMENT.md#commands), and commit `dist/` together with the source.
6. Update the docs that describe what you changed. Each fact is in one place only: settings and behavior are in [docs/README-DETAILED.md](docs/README-DETAILED.md), and facts about the Airthings API are in [docs/API.md](docs/API.md).
7. Open a pull request.

## Pull request titles

Your pull request is squashed into one commit, and its title becomes the commit message. release-please reads that to choose the next version and write the changelog, so use a [Conventional Commit](https://www.conventionalcommits.org) title, such as `fix: keep the battery service after a restart`. [RELEASING.md](RELEASING.md#version-bumps) shows which prefixes make a release. Leave `CHANGELOG.md` alone, because release-please writes it.

## Reporting bugs and requesting features

Please use the issue templates. **Never paste a client secret or an access token.** The log has the names of your monitors in it, so read it before you paste it.

If you've found a security problem, please don't open an issue. [SECURITY.md](SECURITY.md) explains how to report it privately.
