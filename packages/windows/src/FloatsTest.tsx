import { useState, type JSX } from "react";
import { Text, View } from "react-native";
import type { PermissionStackView } from "@jaira/shared/browser";
import { boardOf, withLinesEdited, type LineEdit } from "@jaira/ui/permissionBoard";
import { ContextMenu } from "../../universal/src/components/Menu";
import { TipLayer } from "../../universal/src/components/floats/TipLayer";
import { OverlayHost, useFloatHole } from "../../universal/src/components/floats/overlay";
import { PermissionBoard } from "../../universal/src/components/chat/PermissionBoard";
import { WebView } from "../shims/react-native-webview";

/**
 * A development check of the floats with no clicking (`%TEMP%\jaira-windows-screen.txt` = `floats`):
 * a context menu open at a point (the native `MenuLayer`, a `Modal`) and a tooltip in the overlay
 * (`TipLayer.windows.tsx`).
 *
 * The menu stands over a page (a window of its own, which would draw over it): the page cuts the menu
 * out of itself (`useFloatHole`, `JairaWebView.cpp` `Place`), and so does the tip, by its layout. Under them a permission board of a small
 * stack, whose chips are dragged by a `Lift` (`PermissionBoard.tsx`); a move is written to the stack here.
 */
function viewOf(conversation: Record<string, unknown>): Pick<PermissionStackView, "layers" | "runtime"> {
  return {
    layers: [
      { id: "auto", scope: "built in", role: "bottom", icon: "layers", lines: 3, own: { glob: { "**": "ask", "credentials/**": "deny" }, grep: "ask", other: "ask" } },
      { id: "app/build", scope: "project", role: "named", icon: "layers", lines: 2, own: { glob: { "src/**": "allow" } } },
      { id: "tools", scope: "this conversation", role: "own", icon: "chat", lines: Object.keys(conversation).length, own: conversation },
    ],
    runtime: {},
  } as never;
}

/** A tip over the page, cut out of it by what its box's layout says (`useFloatHole`'s `onLayout`). */
function TestTip(): JSX.Element {
  const hole = useFloatHole();
  return (
    <View onLayout={hole} style={{ position: "absolute", left: 320, top: 60, backgroundColor: "#1f2333", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>
      <Text style={{ color: "#fff", fontSize: 12 }}>a tooltip in the overlay</Text>
    </View>
  );
}

function toggledOf(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

export function FloatsTest(): JSX.Element {
  const [open, setOpen] = useState(true);
  const [own, setOwn] = useState<Record<string, unknown>>({});
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set(["files", "files.search"]));
  const board = boardOf({ view: viewOf(own), open: { resources: opened, accesses: opened } });
  return (
    <View style={{ flex: 1, backgroundColor: "#f4f5f8" }}>
      <Text style={{ margin: 16, fontSize: 14, color: "#111" }}>Floats test: a menu at (60, 80) over a page, a tip at (320, 60), a board under them.</Text>
      <View style={{ position: "absolute", left: 40, top: 50, width: 420, height: 220 }}>
        <WebView source={{ html: "<body style='margin:0;background:#c0392b;color:#fff;font:20px sans-serif'><p style='margin:16px'>a page under the menu</p></body>" }} style={{ flex: 1 }} />
      </View>
      <View style={{ position: "absolute", left: 20, top: 300, right: 20 }}>
        <PermissionBoard
          board={board}
          order="tools"
          onToggle={(ref) => setOpened((was) => toggledOf(was, "access" in ref ? ref.access : "resource" in ref ? ref.resource : ref.key))}
          // Every move written to this conversation's own lines, whichever layer it named: a check of the drag, not of the stack.
          onCommit={async (edits: LineEdit[]) => setOwn((was) => withLinesEdited(was, edits))}
          maxHeight={420}
        />
      </View>
      {open ? (
        <ContextMenu
          anchor={{
            x: 60,
            y: 80,
            title: "A menu",
            items: [
              { label: "Open", onSelect: () => setOpen(false) },
              { label: "Rename", onSelect: () => setOpen(false) },
              { label: "Delete", danger: true, separator: true, onSelect: () => setOpen(false) },
            ],
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
      <TipLayer>
        <TestTip />
      </TipLayer>
      <OverlayHost />
    </View>
  );
}
