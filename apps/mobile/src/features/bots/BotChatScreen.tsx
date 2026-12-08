import { BlurView } from "expo-blur";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BotMascot, type BotMascotLook } from "./BotMascot";
import {
  BOT_HEADER_TRAILING_CLEARANCE,
  botBubbleColor,
  botUserBubble,
  type BotChatBubble,
} from "./botChatBubbles";

/**
 * The bot's own chat. No thread bar, no project, and no branch row.
 * The header floats over the messages: back, the face and name, and more.
 */
export interface BotChatChoice {
  readonly id: string;
  readonly name: string;
}

const BUBBLE_TEXT = 17;
const BUBBLE_LINE = 24;

export function BotChatScreen(props: {
  readonly name: string;
  readonly look: BotMascotLook;
  readonly bubbles: readonly BotChatBubble[];
  readonly draft: string;
  readonly sending: boolean;
  readonly working: boolean;
  /** The one line beside the face while a step is still running. */
  readonly activity?: string | null;
  readonly sendFill: string;
  readonly sendIcon: string;
  readonly unreadCount?: number;
  readonly faces?: Readonly<Record<string, BotMascotLook>>;
  readonly onChangeDraft: (text: string) => void;
  readonly onSend: () => void;
  readonly onBack: () => void;
  /** The centered face. Opens the bot profile, not the thread settings. */
  readonly onOpenProfile: () => void;
  readonly onOpenComputer?: () => void;
  readonly onMessageBot: () => void;
  readonly onOpenMessaged: (id: string) => void;
  readonly onOpenFrom?: (name: string) => void;
  /** Set while the person is picking which other bot to message. */
  readonly botChoices?: ReadonlyArray<BotChatChoice> | null;
  readonly onChooseBot?: (id: string) => void;
  readonly onCancelBotChoice?: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables, fontFamilies, monoFontFamily } =
    useAppearancePreferences();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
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
  const chrome = dark ? "#2C2C2E" : "#E4E4E7";
  const unread = props.unreadCount ?? 0;
  const faceFor = (name: string): BotMascotLook =>
    props.faces?.[name] ?? { handle: name, shape: "pebble", color: "gray" };
  const closeMenu = () => setMenuOpen(false);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1, backgroundColor: page }}
    >
      <View testID="bot-chat" style={{ flex: 1, backgroundColor: page }}>
        {choosing ? (
          <View style={{ flex: 1, paddingTop: insets.top + 88 }}>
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
              flexGrow: 1,
              justifyContent: "flex-end",
              paddingTop: insets.top + 96,
              paddingBottom: Math.max(insets.bottom, 12) + 72,
              paddingHorizontal: 16,
              gap: 12,
            }}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
          >
            {props.bubbles.map((item) => (
              <ChatBubble
                key={item.id}
                bubble={item}
                botBubble={bubble}
                botText={foreground}
                face={
                  item.side === "messaged" || item.side === "from" ? faceFor(item.name) : undefined
                }
                muted={muted}
                replyStyle={replyStyle}
                userFill={userBubble.fill}
                userText={userBubble.text}
                onOpenFrom={props.onOpenFrom}
                onOpenMessaged={props.onOpenMessaged}
              />
            ))}
            {props.working ? (
              <View
                accessibilityLabel={props.activity ?? gt`Handling it`}
                accessibilityRole="text"
                style={{
                  alignItems: "center",
                  alignSelf: "flex-start",
                  flexDirection: "row",
                  gap: 8,
                  maxWidth: "85%",
                }}
              >
                <BotMascot bot={props.look} size={22} working />
                <AppText numberOfLines={1} style={{ color: muted, flexShrink: 1, fontSize: 15 }}>
                  {props.activity ?? gt`Handling it`}
                </AppText>
              </View>
            ) : null}
          </ScrollView>
        )}

        <View
          pointerEvents="box-none"
          style={{
            alignItems: "center",
            left: 0,
            position: "absolute",
            right: 0,
            top: insets.top + 4,
          }}
        >
          <View
            pointerEvents="box-none"
            style={{ alignItems: "center", minHeight: 44, width: "100%" }}
          >
            <Pressable
              accessibilityLabel={gt`Back`}
              accessibilityRole="button"
              hitSlop={8}
              onPress={props.onBack}
              style={{
                alignItems: "center",
                backgroundColor: chrome,
                borderRadius: 18,
                height: 36,
                justifyContent: "center",
                left: 12,
                position: "absolute",
                top: 4,
                width: 36,
              }}
            >
              <SymbolView name="chevron.left" size={16} tintColor={foreground} type="monochrome" />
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
                    right: -6,
                    top: -6,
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
              style={{ alignItems: "center", alignSelf: "center" }}
            >
              <BotMascot bot={props.look} size={44} />
              <View
                style={{
                  backgroundColor: "#1C1C1E",
                  borderRadius: 12,
                  marginTop: 4,
                  paddingHorizontal: 10,
                  paddingVertical: 3,
                }}
              >
                <AppText numberOfLines={1} style={{ color: "#FFFFFF", fontSize: 13 }}>
                  {props.name}
                </AppText>
              </View>
            </Pressable>
            <Pressable
              accessibilityLabel={gt`More`}
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setMenuOpen((open) => !open)}
              style={{
                alignItems: "center",
                backgroundColor: chrome,
                borderRadius: 18,
                height: 36,
                justifyContent: "center",
                position: "absolute",
                right: BOT_HEADER_TRAILING_CLEARANCE,
                top: 4,
                width: 36,
              }}
            >
              <SymbolView name="ellipsis" size={16} tintColor={foreground} type="monochrome" />
            </Pressable>
          </View>
        </View>

        {menuOpen ? (
          <View
            style={{
              borderRadius: 16,
              overflow: "hidden",
              position: "absolute",
              right: BOT_HEADER_TRAILING_CLEARANCE,
              top: insets.top + 52,
              width: 220,
            }}
          >
            <BlurView
              intensity={80}
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
              tint={dark ? "dark" : "light"}
            />
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: dark ? "rgba(28,28,30,0.88)" : "rgba(255,255,255,0.9)" },
              ]}
            />
            <MenuRow
              color={foreground}
              label={gt`View profile`}
              onPress={() => {
                closeMenu();
                props.onOpenProfile();
              }}
            />
            {props.onOpenComputer ? (
              <MenuRow
                color={foreground}
                label={gt`Computer`}
                onPress={() => {
                  closeMenu();
                  props.onOpenComputer?.();
                }}
              />
            ) : null}
            <MenuRow
              color={foreground}
              label={gt`Message a bot`}
              onPress={() => {
                closeMenu();
                props.onMessageBot();
              }}
            />
          </View>
        ) : null}

        {choosing ? null : (
          <View
            style={{
              bottom: Math.max(insets.bottom, 12),
              left: 12,
              position: "absolute",
              right: 12,
            }}
          >
            <View style={{ borderRadius: 28, minHeight: 52, overflow: "hidden" }}>
              <BlurView
                intensity={70}
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
                tint={dark ? "dark" : "light"}
              />
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    backgroundColor: dark ? "rgba(28,28,30,0.72)" : "rgba(255,255,255,0.78)",
                  },
                ]}
              />
              <View
                style={{
                  alignItems: "center",
                  flexDirection: "row",
                  minHeight: 52,
                  paddingLeft: 6,
                  paddingRight: 6,
                }}
              >
                {/* Attachments are not on this chat. The plus is the capsule's leading control. */}
                <View
                  accessibilityLabel={gt`Add`}
                  style={{
                    alignItems: "center",
                    height: 36,
                    justifyContent: "center",
                    width: 36,
                  }}
                >
                  <SymbolView name="plus" size={18} tintColor={foreground} type="monochrome" />
                </View>
                <TextInput
                  accessibilityLabel={placeholder}
                  onChangeText={props.onChangeDraft}
                  onSubmitEditing={props.onSend}
                  placeholder={placeholder}
                  placeholderTextColor={muted}
                  returnKeyType="send"
                  style={{
                    color: foreground,
                    flex: 1,
                    fontSize: 17,
                    minHeight: 44,
                    paddingVertical: 10,
                  }}
                  submitBehavior="submit"
                  value={props.draft}
                />
                <View accessibilityLabel={gt`Microphone`} style={{ paddingHorizontal: 6 }}>
                  <SymbolView name="mic" size={20} tintColor={muted} type="monochrome" />
                </View>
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
                    opacity: props.draft.trim().length === 0 ? 0.45 : 1,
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
              </View>
            </View>
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

