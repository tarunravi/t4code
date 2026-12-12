import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { BlurView } from "expo-blur";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { TextInputWrapper, type PasteEventPayload } from "expo-paste-input";
import { Fragment, useRef, useState, type ReactNode } from "react";
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { COMPOSER_BOTTOM_GUTTER } from "../../components/ComposerSurface";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useReduceMotionEnabled } from "../../lib/appState";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import { remoteAttachmentImageSource } from "../../lib/filePreviewGallery";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreadMarkdownImage } from "../threads/ThreadMarkdownImage";
import {
  ComposerDictationCancelAction,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { BotMarkdown } from "./BotMarkdown";
import { BotMascot, type BotMascotLook } from "./BotMascot";
import { CompactBubbleMenu } from "./BotChatRows";
import { botBubbleColor, botUserBubble, type BotChatBubble } from "./botChatBubbles";

/**
 * The bot's own chat. No thread bar, no project, and no branch row.
 * The header keeps a round back button and a round ellipsis, with the bot's
 * face centered between them and its name centered on the line below.
 * The ellipsis opens the profile. It does not offer a manual message-a-bot action.
 */
const BUBBLE_TEXT = 16.5;
const BUBBLE_LINE = 23;
const CHAT_EDGE_FADE = 16;

/** The route owns the voice session. This screen only renders it into the capsule. */
export type BotChatVoice = {
  readonly state: VoiceInputState;
  readonly isAvailable: boolean;
  readonly elapsedSeconds: number;
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly selection: { readonly start: number; readonly end: number };
  readonly onStart: () => void;
  readonly onStop: () => void;
  readonly onCancel: () => void;
  readonly onChangeSelection: (selection: { readonly start: number; readonly end: number }) => void;
};

export function BotChatScreen(props: {
  readonly name: string;
  readonly look: BotMascotLook;
  readonly bubbles: readonly BotChatBubble[];
  readonly draft: string;
  readonly sending: boolean;
  readonly working: boolean;
  /** Current work or a paused status above the composer. */
  readonly activity?: string | null;
  readonly pendingUserInput?: { readonly panel: ReactNode; readonly canCompose: boolean };
  readonly sendFill: string;
  readonly sendIcon: string;
  readonly unreadCount?: number;
  readonly faces?: Readonly<Record<string, BotMascotLook>>;
  readonly onChangeDraft: (text: string) => void;
  readonly attachments?: readonly DraftComposerAttachment[];
  readonly onPasteImages?: (uris: readonly string[]) => Promise<boolean>;
  readonly onPickImages?: () => Promise<void>;
  readonly onRemoveImage?: (id: string) => void;
  readonly onVoiceSettings?: () => void;
  /** Present when this chat can dictate. The idle mic stays up even when voice is unavailable. */
  readonly voice?: BotChatVoice;
  readonly onSend: () => void;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId | null;
  readonly workspaceRoot?: string | null;
  readonly replyTo?: string | null;
  readonly onClearReply?: () => void;
  readonly onMessageAction?: (
    action: "reply" | "up" | "down" | "add" | "copy",
    bubble: { readonly id: string; readonly text: string },
  ) => void;
  readonly onBack: () => void;
  /** The centered face. Opens the bot profile, not the thread settings. */
  readonly onOpenProfile: () => void;
  readonly onOpenMessaged: (id: string) => void;
  readonly onOpenFrom?: (id: string) => void;
  /** Sent receipts that belong just before this bubble. */
  readonly insertBefore?: (bubbleId: string) => ReactNode;
  /** Sent receipts after the last bubble, still above drafts that can be sent. */
  readonly insertAfterBubbles?: ReactNode;
  /** Pending drafts, just above the composer. */
  readonly footer?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, 12);
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  const { themeAppearance, themeVariables, fontFamilies, monoFontFamily } =
    useAppearancePreferences();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const followingEnd = useRef(true);
  const followEnd = () => {
    if (followingEnd.current) scrollRef.current?.scrollToEnd({ animated: false });
  };
  const activity = props.working ? gt`Working…` : (props.activity ?? null);
  const dark = themeAppearance === "dark";
  const page = themeVariables["--color-screen"];
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const bubble = botBubbleColor(dark ? "dark" : "light");
  const userBubble = botUserBubble(props.look);
  const placeholder = gt`Ask ${{ name: props.name }}`;
  const profileLabel = gt`${{ name: props.name }} profile`;
  const replyStyle: NativeMarkdownTextStyle = {
    color: foreground,
    strongColor: foreground,
    mutedColor: muted,
    linkColor: foreground,
    inlineCodeColor: foreground,
    codeColor: foreground,
    codeBackgroundColor: dark ? "#1C1C1E" : "#E4E4E7",
    codeBlockBackgroundColor: dark ? "#1C1C1E" : "#E4E4E7",
    fileTextColor: foreground,
    quoteMarkerColor: muted,
    dividerColor: muted,
    fontSize: BUBBLE_TEXT,
    lineHeight: BUBBLE_LINE,
    fontFamily: fontFamilies?.regular ?? "System",
    headingFontFamily: fontFamilies?.bold ?? "System",
    boldFontFamily: fontFamilies?.bold ?? "System",
    monoFontFamily: monoFontFamily ?? "Menlo",
  };
  const showComposer = props.pendingUserInput?.canCompose ?? true;
  const voice = props.voice;
  const voicePresentation = voice
    ? resolveVoiceComposerPresentation(voice.state, voice.elapsedSeconds, messages)
    : null;
  const dictating = voicePresentation?.statusKind === "active";
  const openMicrophoneSettings =
    voice?.state.phase === "error" && voice.state.errorAction === "settings";
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [pendingImages, setPendingImages] = useState(0);
  const sendDisabled =
    props.sending || pendingImages > 0 || (!props.draft.trim() && !props.attachments?.length);
  const paste = (event: PasteEventPayload) => {
    // UIKit already inserted text at the selection. Only the image event needs a JS edit.
    if (event.type === "text" || props.sending) return;
    if (event.type !== "images" || !event.uris.length || !props.onPasteImages) {
      Dialog.alert(gt`Could not paste images`);
      return;
    }
    const uris = [...new Set(event.uris)];
    setPendingImages((count) => count + uris.length);
    void props.onPasteImages(uris).finally(() => setPendingImages((count) => count - uris.length));
  };
  const glassFill = dark ? "rgba(38,38,42,0.78)" : "rgba(255,255,255,0.78)";
  const glassBorder = dark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.08)";
  const subtleCircle = dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.05)";
  const shadowStyle = {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: dark ? 0.32 : 0.08,
    shadowRadius: 8,
  } as const;
  const unread = props.unreadCount ?? 0;
  const faceFor = (name: string): BotMascotLook =>
    props.faces?.[name] ?? { handle: name, shape: "pebble", color: "gray" };
  return (
    <KeyboardAvoidingView
      automaticOffset
      behavior="padding"
      // Keep the resting inset fixed and let the keyboard animation replace it with the gutter.
      keyboardVerticalOffset={COMPOSER_BOTTOM_GUTTER - bottomInset}
      style={{ flex: 1, backgroundColor: page }}
    >
      <View
        testID="bot-chat"
        style={{ flex: 1, backgroundColor: page, paddingBottom: bottomInset }}
      >
        {/* Back and ellipsis stay on the top row. The name is centered under the face, in the channel between those controls. */}
        <View
          pointerEvents="box-none"
          style={{ paddingHorizontal: 16, paddingTop: insets.top + 4 }}
        >
          <View pointerEvents="box-none" style={{ alignItems: "flex-start", flexDirection: "row" }}>
            <Pressable
              accessibilityLabel={gt`Back`}
              accessibilityRole="button"
              hitSlop={8}
              onPress={props.onBack}
              style={{ height: 44, width: 44, ...shadowStyle }}
            >
              <View
                style={{
                  alignItems: "center",
                  borderColor: glassBorder,
                  borderRadius: 22,
                  borderWidth: StyleSheet.hairlineWidth,
                  height: 44,
                  justifyContent: "center",
                  overflow: "hidden",
                  width: 44,
                }}
              >
                <BlurView
                  intensity={70}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                  tint={dark ? "dark" : "light"}
                />
                <View
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { backgroundColor: glassFill }]}
                />
                <SymbolView
                  name="chevron.left"
                  size={18}
                  tintColor={foreground}
                  type="monochrome"
                />
              </View>
              {unread > 0 ? (
                <View
                  style={{
                    alignItems: "center",
                    backgroundColor: "#2A92FE",
                    borderRadius: 9,
                    height: 18,
                    justifyContent: "center",
                    minWidth: 18,
                    paddingHorizontal: 4,
                    position: "absolute",
                    right: -4,
                    top: -4,
                  }}
                >
                  <AppText style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "700" }}>
                    {unread > 9 ? "9+" : String(unread)}
                  </AppText>
                </View>
              ) : null}
            </Pressable>

            <Pressable
              accessibilityLabel={profileLabel}
              accessibilityRole="button"
              onPress={props.onOpenProfile}
              style={{
                alignItems: "center",
                flex: 1,
                minWidth: 0,
                paddingHorizontal: 8,
              }}
            >
              <BotMascot bot={props.look} canvasColor={page} size={36} />
              <AppText
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                ellipsizeMode="tail"
                maxFontSizeMultiplier={1.6}
                numberOfLines={1}
                style={{
                  color: foreground,
                  fontSize: 17,
                  fontWeight: "600",
                  marginTop: 4,
                  textAlign: "center",
                  width: "100%",
                }}
              >
                {props.name}
              </AppText>
            </Pressable>

            <Pressable
              accessibilityLabel={gt`${{ name: props.name }} actions`}
              accessibilityRole="button"
              hitSlop={8}
              onPress={props.onOpenProfile}
              style={{ height: 44, width: 44, ...shadowStyle }}
            >
              <View
                style={{
                  alignItems: "center",
                  borderColor: glassBorder,
                  borderRadius: 22,
                  borderWidth: StyleSheet.hairlineWidth,
                  height: 44,
                  justifyContent: "center",
                  overflow: "hidden",
                  width: 44,
                }}
              >
                <BlurView
                  intensity={70}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                  tint={dark ? "dark" : "light"}
                />
                <View
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { backgroundColor: glassFill }]}
                />
                <SymbolView name="ellipsis" size={18} tintColor={foreground} type="monochrome" />
              </View>
            </Pressable>
          </View>
        </View>

        <View style={{ flex: 1, overflow: "hidden" }}>
          <ScrollView
            ref={scrollRef}
            contentContainerStyle={{
              flexGrow: props.bubbles.length === 0 ? 1 : undefined,
              gap: 10,
              paddingBottom: props.working ? 6 : 16,
              paddingHorizontal: 14,
              paddingTop: CHAT_EDGE_FADE + 10,
            }}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            onScrollBeginDrag={() => {
              followingEnd.current = false;
            }}
            onScroll={({ nativeEvent: event }) => {
              followingEnd.current =
                event.contentSize.height - event.layoutMeasurement.height - event.contentOffset.y <
                BUBBLE_LINE * 2;
            }}
            scrollEventThrottle={32}
            onLayout={followEnd}
            onContentSizeChange={followEnd}
            style={{ flex: 1 }}
          >
            {props.bubbles.length === 0 &&
            activity === null &&
            props.pendingUserInput === undefined &&
            props.insertAfterBubbles == null ? (
              <View
                style={{
                  alignItems: "center",
                  flexGrow: 1,
                  gap: 12,
                  justifyContent: "center",
                  paddingHorizontal: 24,
                }}
              >
                <BotMascot bot={props.look} canvasColor={page} size={88} />
                <AppText style={{ color: muted, fontSize: 16, textAlign: "center" }}>
                  {gt`Say hi to ${{ name: props.name }}`}
                </AppText>
              </View>
            ) : (
              props.bubbles.map((item) => (
                <Fragment key={item.id}>
                  {props.insertBefore?.(item.id)}
                  <ChatBubble
                    botBubble={bubble}
                    botText={foreground}
                    bubble={item}
                    environmentId={props.environmentId}
                    onPressPreview={setPreview}
                    face={
                      item.side === "messaged" || item.side === "from"
                        ? faceFor(item.name)
                        : undefined
                    }
                    muted={muted}
                    replyStyle={replyStyle}
                    threadId={props.threadId}
                    userFill={userBubble.fill}
                    userText={userBubble.text}
                    workspaceRoot={props.workspaceRoot}
                    onMessageAction={props.onMessageAction}
                    onOpenFrom={props.onOpenFrom}
                    onOpenMessaged={props.onOpenMessaged}
                  />
                </Fragment>
              ))
            )}
            {props.insertAfterBubbles}
            {props.footer}
          </ScrollView>
          <View
            pointerEvents="none"
            style={{ position: "absolute", top: 0, left: 0, right: 0, height: CHAT_EDGE_FADE }}
          >
            <Svg height="100%" width="100%">
              <Defs>
                <LinearGradient id="bot-chat-top-fade" x1="0%" x2="0%" y1="0%" y2="100%">
                  <Stop offset="0%" stopColor={page} stopOpacity={1} />
                  <Stop offset="100%" stopColor={page} stopOpacity={0} />
                </LinearGradient>
              </Defs>
              <Rect fill="url(#bot-chat-top-fade)" height="100%" width="100%" x="0" y="0" />
            </Svg>
          </View>
        </View>
        {props.pendingUserInput ? (
          <View
            style={{
              flexShrink: 1,
              paddingBottom: showComposer ? 4 : 0,
              paddingHorizontal: 12,
            }}
          >
            {props.pendingUserInput.panel}
          </View>
        ) : props.working && activity !== null ? (
          <BotWorkIndicator label={activity} look={props.look} />
        ) : activity !== null ? (
          <AppText
            accessibilityLiveRegion="polite"
            numberOfLines={1}
            style={{ color: foreground, fontSize: 15, paddingHorizontal: 18, paddingVertical: 6 }}
          >
            {activity}
          </AppText>
        ) : null}

        {showComposer && props.replyTo ? (
          <View
            style={{
              alignItems: "center",
              flexDirection: "row",
              gap: 8,
              paddingHorizontal: 18,
              paddingTop: 4,
            }}
          >
            <AppText numberOfLines={1} style={{ color: muted, flex: 1, fontSize: 13 }}>
              {gt`Replying to ${{ text: props.replyTo }}`}
            </AppText>
            <Pressable accessibilityLabel={gt`Clear reply`} onPress={props.onClearReply}>
              <AppText style={{ color: foreground, fontSize: 13 }}>{gt`Clear`}</AppText>
            </Pressable>
          </View>
        ) : null}
        {showComposer ? (
          <View
            style={{
              paddingHorizontal: 14,
              paddingTop: 4,
            }}
          >
            {props.attachments?.length || pendingImages ? (
              <ComposerAttachmentStrip
                environmentId={props.environmentId}
                attachments={props.attachments ?? []}
                pendingImageCount={pendingImages}
                onPressPreview={setPreview}
                onRemove={(id) => {
                  if (!props.sending) props.onRemoveImage?.(id);
                }}
              />
            ) : null}
            {voice ? (
              <ComposerDictationError
                error={voice.state.phase === "error" ? voice.state.error : null}
                onDismiss={voice.onCancel}
                openMicrophoneSettings={openMicrophoneSettings}
                onVoiceSettings={props.onVoiceSettings}
              />
            ) : null}
            <View
              style={{
                borderRadius: 28,
                minHeight: 54,
                ...shadowStyle,
              }}
            >
              <View
                style={{
                  borderColor: glassBorder,
                  borderRadius: 28,
                  borderWidth: 1,
                  minHeight: 54,
                  overflow: "hidden",
                }}
              >
                <BlurView
                  intensity={75}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                  tint={dark ? "dark" : "light"}
                />
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      backgroundColor: dark ? "rgba(28,28,30,0.78)" : "rgba(255,255,255,0.88)",
                    },
                  ]}
                />
                <View
                  style={{
                    alignItems: "center",
                    flexDirection: "row",
                    gap: dictating ? 0 : 6,
                    minHeight: 52,
                    paddingHorizontal: dictating ? 0 : 8,
                  }}
                >
                  {dictating && voice && voicePresentation ? (
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <ComposerDictationToolbar
                        showsDictation
                        visible
                        onHidden={focusStart}
                        onShown={focusFinish}
                      >
                        <View
                          style={{
                            alignItems: "center",
                            flex: 1,
                            flexDirection: "row",
                            height: 44,
                          }}
                        >
                          <ComposerDictationCancelAction
                            presentation={voicePresentation}
                            onCancel={voice.onCancel}
                          />
                          <ComposerDictationStatus
                            audioLevels={voice.audioLevels}
                            elapsedSeconds={voice.elapsedSeconds}
                            phase={voice.state.phase}
                            presentation={voicePresentation}
                          />
                          <ComposerDictationPrimaryAction
                            ref={dictationFinishRef}
                            isAvailable={voice.isAvailable}
                            presentation={voicePresentation}
                            state={voice.state}
                            onCancel={voice.onCancel}
                            onConfirm={voice.onStop}
                            onStart={voice.onStart}
                          />
                        </View>
                      </ComposerDictationToolbar>
                    </View>
                  ) : (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt`Photo Library`}
                        disabled={props.sending || !props.onPickImages}
                        onPress={props.onPickImages}
                        style={{
                          alignItems: "center",
                          backgroundColor: subtleCircle,
                          borderRadius: 18,
                          height: 36,
                          justifyContent: "center",
                          width: 36,
                        }}
                      >
                        <SymbolView
                          name="plus"
                          size={17}
                          tintColor={foreground}
                          type="monochrome"
                        />
                      </Pressable>
                      <TextInputWrapper onPaste={paste} style={{ flex: 1, minWidth: 0 }}>
                        <TextInput
                          accessibilityLabel={placeholder}
                          editable={!props.sending}
                          onChangeText={props.onChangeDraft}
                          onSelectionChange={(event) =>
                            voice?.onChangeSelection(event.nativeEvent.selection)
                          }
                          onSubmitEditing={sendDisabled ? undefined : props.onSend}
                          placeholder={placeholder}
                          placeholderTextColor={muted}
                          returnKeyType="send"
                          selection={voice?.selection}
                          style={{
                            color: foreground,
                            fontSize: 16.5,
                            minHeight: 44,
                            paddingHorizontal: 4,
                            paddingVertical: 10,
                          }}
                          submitBehavior="submit"
                          value={props.draft}
                        />
                      </TextInputWrapper>
                      {/* ComposerDictationStartAction returns nothing when voice is unavailable. Keep this mic so the tap can show that error. */}
                      <Pressable
                        ref={dictationStartRef}
                        accessibilityLabel={
                          openMicrophoneSettings
                            ? gt`Open microphone settings`
                            : gt`Start dictation`
                        }
                        accessibilityRole="button"
                        hitSlop={4}
                        disabled={props.sending}
                        onPress={() => {
                          if (!voice) {
                            Dialog.alert(gt`Voice transcription is not available.`);
                            return;
                          }
                          if (openMicrophoneSettings) {
                            voice.onCancel();
                            void Linking.openSettings();
                            return;
                          }
                          voice.onStart();
                        }}
                        style={{
                          alignItems: "center",
                          backgroundColor: subtleCircle,
                          borderRadius: 18,
                          height: 36,
                          justifyContent: "center",
                          width: 36,
                        }}
                      >
                        <SymbolView name="mic" size={18} tintColor={muted} type="monochrome" />
                      </Pressable>
                      <Pressable
                        accessibilityLabel={gt`Send`}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: sendDisabled }}
                        disabled={sendDisabled}
                        onPress={props.onSend}
                        style={{
                          alignItems: "center",
                          backgroundColor: props.sendFill,
                          borderRadius: 18,
                          height: 36,
                          justifyContent: "center",
                          opacity: sendDisabled ? 0.5 : 1,
                          width: 36,
                        }}
                      >
                        <SymbolView
                          name="arrow.up"
                          size={16}
                          tintColor={props.sendIcon}
                          type="monochrome"
                        />
                      </Pressable>
                    </>
                  )}
                </View>
              </View>
            </View>
          </View>
        ) : null}
        <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
      </View>
    </KeyboardAvoidingView>
  );
}

