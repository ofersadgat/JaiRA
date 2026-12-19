import { createContext, useContext, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { View } from "@tamagui/core";
import { Img, naturalSizeOf } from "@mist-weaver-framework/ui";
import { iconRefsFor, type ProjectIconRef } from "@jaira/ui/projectIconModel";
import { useView, useViews } from "@jaira/ui/useView";

/**
 * A project's own icon (the person, 2026-12-19: "can we use project icons/logos when identifying a
 * project?"), wherever the project is named: its tile in the rail, its chip, the head of the address
 * and of the panel. It stands where the project's two letters or its dot stood, BESIDE its hue and not
 * in place of it — most projects have no icon, and the hue is what still ties those together.
 *
 *   the plate    a square of the size asked, rounded, on a fixed pale ground whatever the theme: an
 *                icon drawn in dark strokes on nothing (a favicon) is a hole in a dark window otherwise
 *   the picture  whole, inside the plate, in its own shape (a wide logo is not stretched square)
 *
 * The picture is the engine's to find (`projectIcon.ts`) and is asked for once per version
 * (`project:icon`); which workspace's a project draws is `iconRefsOf`. They are held ONCE, at the top
 * of the frame (`ProjectIcons`), and read from there by every mark: a list of two hundred conversations
 * draws two hundred chips, and each holding its own view would be four hundred listeners on the store.
 *
 * A project is given its picture only when the picture is in hand and its size known, so one without
 * an icon — or whose picture will not load — keeps its letters, with no blank in between.
 */
export interface ProjectIconPicture {
  src: string;
  width: number;
  height: number;
}

/** The plate's ground: the same in every theme and palette, as an app icon's own ground is. */
const PLATE = "#f2efe8";

const NONE: Readonly<Record<string, ProjectIconPicture>> = Object.freeze({});

const Pictures = createContext<Readonly<Record<string, ProjectIconPicture>>>(NONE);

/** Each picture's natural size, by the view it came as; `null` for one that would not load. */
const sizes = new Map<string, { width: number; height: number } | null>();

const keyOf = (ref: ProjectIconRef): string => `${ref.project}\u0000${ref.version}`;

/** Every listed workspace's icon, held for the frame under it — see the note above. */
export function ProjectIcons({ children }: { children: ReactNode }): JSX.Element {
  const projects = useView("project:list", undefined).value;
  const refs = iconRefsFor(projects);
  // One view per picture, however many workspaces draw it (the clones of one repository share theirs).
  const asked = useMemo(() => [...new Map(Object.values(refs).map((ref) => [keyOf(ref), ref])).values()], [refs]);
  const held = useViews("project:icon", asked);
  const [measured, setMeasured] = useState(0);
  // Mounted, not "this effect's run": the list changes under a measurement, and its answer still counts.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const measuring = useRef(new Set<string>());
  useEffect(() => {
    asked.forEach((ref, i) => {
      const src = held[i]?.value?.src;
      const key = keyOf(ref);
      if (src === undefined || sizes.has(key) || measuring.current.has(key)) return;
      measuring.current.add(key);
      const settle = (size: { width: number; height: number } | null): void => {
        sizes.set(key, size);
        measuring.current.delete(key);
        if (mounted.current) setMeasured((n) => n + 1);
      };
      naturalSizeOf(
        src,
        (width, height) => settle(width > 0 && height > 0 ? { width, height } : null),
        () => settle(null),
      );
    });
  }, [asked, held]);
  // The list is read again on every change to any task: the same pictures are then the same object, so
  // the marks drawn from them are not drawn again for it.
  const last = useRef<Readonly<Record<string, ProjectIconPicture>>>(NONE);
  const pictures = useMemo(() => {
    const byKey = new Map<string, ProjectIconPicture>();
    asked.forEach((ref, i) => {
      const src = held[i]?.value?.src;
      const size = sizes.get(keyOf(ref));
      if (src !== undefined && size !== undefined && size !== null) byKey.set(keyOf(ref), { src, width: size.width, height: size.height });
    });
    const out: Record<string, ProjectIconPicture> = {};
    for (const [project, ref] of Object.entries(refs)) {
      const picture = byKey.get(keyOf(ref));
      if (picture === undefined) continue;
      const was = last.current[project];
      out[project] = was !== undefined && was.src === picture.src && was.width === picture.width && was.height === picture.height ? was : picture;
    }
    const names = Object.keys(out);
    const same = names.length === Object.keys(last.current).length && names.every((project) => last.current[project] === out[project]);
    if (!same) last.current = names.length === 0 ? NONE : out;
    return last.current;
    // `measured`: a size arriving is what makes a picture drawable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs, asked, held, measured]);
  return <Pictures.Provider value={pictures}>{children}</Pictures.Provider>;
}

/** The icon of the workspace `project` names, once it can be drawn; nothing outside a frame that holds them. */
export function useProjectIcon(project: string | undefined): ProjectIconPicture | undefined {
  const pictures = useContext(Pictures);
  return project === undefined ? undefined : pictures[project];
}

/** The icon on its plate, `size` square. */
export function ProjectIconPlate({ icon, size, radius }: { icon: ProjectIconPicture; size: number; radius: number }): JSX.Element {
  const scale = Math.min(size / icon.width, size / icon.height);
  const width = Math.round(icon.width * scale * 100) / 100;
  const height = Math.round(icon.height * scale * 100) / 100;
  // A picture that fills the plate takes its corners too: not every platform clips a child to them.
  const fills = width >= size - 0.5 && height >= size - 0.5;
  return (
    <View width={size} height={size} borderRadius={radius} flexShrink={0} alignItems="center" justifyContent="center" overflow="hidden" backgroundColor={PLATE as never}>
      <Img src={icon.src} alt="" style={{ width, height, ...(fills ? { borderRadius: radius } : {}) }} />
    </View>
  );
}
