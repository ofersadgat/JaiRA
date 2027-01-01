import { useContext, type JSX } from "react";
import { Image } from "react-native";
import { View } from "@tamagui/core";
import type { SaidPicture } from "@jaira/shared/browser";
import { MessagePicturesContext, madeWords, useKeptPicture, type MadeBy } from "@jaira/ui/keptPictures";
import { Txt, useTokens } from "@mist-weaver-framework/ui";
import { SizedPicture } from "../SizedPicture";
import { Icon } from "../panel/Icon";

/**
 * The pictures a message names, under its words: each as tall as 420 and no wider than its column, sized by
 * the person (`SizedPicture`). One a message was ANSWERED with has a line under it: its name, what made it
 * and what that cost. One the person sent stands in their bubble, which is 280 wide for it, and has no line.
 */
export function SaidPictures({ pictures, turn, mine = false }: { pictures: readonly SaidPicture[]; turn?: number | undefined; mine?: boolean }): JSX.Element {
  const held = useContext(MessagePicturesContext);
  const made = turn === undefined ? undefined : held?.made.get(turn);
  return (
    <View flexDirection="column" gap={12} minWidth={0} {...(mine ? { width: 280, maxWidth: "100%", paddingVertical: 2 } : { paddingVertical: 4, paddingHorizontal: 2 })}>
      {pictures.map((picture, i) => (
        <One key={`${picture.path}:${i}`} picture={picture} project={held?.project} mine={mine} made={i === pictures.length - 1 ? made : undefined} />
      ))}
    </View>
  );
}

function One({ picture, project, mine, made }: { picture: SaidPicture; project: string | undefined; mine: boolean; made: MadeBy | undefined }): JSX.Element {
  const t = useTokens();
  const src = useKeptPicture(picture.path, project);
  const words = { voice: "app" as const, scale: 11.5 / 12.5, color: "dim" };
  if (src === null) return <Txt spec={words}>{`${picture.name} is not here any more.`}</Txt>;
  return (
    <View flexDirection="column" gap={5} minWidth={0}>
      {src === undefined ? <View width={mine ? 160 : 240} height={mine ? 107 : 160} borderRadius={6} backgroundColor={t.v("panel-2") as never} /> : <SizedPicture src={src} alt={picture.name} />}
      {mine ? null : (
        <View flexDirection="row" flexWrap="wrap" columnGap={8} rowGap={2} minWidth={0}>
          <Txt spec={{ voice: "data", scale: 11.5 / 12.5, color: "dim" }}>{picture.name}</Txt>
          {made !== undefined ? <Txt spec={words}>{madeWords(made)}</Txt> : null}
        </View>
      )}
    </View>
  );
}

/** A picture in a chip, 18 square; the clip until it is read. */
export function PictureThumb({ path, project }: { path: string; project: string | undefined }): JSX.Element {
  const t = useTokens();
  const src = useKeptPicture(path, project);
  if (src === undefined || src === null) return <Icon name="clip" size={12} color={String(t.v("dim"))} />;
  return <Image source={{ uri: src }} resizeMode="cover" style={{ width: 18, height: 18, borderRadius: 4, flexShrink: 0 }} />;
}
