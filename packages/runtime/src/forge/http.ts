/**
 * The one way a provider talks to a forge (decision 0004 §1): the framework's transport, shared with
 * topodiff (`@mist-weaver-framework/git`).
 */
export {
  FORGE_TIMEOUT_MS,
  ForgeError,
  NoForgeConnection,
  asList,
  asRecord,
  asText,
  expectStatus,
  fetchForgeHttp,
  forgeMessage,
  limitOf,
  retryAfterOf,
  type ForgeHttp,
  type ForgeProviderOptions,
  type ForgeRequest,
  type ForgeResponse,
} from "@mist-weaver-framework/git";
