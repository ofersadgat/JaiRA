/**
 * The one way a provider talks to a forge (decision 0004 §1): `@declarative-ai/connectors/git`' transport.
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
} from "@declarative-ai/connectors/git";