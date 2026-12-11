import { classifyMarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useCallback } from "react";

import { normalizeNativeMarkdownUrl } from "../../lib/markdownLinks";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import type {
  MarkdownImageRenderer,
  NativeMarkdownTextStyle,
} from "../../native/SelectableMarkdownText.types";
import {
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "../threads/ThreadMarkdownImage";
import { ThreadMarkdownVideo } from "../threads/ThreadMarkdownVideo";

/** A bot reply, with the same image and video slots the thread transcript uses. */
export function BotMarkdown(props: {
  readonly text: string;
  readonly color: string;
  readonly style: NativeMarkdownTextStyle;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId | null;
  readonly workspaceRoot?: string | null;
}) {
  const renderImage: MarkdownImageRenderer = useCallback(
    (image) => {
      if (props.environmentId === undefined) {
        return <ThreadMarkdownImageUnavailable alt={image.alt} />;
      }
      const media = resolveMarkdownMediaPreview(image.href, {
        environmentId: props.environmentId,
        threadId: props.threadId ?? undefined,
        workspaceRoot: props.workspaceRoot ?? null,
        imageEmbed: true,
      });
      if (media?.kind === "video") {
        return <ThreadMarkdownVideo source={media.source} thumbnailVisible />;
      }
      const classified = classifyMarkdownImageSource(image.href, props.workspaceRoot ?? null);
      if (classified._tag === "Direct") {
        return (
          <ThreadMarkdownImageView
            uri={normalizeNativeMarkdownUrl(classified.uri)}
            sourceKey={classified.uri}
            unavailable={false}
            alt={image.alt}
            onPressPreview={() => undefined}
          />
        );
      }
      if (
        media?.kind === "image" &&
        "resource" in media.source &&
        media.source.resource._tag === "media-file"
      ) {
        return (
          <ThreadMarkdownImage
            environmentId={media.source.environmentId}
            resource={media.source.resource}
            alt={image.alt}
            srcFragment={media.source.srcFragment}
            actionsSource={media.source.actionsSource}
            onPressPreview={() => undefined}
          />
        );
      }
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    },
    [props.environmentId, props.threadId, props.workspaceRoot],
  );
  return (
    <SelectableMarkdownText
      markdown={props.text}
      renderImage={renderImage}
      textStyle={{ ...props.style, color: props.color, strongColor: props.color }}
    />
  );
}
