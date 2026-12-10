/**
 * The live human-in-the-loop seam (DESIGN §7.1, SPEC §11.4): declarative-ai's hub
 * (`@declarative-ai/hw`, mist-weaver-framework R8). JaiRA's half is the record a park is written to
 * (`pending_interactions` in `@jaira/persistence`) and the views that answer it.
 */
export { InteractionHub, type HubRequest, type InteractionHubOptions, type RequestFate } from "@declarative-ai/hw";
