/**
 * Signing in to a forge through the browser (RFC 8628's device flow), as JaiRA does it: the flow is
 * `@declarative-ai/connectors/git`'; JaiRA's part is its `User-Agent`, the settings path a refusal names
 * (`integrations.forges.<name>.oauthClientId`), and what to say when a self-hosted forge has no app.
 */
import {
  deviceFlowEndpoints as connectorDeviceFlowEndpoints,
  pollDeviceToken as connectorPollDeviceToken,
  refreshDeviceToken as connectorRefreshDeviceToken,
  requestDeviceCode as connectorRequestDeviceCode,
  type DeviceAuthorization,
  type DeviceFlowEndpoints,
  type DeviceFlowOptions,
  type DeviceToken,
} from "@declarative-ai/connectors/git";
import type { ForgeProviderKind, JairaForgeConnection } from "@jaira/shared";

export { DEVICE_CODE_GRANT, DEVICE_FLOW_SCOPES, DeviceFlowError } from "@declarative-ai/connectors/git";
export type { DeviceAuthorization, DeviceFlowEndpoints, DeviceFlowOptions, DeviceToken } from "@declarative-ai/connectors/git";

const USER_AGENT = "jaira";

/** Where a connection's sign-in app is set. */
function clientIdSettingOf(name: string): string {
  return `integrations.forges.${name}.oauthClientId`;
}

/** The device flow's endpoints for a connection, named `name` in settings. */
export function deviceFlowEndpoints(name: string, connection: Pick<JairaForgeConnection, "provider" | "host" | "apiUrl">): DeviceFlowEndpoints {
  return connectorDeviceFlowEndpoints(name, connection, clientIdSettingOf(name));
}

/**
 * Why no sign-in can start: the connection is a self-hosted instance JaiRA's own apps are not
 * registered on, and the connection names no app of its own. Said with where to name one.
 */
export function oauthAppNeeded(name: string, provider: ForgeProviderKind, host: string): { reason: string; fix: string } {
  const label = provider === "github" ? "GitHub" : "GitLab";
  const app = provider === "github" ? "an OAuth app with “Enable Device Flow” ticked" : "a non-confidential application with the api scope";
  return {
    reason: `Signing in to ${host} through the browser needs an OAuth app registered there — JaiRA's own ${label} app is registered on ${provider === "github" ? "github.com" : "gitlab.com"} only.`,
    fix: `register ${app} on ${host}, then put its client ID in the connection's “sign-in app” (${clientIdSettingOf(name)}) — or paste a token instead`,
  };
}

/** Ask the forge for a code. Throws a `DeviceFlowError` (`failed`) with the forge's reason. */
export function requestDeviceCode(endpoints: DeviceFlowEndpoints, clientId: string, options: DeviceFlowOptions): Promise<DeviceAuthorization> {
  return connectorRequestDeviceCode(endpoints, clientId, { userAgent: USER_AGENT, ...options });
}

/** Poll until the person has answered on the forge's page, and return the token. */
export function pollDeviceToken(endpoints: DeviceFlowEndpoints, clientId: string, authorization: DeviceAuthorization, options: DeviceFlowOptions): Promise<DeviceToken> {
  return connectorPollDeviceToken(endpoints, clientId, authorization, { userAgent: USER_AGENT, ...options });
}

/** Renew an access token with the refresh token that came with it - no person involved. */
export function refreshDeviceToken(endpoints: DeviceFlowEndpoints, clientId: string, refreshToken: string, options: Pick<DeviceFlowOptions, "http" | "now">): Promise<DeviceToken> {
  return connectorRefreshDeviceToken(endpoints, clientId, refreshToken, { userAgent: USER_AGENT, ...options });
}