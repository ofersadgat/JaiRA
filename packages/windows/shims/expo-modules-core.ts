/**
 * `expo-modules-core` on Windows (experiment): Expo's native modules do not exist here. The one asked
 * for (`JairaNet`: nearby machines and the built-in tailnet) is reported missing, which the phone's
 * bridge already handles (`NEARBY_SUPPORTED` false, no tailnet).
 */
export interface EventSubscription {
  remove(): void;
}
export function requireOptionalNativeModule<T>(_name: string): T | null {
  return null;
}
export function requireNativeModule<T>(name: string): T {
  throw new Error(`The native module ${name} is not available on Windows.`);
}