function BotWorkIndicator({
  label,
  look,
}: {
  readonly label: string;
  readonly look: BotMascotLook;
}) {
  const reducedMotion = useReduceMotionEnabled();
  const { themeVariables } = useAppearancePreferences();
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      style={{
        alignItems: "center",
        alignSelf: "flex-start",
        flexDirection: "row",
        gap: 8,
        paddingHorizontal: 18,
        paddingTop: 6,
        paddingBottom: 4,
      }}
    >
      <BotMascot
        bot={look}
        canvasColor={themeVariables["--color-screen"]}
        size={28}
        working={!reducedMotion}
      />
      <AppText
        numberOfLines={1}
        style={{
          color: themeVariables["--color-foreground"],
          flexShrink: 1,
          fontSize: 15,
          fontWeight: "500",
        }}
      >
        {label}
      </AppText>
    </View>
  );
}

function CreditLine(props: {
  readonly label: string;
  readonly face: BotMascotLook;
  readonly muted: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      onPress={props.onPress}
      style={{
        alignItems: "center",
        alignSelf: "center",
        flexDirection: "row",
        gap: 6,
        justifyContent: "center",
        minHeight: 44,
        paddingHorizontal: 8,
      }}
    >
      <BotMascot bot={props.face} size={16} />
      <AppText style={{ color: props.muted, fontSize: 13 }}>{props.label}</AppText>
    </Pressable>
  );
}

