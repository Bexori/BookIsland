# BookIsland Windows installer

Based on Tauri CLI 2.11.4; provenance and the original SHA-256 are in upstream.json. The upstream MIT license remains in LICENSE-MIT. The CLI is pinned to this template version.

The template uses BUNDLEID for uninstall, manufacturer product and file-association ProgID keys, and defaults to LocalAppData/Programs/BookIsland. This independent identity does not discover the original project or early BookIsland product-name records.

Directory restoration and uninstaller invocation use upgrade-compat.nsh to read only this identity's records. Existing valid program paths take priority over cached defaults. Future same-identity upgrades invoke the uninstaller with its actual directory and /UPDATE /P, preserving user data.

Tests reconstruct the upstream template to detect unintended changes. Windows runtime fixtures check first installation, quoted/Chinese/space paths, stale records, ignored old-publisher records, uninstaller status and data retention. They use temporary program fixtures and an isolated registry subtree; actual installed apps and user data are untouched.

Refresh provenance, license, patch points and tests deliberately when updating Tauri CLI.
