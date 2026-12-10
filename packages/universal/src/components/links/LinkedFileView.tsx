import { useEffect, useState, type JSX } from "react";
import { ScrollView } from "react-native";
import { View } from "@tamagui/core";
import { hasGrammar, type LinkedFile } from "@jaira/shared/browser";
import type { LinkRoot } from "@jaira/ui/panelStack";
import { invoke } from "@jaira/ui/store";
import { Island } from "../../islands";
import { Txt } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { CodeArea, IslandBand, useEditorAppearance } from "../files/CodeEdit";
import { Markdown } from "../Markdown";
import { LinkRootContext } from "./links";

/**
 * A file a link opened in context (`file` entry, `fileEntryOf`): read where the link means it
 * (`file:readLinked` — the task's worktree, else the project's checkout), and drawn as a reading:
 *
 *   markdown           rendered (`Markdown`), its own links relative to the same folder
 *   a type with a grammar   the code island, read-only, scrolled to the link's line
 *   other text         the plain box, read-only
 *   not readable       why, --dim, padding 12
 *
 * The whole panel is the file (the face's `full`, no scroll of the frame's): the island scrolls itself.
 */
export function LinkedFileView({ path, root, line, column }: { path: string; root: LinkRoot; line?: number | undefined; column?: number | undefined }): JSX.Element {
  const t = useTokens();
  const appearance = useEditorAppearance();
  const [read, setRead] = useState<{ file: LinkedFile } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    setRead(null);
    // In the promise: a client that throws at once (none yet, or gone) is a note here, not a crash.
    Promise.resolve()
      .then(() => invoke("file:readLinked", { path, ...(root.taskId !== undefined ? { taskId: root.taskId } : {}), ...(root.project !== undefined ? { project: root.project } : {}) }))
      .then((file) => live && setRead({ file }))
      .catch((e: unknown) => live && setRead({ error: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [path, root.taskId, root.project]);

  const note = (words: string): JSX.Element => (
    <Txt spec={{ voice: "app", scale: 12.5 / 12.5, color: "dim" }} padding={12}>
      {words}
    </Txt>
  );
  if (read === null) return note("Reading…");
  if ("error" in read) return note(read.error);
  const { file } = read;
  if (!file.exists) return note(`There is no ${path} in ${file.root}.`);
  if (file.text === null) return note(`${path} cannot be shown here: ${file.reason ?? "it is not text"}.`);
  if (file.mime === "text/markdown") {
    return (
      <ScrollView style={{ flex: 1 }}>
        <LinkRootContext.Provider value={{ ...root, base: dirOf(path) }}>
          <Markdown text={file.text} padding={[12, 14, 18, 14]} />
        </LinkRootContext.Provider>
      </ScrollView>
    );
  }
  if (hasGrammar(file.mime)) {
    return (
      <View flex={1} padding={8} backgroundColor={t.v("panel") as never}>
        <IslandBand min={120}>
          {(height) => (
            <Island
              component="code"
              height={height}
              appearance={appearance}
              props={{ text: file.text, mime: file.mime, readOnly: true, view: "write", file: file.file, ...(line !== undefined ? { reveal: { line, column: column ?? 1 } } : {}) }}
            />
          )}
        </IslandBand>
      </View>
    );
  }
  return (
    <View flex={1} padding={8}>
      <CodeArea value={file.text} readOnly onChange={() => undefined} appearance={appearance} />
    </View>
  );
}

/** The folder a path is in, as a link inside the file would be relative to: `""` at the top. */
function dirOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at < 0 ? "" : path.slice(0, at);
}
