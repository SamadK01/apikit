# Changelog

## 2.2.0

### Added

- In-flight de-duplication for identical concurrent GET requests.
- `dedupe` request and global configuration flags; de-duplication is enabled by default.
- Regression coverage for shared successes, errors, and subscriber-aware cancellation.
- `llms.txt` with API guidance for coding agents and AI assistants.

### Changed

- A caller aborting a shared GET detaches only that caller. The underlying request aborts after every subscriber has cancelled.
- Build target is ES2020, matching maintained React Native Hermes/JSC targets and reducing generated JavaScript.

### Compatibility

- No required runtime dependencies added.
- No public API breaking changes.
- ApiKit remains JavaScript-only; it contains no native module or Fabric/TurboModule code and is architecture-agnostic for React Native New Architecture applications.