function BotReplyText(props: {
  readonly text: string;
  readonly color: string;
  readonly style: NativeMarkdownTextStyle;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId | null;
  readonly workspaceRoot?: string | null;
}) {
  return (
    <BotMarkdown
      color={props.color}
      environmentId={props.environmentId}
      style={props.style}
      text={props.text}
      threadId={props.threadId}
      workspaceRoot={props.workspaceRoot}
    />
  );
}

function ChatBubble(props: {
  readonly bubble: BotChatBubble;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly botBubble: string;
  readonly botText: string;
  readonly userFill: string;
  readonly userText: string;
  readonly replyStyle: NativeMarkdownTextStyle;
  readonly muted: string;
  readonly face?: BotMascotLook;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId | null;
  readonly workspaceRoot?: string | null;
  readonly onMessageAction?: (
    action: "reply" | "up" | "down" | "add" | "copy",
    bubble: { readonly id: string; readonly text: string },
  ) => void;
  readonly onOpenMessaged: (id: string) => void;
  readonly onOpenFrom?: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  if (props.bubble.side === "worked") {
    const seconds = props.bubble.seconds;
    const label =
      seconds === null
        ? gt`Worked`
        : gt`Worked for ${{ duration: formatDuration(seconds * 1000, m) }}`;
    return (
      <AppText
        accessibilityRole="text"
        style={{ alignSelf: "flex-start", color: props.muted, fontSize: 13, paddingHorizontal: 4 }}
      >
        {label}
      </AppText>
    );
  }
  if (props.bubble.side === "messaged" || props.bubble.side === "from") {
    const { name, id, side } = props.bubble;
    return (
      <CreditLine
        face={props.face ?? { handle: name, shape: "pebble", color: "gray" }}
        label={side === "from" ? gt`${{ name }} messaged you` : gt`Messaged ${{ name }}`}
        muted={props.muted}
        onPress={() => (side === "from" ? props.onOpenFrom?.(id) : props.onOpenMessaged(id))}
      />
    );
  }
  const user = props.bubble.side === "user";
  const text = props.bubble.text;
  const environmentId = props.environmentId;
  const body = (
    <View
      style={{
        alignSelf: user ? "flex-end" : "flex-start",
        backgroundColor: user ? props.userFill : props.botBubble,
        borderRadius: 22,
        maxWidth: user ? "82%" : "84%",
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}
    >
      {props.bubble.reaction === undefined ? null : (
        <View
          accessibilityLabel={props.bubble.reaction}
          style={{
            alignItems: "center",
            backgroundColor: props.botBubble,
            borderRadius: 14,
            height: 28,
            justifyContent: "center",
            position: "absolute",
            right: -6,
            top: -10,
            width: 28,
          }}
        >
          <AppText style={{ fontSize: 16 }}>{props.bubble.reaction}</AppText>
        </View>
      )}
      {environmentId
        ? props.bubble.images?.map((image) => {
            const source = remoteAttachmentImageSource(environmentId, image.id, image);
            return (
              <View key={image.id} style={{ width: 200, maxWidth: "100%" }}>
                <ThreadMarkdownImage
                  environmentId={environmentId}
                  resource={source.resource}
                  actionsSource={source.actionsSource}
                  alt={image.name}
                  onPressPreview={props.onPressPreview}
                />
              </View>
            );
          })
        : null}
      {!text ? null : user ? (
        <AppText
          style={{
            color: props.userText,
            fontSize: BUBBLE_TEXT,
            lineHeight: BUBBLE_LINE,
          }}
        >
          {text}
        </AppText>
      ) : (
        <BotReplyText
          color={props.botText}
          environmentId={props.environmentId}
          style={props.replyStyle}
          text={text}
          threadId={props.threadId}
          workspaceRoot={props.workspaceRoot}
        />
      )}
    </View>
  );
  if (!text || props.onMessageAction === undefined) return body;
  return (
    <CompactBubbleMenu
      actions={[
        { id: "reply", title: gt`Reply`, image: "arrowshape.turn.up.left" },
        { id: "up", title: gt`Thumbs up`, image: "hand.thumbsup" },
        { id: "down", title: gt`Thumbs down`, image: "hand.thumbsdown" },
        { id: "add", title: gt`Add to chat`, image: "plus.bubble" },
        { id: "copy", title: gt`Copy`, image: "doc.on.doc" },
      ]}
      accessibilityHint={gt`Long press for message actions`}
      accessibilityLabel={text}
      onAction={(id) => {
        if (id === "copy") {
          props.onMessageAction?.("copy", { id: props.bubble.id, text });
          return;
        }
        if (id === "reply" || id === "up" || id === "down" || id === "add") {
          props.onMessageAction?.(id, { id: props.bubble.id, text });
        }
      }}
    >
      <Pressable>{body}</Pressable>
    </CompactBubbleMenu>
  );
}