function MenuRow(props: {
  readonly label: string;
  readonly color: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      onPress={props.onPress}
      style={{ justifyContent: "center", minHeight: 44, paddingHorizontal: 16 }}
    >
      <AppText style={{ color: props.color, fontSize: 17 }}>{props.label}</AppText>
    </Pressable>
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
    <View style={{ flex: 1, gap: 4, paddingHorizontal: 12, paddingTop: 12 }}>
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
}) {
  return (
    <SelectableMarkdownText
      markdown={props.text}
      textStyle={{ ...props.style, color: props.color, strongColor: props.color }}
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
  readonly onOpenMessaged: (id: string) => void;
  readonly onOpenFrom?: (name: string) => void;
}) {
  const gt = useGT();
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
      <View style={{ alignSelf: "stretch", gap: 6, maxWidth: "85%" }}>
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
            borderRadius: 20,
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <BotReplyText color={props.botText} style={props.replyStyle} text={text} />
        </View>
      </View>
    );
  }
  const user = props.bubble.side === "user";
  return (
    <View
      style={{
        alignSelf: user ? "flex-end" : "flex-start",
        backgroundColor: user ? props.userFill : props.botBubble,
        borderRadius: 20,
        maxWidth: "85%",
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}
    >
      {user ? (
        <AppText
          style={{
            color: props.userText,
            fontSize: BUBBLE_TEXT,
            lineHeight: BUBBLE_LINE,
          }}
        >
          {props.bubble.text}
        </AppText>
      ) : (
        <BotReplyText color={props.botText} style={props.replyStyle} text={props.bubble.text} />
      )}
    </View>
  );
}
