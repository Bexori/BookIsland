# BookIsland

[中文](README.md) · English

BookIsland is an open-source reader derived from [LightRead](https://github.com/yzfly/LightRead), maintained by Bexori, with changes focused on reading and listening. Its Chinese name is 书屿.

[Releases](https://github.com/Bexori/BookIsland/releases) · [Issues](https://github.com/Bexori/BookIsland/issues) · [User guide (Chinese)](docs/manual/README.md)

## About this project

This project aims to make switching between reading and listening more convenient: continue listening when your eyes need a break, control playback while browsing other pages, and return to the spoken passage when you want to read along.

It retains the original project's library, ebook, PDF, and annotation features, with adjustments to listening, speech-service configuration, and parts of the interface. Behavior may vary by book format and platform; reports from actual use are welcome.

## Main changes

- **Listening across pages:** adjustments to playback sessions and reader lifecycle, allowing playback to continue while navigating within the app.
- **Reading and listening positions:** separate reading progress and listening bookmarks, with improvements to reopening books and returning to the spoken passage.
- **Manual migration:** library packages include previews, content deduplication, reading/listening positions and portable settings. See [migration details](docs/manual-migration.md).
- **Your own cloud backups:** configure a WebDAV server for scheduled snapshots, per-device retention and previewed restores. The app must remain running. See [backup details](docs/cloud-backup.md).
- **Speech services:** MiMo and custom TTS configuration, saved profiles, connection checks, and previews. Custom services need to match a supported API protocol.
- **Playback controls:** adjustments to the home player and reader panel to reduce duplicate controls.
- **Failure feedback:** additional notices for speech-service failures and engine fallback.

These changes are still being refined. See each release's notes for what it includes.

## Downloads and use

See this repository's [Releases](https://github.com/Bexori/BookIsland/releases) for available packages. If no package is available for your device, you can run from source.

Development has primarily been on Windows, and an Android arm64 test package has also been built. Other platforms need further build and device verification.

Packages from the original project and this repository may contain different features. Back up your library, notes, and reading progress before installing or changing versions.

Some speech, AI, and sync features require a network connection or third-party configuration. Those services may charge separately.

## Run from source

```bash
git clone https://github.com/Bexori/BookIsland.git
cd BookIsland
npm install
npm run dev
```

For desktop development:

```bash
npm run tauri dev
```

Desktop development also requires Rust and the platform prerequisites for Tauri. Some native components need additional build tools.

## Feedback and contributions

Report problems or suggestions through [Issues](https://github.com/Bexori/BookIsland/issues), or send a pull request.

Include the app version, OS, book format, and reproduction steps where possible. Remove API keys and other sensitive information before sharing logs.

See the [release guide](docs/releasing.md) for maintenance procedures and the [privacy and online-services notes](docs/bookisland-privacy.md) for data flows; these documents are currently in Chinese.

## Origin and acknowledgments

This project is derived from [LightRead](https://github.com/yzfly/LightRead), created by **江树 / 云中江树**, and independently maintained by Bexori.

Thanks to the original author, contributors, and open-source components that provide the foundation. Their copyright and license notices are retained. Menu icons use Lucide; see [third-party notices](THIRD_PARTY_NOTICES.md) for sources and licensing.

## License

This project retains the [AGPL-3.0-or-later](LICENSE) license. Follow the applicable license terms when using, modifying, or distributing it.

## Independent identity and services

The current source uses com.bexori.bookisland and fresh storage, without automatically migrating or deleting old data. Hosted accounts, shared AI and recording packs are unconfigured by default. Local features and user-configured AI, TTS and WebDAV remain available. Published older packages may differ. See [identity and service details](docs/independent-identity.md).
