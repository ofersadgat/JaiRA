import { PhoneScreen } from "@jaira/ui/phoneScreen";
import { mountIsland } from "./host";

/** The phone island (decision 0039): a phone's screen, from the engine's listener on this machine. */
// What shows beside the phone is the side panel it stands in, as in Electron's window.
document.body.style.background = "var(--panel)";
mountIsland({
  drawn: "#island canvas",
  draw: (p, event) => <PhoneScreen url={String(p["url"] ?? "")} title={String(p["title"] ?? "The phone")} height={Number(p["height"] ?? 0)} look={p["look"] === true} onState={event("state")} />,
});
