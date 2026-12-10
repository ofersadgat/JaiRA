/**
 * UI functions (decision 0035): a workflow's own React components, found on the function search path,
 * typed from their props, and transpiled for the window. `@declarative-ai/hw-ui/node` since
 * mist-weaver-framework R8; JaiRA reads them with the one TypeScript compiler its scripts use, built
 * only when a UI module is first read.
 */
import { useUiCompiler } from "@declarative-ai/hw-ui/node";
import { scriptCompiler } from "./userModules";

useUiCompiler(() => scriptCompiler().ts as typeof import("typescript"));

export * from "@declarative-ai/hw-ui/node";
