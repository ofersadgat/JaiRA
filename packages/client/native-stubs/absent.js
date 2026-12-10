// What react-native-gesture-handler gets for Reanimated and worklets in the native app: it requires each
// in a try and, when the require throws, does without, as it does where they are not installed. See
// `withoutReanimated` in metro.config.cjs for why they are kept from it.
throw new Error("react-native-reanimated and react-native-worklets are not loaded in JaiRA's native app");
