import { useState, type JSX } from "react";
import { createPermissionModel, permissionSetsAt, type PermissionSet } from "@mist-weaver-framework/permissions";
import { NewPermissionSetDetail, PermissionSetDetail, PermissionsPane, PickPermissionSet, choiceOfTab, permissionSetRailRows, type PermissionSetChoiceOf } from "@mist-weaver-framework/settings-ui";
import { TOOL_SPECS, type PermissionSetRecord, type PermissionSetsView } from "@jaira/shared/browser";
import type { PermissionSetsChannel } from "@jaira/ui/permissionSetsHost";
import { PermissionSetsSection } from "../../../universal/src/components/settings/permissions/PermissionSets";
import type { Specimen } from "./registry";

/**
 * Settings → Tools → Permission sets (the framework's `PermissionsPane` and `PermissionSetCard`, in
 * JaiRA's look and with JaiRA's sections) as a specimen, over a channel held in the page: one built-in
 * set, and a bucket of the project's own. A save lands in the held records.
 *
 *  - `permissions-pane` — the project layer, nothing chosen.
 *  - `permissions-generic` — the framework's pane and card alone, over a small vocabulary of an app's
 *    own (an answer's tools: notes, labels, the web), in the framework's default look.
 */

const RECORDS: PermissionSetRecord[] = [
  { id: "ask-first", bucket: "", name: "ask-first", files: [{ layer: "system", file: "(built in)/ask-first.json", format: "json", decl: { read_file: "allow", other: "ask" } }] },
  {
    id: "control/careful",
    bucket: "control",
    name: "careful",
    files: [{ layer: "project", file: ".jaira/permission-sets/control/careful.json", format: "json", decl: { read_file: "allow", write_file: "ask", shell: "deny", "git status": "allow", web_fetch: { "github.com": "allow", "**": "ask" }, other: "deny" } }],
  },
];

function channelOf(): PermissionSetsChannel {
  const records = RECORDS.map((record) => ({ ...record, files: [...record.files] }));
  return {
    read: async () => ({ records, usedBy: { "control/careful": ["review"] }, tools: TOOL_SPECS.map((spec) => ({ name: spec.name })), layers: ["base", "project"] }) as unknown as PermissionSetsView,
    write: async ({ id, layer, permissionSet }) => {
      const record = records.find((one) => one.id === id);
      if (record !== undefined) record.files = [{ layer, file: `.jaira/permission-sets/${id}.json`, format: "json", decl: permissionSet }, ...record.files.filter((file) => file.layer !== layer)];
      return {};
    },
    reset: async () => ({}),
  };
}

const CHANNEL = channelOf();

function PermissionsPaneSpecimen(): JSX.Element {
  return <PermissionSetsSection channel={CHANNEL} layer="project" busy={false} />;
}

const GENERIC = createPermissionModel({
  app: "Notes",
  folder: ".notes",
  groups: [{ id: "comments", label: "Comments", hint: "what an answer may do to the comment it answers" }, { id: "web", label: "Web", hint: "reaching the network" }],
  tools: [
    { name: "label", label: "label", hint: "put a label on the comment", group: "comments" },
    { name: "note", label: "note", hint: "write a note beside the text", group: "comments" },
    { name: "propose", label: "propose", hint: "propose a change to the text", group: "comments" },
    { name: "fetch", label: "fetch", hint: "read a page", group: "web", scope: "site" },
  ],
});

const GENERIC_RECORDS: PermissionSetRecord[] = [
  { id: "careful", bucket: "", name: "careful", files: [{ layer: "base", file: ".notes/permission-sets/careful.json", format: "json", decl: { label: "allow", propose: "ask", fetch: { "example.com": "allow", "**": "deny" }, other: "ask" } }] },
];

function GenericPaneSpecimen(): JSX.Element {
  const [records, setRecords] = useState(GENERIC_RECORDS);
  const [tab, setTab] = useState<string | undefined>("permissionSet:careful");
  const [drafts, setDrafts] = useState<Record<string, PermissionSet>>({});
  const ats = permissionSetsAt(records, "base");
  const choice: PermissionSetChoiceOf | undefined = tab === undefined ? undefined : choiceOfTab(tab);
  const at = choice !== undefined && choice !== "bucket" && "permissionSet" in choice ? ats.find((one) => one.id === choice.permissionSet) : undefined;
  const view = { records, usedBy: {}, tools: GENERIC.vocabulary.tools.map((tool) => ({ name: tool.name })), layers: ["base" as const] };
  return (
    <PermissionsPane rows={permissionSetRailRows(GENERIC, ats, true, drafts)} selected={tab} onSelect={setTab} lead="Which tools an answer is offered, and what happens when each is called.">
      {at !== undefined ? (
        <PermissionSetDetail
          model={GENERIC}
          at={at}
          view={view}
          draft={drafts[at.id]}
          writable
          onDraft={(id, next) => setDrafts((was) => { const out = { ...was }; if (next === undefined) delete out[id]; else out[id] = next; return out; })}
          onSave={(id, set) => { setRecords((was) => was.map((one) => (one.id === id ? { ...one, files: [{ ...one.files[0]!, decl: GENERIC.declOfPermissionSet(set) as never }] } : one))); setDrafts({}); }}
          card={{ functions: ["smart"] }}
        />
      ) : choice !== undefined ? (
        <NewPermissionSetDetail ats={ats} choice={choice} onAdd={() => undefined} />
      ) : (
        <PickPermissionSet none={ats.length === 0} />
      )}
    </PermissionsPane>
  );
}

export const PERMISSIONS_SPECIMENS: Record<string, Specimen> = {
  "permissions-pane": { width: 960, rn: PermissionsPaneSpecimen },
  "permissions-generic": { width: 900, rn: GenericPaneSpecimen },
};
