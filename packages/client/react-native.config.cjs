/**
 * The React Native CLI's configuration, as One wants it (decision 0015, 0017).
 *
 * - Its commands. A release build bundles its JavaScript in Xcode's "Bundle React Native code and
 *   images" phase, which the prebuild points at `react-native bundle` (not Expo's `export:embed`); One's
 *   replaces that command, so the bundle gets One's router and transforms. Without it the phase fails:
 *   the stock command needs this file's CLI (`@react-native-community/cli`) and knows nothing of
 *   `one/metro-entry`.
 * - Its native dependencies. One 2 is itself a native module, and links the native packages it carries
 *   (Nitro, op-sqlite) from where it resolves them, since the app does not declare them.
 */
module.exports = require("one/react-native-config");
