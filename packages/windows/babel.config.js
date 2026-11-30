/**
 * React Native's preset, plus what the universal tree's dependencies use that the preset does not lower
 * for Hermes: Monaco's static class blocks. (The client's native build lowers with esbuild instead.)
 */
module.exports = {
  presets: ["module:@react-native/babel-preset"],
  plugins: ["@babel/plugin-transform-class-static-block"],
};
