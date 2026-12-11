import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { BlurView } from "expo-blur";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useRef, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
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
 * The header is a back button and the bot's face beside its name.
 */
export interface BotChatChoice {
  readonly id: string;
  readonly name: string;
}

const BUBBLE_TEXT = 16.5;
const BUBBLE_LINE = 23;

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
  /** The one line beside the face while a step is still running. */
  readonly activity?: string | null;
  readonly pendingUserInput?: { readonly panel: ReactNode; readonly canCompose: boolean };
  readonly sendFill: string;
  readonly sendIcon: string;
  readonly unreadCount?: number;
  readonly faces?: Readonly<Record<string, BotMascotLook>>;
  readonly onChangeDraft: (text: string) => void;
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
  readonly onOpenFrom?: (name: string) => void;
  /** Set while the person is picking which other bot to message. */
  readonly botChoices?: ReadonlyArray<BotChatChoice> | null;
  readonly onChooseBot?: (id: string) => void;
  readonly onCancelBotChoice?: () => void;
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
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  const { themeAppearance, themeVariables, fontFamilies, monoFontFamily } =
    useAppearancePreferences();
  const scrollRef = useRef<ScrollViewInstance>(null);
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
  const choosing = props.botChoices != null;
  const showComposer = !choosing && (props.pendingUserInput?.canCompose ?? true);
  const voice = props.voice;
  const voicePresentation = voice
    ? resolveVoiceComposerPresentation(voice.state, voice.elapsedSeconds, messages)
    : null;
  const dictating = voicePresentation?.statusKind === "active";
  const openMicrophoneSettings =
    voice?.state.phase === "error" && voice.state.errorAction === "settings";
  const bottomInset = Math.max(insets.bottom, 12) + (showComposer ? 72 : 0);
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
  const headerHeight = insets.top + 56;
  const faceFor = (name: string): BotMascotLook =>
    props.faces?.[name] ?? { handle: name, shape: "pebble", color: "gray" };
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1, backgroundColor: page }}
    >
      <View testID="bot-chat" style={{ flex: 1, backgroundColor: page }}>
        {choosing ? (
          <View style={{ flex: 1, paddingTop: headerHeight }}>
            <BotChoiceList
              bots={props.botChoices ?? []}
              foreground={foreground}
              muted={muted}
              onCancel={props.onCancelBotChoice}
              onChoose={props.onChooseBot}
            />
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            contentContainerStyle={{
              flexGrow: props.bubbles.length === 0 ? 1 : undefined,
              gap: 10,
              paddingBottom: 16,
              paddingHorizontal: 14,
              paddingTop: headerHeight + 8,
            }}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
            style={{ flex: 1, minHeight: props.pendingUserInput ? headerHeight + 8 : undefined }}
          >
            {props.bubbles.length === 0 &&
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
                <BotMascot bot={props.look} size={88} working />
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
            {props.working ? (
              <View
                accessibilityLabel={props.activity ?? gt`Handling it`}
                accessibilityRole="text"
                style={{
                  alignItems: "center",
                  alignSelf: "flex-start",
                  flexDirection: "row",
                  gap: 10,
                  maxWidth: "85%",
                  paddingVertical: 4,
                }}
              >
                <BotMascot bot={props.look} size={26} working />
                <AppText numberOfLines={1} style={{ color: muted, flexShrink: 1, fontSize: 15 }}>
                  {props.activity ?? gt`Handling it`}
                </AppText>
              </View>
            ) : null}
          </ScrollView>
        )}
        {!choosing && props.pendingUserInput ? (
          <View
            style={{
              flexShrink: 1,
              paddingBottom: bottomInset,
              paddingHorizontal: 12,
            }}
          >
            {props.pendingUserInput.panel}
          </View>
        ) : null}

        {/* Soft translucent top fade so messages glide cleanly behind the floating header. */}
        <View
          pointerEvents="none"
          style={{
            height: headerHeight + 28,
            left: 0,
            position: "absolute",
            right: 0,
            top: 0,
            zIndex: 5,
          }}
        >
          <Svg height="100%" width="100%">
            <Defs>
              <LinearGradient id="bot-chat-top-fade" x1="0%" x2="0%" y1="0%" y2="100%">
                <Stop offset="0%" stopColor={page} stopOpacity={1} />
                <Stop offset="48%" stopColor={page} stopOpacity={0.94} />
                <Stop offset="76%" stopColor={page} stopOpacity={0.62} />
                <Stop offset="100%" stopColor={page} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect fill="url(#bot-chat-top-fade)" height="100%" width="100%" x="0" y="0" />
          </Svg>
        </View>

        {/* Floating glass header: back button, centered mascot + frosted name capsule, menu button. */}
        <View
          pointerEvents="box-none"
          style={{
            alignItems: "center",
            left: 0,
            paddingTop: insets.top + 4,
            position: "absolute",
            right: 0,
            top: 0,
            zIndex: 10,
          }}
        >
          <View
            pointerEvents="box-none"
            style={{ alignItems: "center", minHeight: 68, width: "100%" }}
          >
            <Pressable
              accessibilityLabel={gt`Back`}
              accessibilityRole="button"
              hitSlop={8}
              onPress={props.onBack}
              style={{
                height: 44,
                left: 16,
                position: "absolute",
                top: 4,
                width: 44,
                ...shadowStyle,
              }}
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
                alignSelf: "center",
                flexDirection: "row",
                gap: 8,
                maxWidth: "62%",
                minHeight: 44,
              }}
            >
              <BotMascot bot={props.look} size={28} />
              <AppText
                numberOfLines={1}
                style={{ color: foreground, flexShrink: 1, fontSize: 17, fontWeight: "600" }}
              >
                {props.name}
              </AppText>
            </Pressable>
          </View>
        </View>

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
              paddingBottom: Math.max(insets.bottom, 12),
              paddingHorizontal: 14,
              paddingTop: 4,
            }}
          >
            {voice ? (
              <ComposerDictationError
                error={voice.state.phase === "error" ? voice.state.error : null}
                onDismiss={voice.onCancel}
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
                      {/* Attachments are not on this chat. The plus is the capsule's leading control. */}
                      <View
                        accessibilityLabel={gt`Add`}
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
                      </View>
                      <TextInput
                        accessibilityLabel={placeholder}
                        onChangeText={props.onChangeDraft}
                        onSelectionChange={
                          voice
                            ? (event) => voice.onChangeSelection(event.nativeEvent.selection)
                            : undefined
                        }
                        onSubmitEditing={props.onSend}
                        placeholder={placeholder}
                        placeholderTextColor={muted}
                        returnKeyType="send"
                        selection={voice?.selection}
                        style={{
                          color: foreground,
                          flex: 1,
                          fontSize: 16.5,
                          minHeight: 44,
                          paddingHorizontal: 4,
                          paddingVertical: 10,
                        }}
                        submitBehavior="submit"
                        value={props.draft}
                      />
                      {/* ComposerDictationStartAction returns nothing when voice is unavailable. Keep this mic so the tap can show that error. */}
                      <Pressable
                        ref={dictationStartRef}
                        accessibilityLabel={
                          openMicrophoneSettings
                            ? gt`Open microphone settings`
                            : gt`Start dictation`
                        }
                        accessibilityRole="button"
                        onPress={() => {
                          if (!voice) return;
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
                        accessibilityState={{
                          disabled: props.sending || props.draft.trim().length === 0,
                        }}
                        disabled={props.sending || props.draft.trim().length === 0}
                        onPress={props.onSend}
                        style={{
                          alignItems: "center",
                          backgroundColor: props.sendFill,
                          borderRadius: 18,
                          height: 36,
                          justifyContent: "center",
                          opacity: props.draft.trim().length === 0 ? 0.5 : 1,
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
      </View>
    </KeyboardAvoidingView>
  );
}

function BotChoiceList(props: {
  readonly bots: ReadonlyArray<BotChatChoice>;
  readonly foreground: string;
  readonly muted: string;
  readonly onChoose?: (id: string) => void;
  readonly onCancel?: () => void;
}) {
  const gt = useGT();
  return (
    <View style={{ flex: 1, gap: 4, paddingHorizontal: 16, paddingTop: 12 }}>
      <AppText
        style={{ color: props.foreground, fontSize: 17, fontWeight: "600", paddingHorizontal: 8 }}
      >
        {gt`Message a bot`}
      </AppText>
      <AppText style={{ color: props.muted, paddingHorizontal: 8, paddingBottom: 8 }}>
        {gt`This stays in the chat.`}
      </AppText>
      {props.bots.length === 0 ? (
        <AppText style={{ color: props.muted, padding: 8 }}>{gt`No other bots`}</AppText>
      ) : (
        props.bots.map((bot) => (
          <Pressable
            key={bot.id}
            accessibilityLabel={bot.name}
            accessibilityRole="button"
            onPress={() => props.onChoose?.(bot.id)}
            style={{ justifyContent: "center", minHeight: 44, paddingHorizontal: 8 }}
          >
            <AppText style={{ color: props.foreground, fontSize: 17 }}>{bot.name}</AppText>
          </Pressable>
        ))
      )}
      <Pressable
        accessibilityLabel={gt`Cancel`}
        accessibilityRole="button"
        onPress={props.onCancel}
        style={{ justifyContent: "center", minHeight: 44, paddingHorizontal: 8 }}
      >
        <AppText style={{ color: props.muted }}>{gt`Cancel`}</AppText>
      </Pressable>
    </View>
  );
}

function CreditLine(props: {
  readonly lead: string;
  readonly name: string;
  readonly face: BotMascotLook;
  readonly muted: string;
  readonly onPress: () => void;
}) {
  const label = `${props.lead} ${props.name}`;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={props.onPress}
      style={{
        alignItems: "center",
        alignSelf: "center",
        flexDirection: "row",
        gap: 6,
        justifyContent: "center",
        minHeight: 28,
        paddingHorizontal: 8,
      }}
    >
      <AppText style={{ color: props.muted, fontSize: 13 }}>{props.lead}</AppText>
      <BotMascot bot={props.face} size={16} />
      <AppText style={{ color: props.muted, fontSize: 13 }}>{props.name}</AppText>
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
  readonly onOpenFrom?: (name: string) => void;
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
  if (props.bubble.side === "messaged") {
    const { name } = props.bubble;
    return (
      <CreditLine
        face={props.face ?? { handle: name, shape: "pebble", color: "gray" }}
        lead={gt`Message to`}
        muted={props.muted}
        name={name}
        onPress={() => props.onOpenMessaged(props.bubble.id)}
      />
    );
  }
  if (props.bubble.side === "from") {
    const { name, text } = props.bubble;
    return (
      <View style={{ alignSelf: "stretch", gap: 6, maxWidth: "84%" }}>
        <CreditLine
          face={props.face ?? { handle: name, shape: "pebble", color: "gray" }}
          lead={gt`Message from`}
          muted={props.muted}
          name={name}
          onPress={() => props.onOpenFrom?.(name)}
        />
        <View
          style={{
            alignSelf: "flex-start",
            backgroundColor: props.botBubble,
            borderRadius: 22,
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <BotReplyText
            color={props.botText}
            environmentId={props.environmentId}
            style={props.replyStyle}
            text={text}
            threadId={props.threadId}
            workspaceRoot={props.workspaceRoot}
          />
        </View>
      </View>
    );
  }
  const user = props.bubble.side === "user";
  const text = props.bubble.text;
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
      {user ? (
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
  if (props.onMessageAction === undefined) return body;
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
