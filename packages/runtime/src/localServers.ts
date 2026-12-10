/**
 * Which OpenAI-compatible servers are running on this machine, and what they serve.
 *
 * The `local` route needs a URL, and the person setting it up usually has one server running and
 * does not know — or has forgotten — which port it took. So Settings asks every place the usual
 * servers listen, all at once, with a short deadline each, and shows what answered: the URL to use
 * and the model ids to name. The route's configured URL is compared with every row, so the one in
 * use is marked, and asked too when it is none of them.
 *
 * On demand only — the page opening, Re-check. Nothing here polls: a server coming up is something
 * the person just did, and the button is right there.
 *
 * `GET {baseURL}/models` is the one call: every server here answers it, it costs nothing, and its
 * `{ data: [{ id }] }` is the list a person picks a model from. What does not answer that shape is
 * NOT up, whatever is listening — a dev server on 8080 is common, and it is not llama.cpp.
 */
export {
  LOCAL_PROBE_TIMEOUT_MS,
  LOCAL_SERVERS,
  discoverLocalServers,
  sameServerUrl,
  type LocalDiscoveryOptions,
  type LocalFetch,
} from "@mist-weaver-framework/connections/local-servers";
