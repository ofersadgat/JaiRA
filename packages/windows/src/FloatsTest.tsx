import { useState, type JSX } from "react";
import { Text, View } from "react-native";
import { ContextMenu } from "../../universal/src/components/Menu";
import { TipLayer } from "../../universal/src/components/floats/TipLayer";
import { OverlayHost } from "../../universal/src/components/floats/overlay";

/**
 * A development check of the floats with no clicking (`%TEMP%\jaira-windows-screen.txt` = `floats`):
 * a context menu open at a point (the native `MenuLayer`, a `Modal`) and a tooltip in the overlay
 * (`TipLayer.windows.tsx`).
 */
export function FloatsTest(): JSX.Element {
  const [open, setOpen] = useState(true);
  return (
    <View style={{ flex: 1, backgroundColor: "#f4f5f8" }}>
      <Text style={{ margin: 16, fontSize: 14, color: "#111" }}>Floats test: a menu at (60, 80), a tip at (320, 60).</Text>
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
        <View style={{ position: "absolute", left: 320, top: 60, backgroundColor: "#1f2333", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>
          <Text style={{ color: "#fff", fontSize: 12 }}>a tooltip in the overlay</Text>
        </View>
      </TipLayer>
      <OverlayHost />
    </View>
  );
}
