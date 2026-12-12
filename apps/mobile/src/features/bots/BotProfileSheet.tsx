import { BOT_COLORS, BOT_SHAPES } from "@t3tools/bots/look";
import type { BotHistoryRow } from "@t3tools/client-runtime/state/bot-history";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BotConnectorProfileNav } from "./botConnectorProfile";
import { BotMascot, type BotMascotLook } from "./BotMascot";

/**
 * The sheet behind the chat face. Edit is the shape and color picker.
 * Configure bot lists this bot's services on the profile. A service opens its
 * own setup, and Back returns here. There is no separate Connectors page.
 */
export function BotProfileSheet(props: {
  readonly name: string;
  readonly machine?: string;
  readonly look: BotMascotLook;
  readonly computerStatus: string;
  readonly hasLibrary: boolean;
  readonly connectors: ReactNode;
  readonly history: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly rows: readonly BotHistoryRow[];
  }>;
  readonly onClose: () => void;
  readonly onLibrary: () => void;
  readonly onHistory: (row: BotHistoryRow) => void;
  /**
   * The parent-model control. Rendered in the Configure bot group, after the
   * service rows. The profile does not own the picker.
   */
  readonly modelSetting?: ReactNode;
  readonly onComputer: () => void;
  readonly onShape: (shape: string) => void;
  readonly onColor: (color: string) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const page = themeVariables["--color-screen"];
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const card = dark ? "#1C1C1E" : "#FFFFFF";
  const chrome = dark ? "#2C2C2E" : "#E4E4E7";
  const [editing, setEditing] = useState(false);
  const [connectorId, setConnectorId] = useState<string | null>(null);
  const [pageName, setPageName] = useState<"profile" | "library" | "history">("profile");
  const atProfile = pageName === "profile" && connectorId === null;

  const profile = (
    <View
      testID="bot-profile"
      style={{
        backgroundColor: page,
        bottom: 0,
        left: 0,
        elevation: 30,
        position: "absolute",
        right: 0,
        top: 0,
        zIndex: 30,
      }}
    >
      <View
        style={{
          alignItems: "center",
          flexDirection: "row",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingTop: insets.top + 8,
        }}
      >
        <Pressable
          accessibilityLabel={atProfile ? gt`Close` : gt`Back`}
          accessibilityRole="button"
          onPress={() => {
            if (connectorId !== null) {
              setConnectorId(null);
              return;
            }
            if (pageName === "profile") props.onClose();
            else setPageName("profile");
          }}
          style={circle(chrome)}
        >
          <SymbolView
            name={atProfile ? "xmark" : "chevron.left"}
            size={16}
            tintColor={foreground}
            type="monochrome"
          />
        </Pressable>
      </View>

      {pageName === "history" ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }}
        >
          <AppText
            accessibilityRole="header"
            style={{ color: foreground, fontSize: 22, fontWeight: "700", paddingBottom: 12 }}
          >
            {gt`History`}
          </AppText>
          {props.history.length === 0 ? (
            <AppText style={{ color: muted, fontSize: 17, textAlign: "center" }}>
              {gt`No work yet`}
            </AppText>
          ) : (
            props.history.map((group) => (
              <View key={group.key} style={{ gap: 4, marginBottom: 16 }}>
                <AppText style={{ color: muted, fontSize: 13 }}>{group.label}</AppText>
                {group.rows.map((row) => {
                  const title = row.title || gt`Subagent`;
                  const status = row.running ? gt`Working` : gt`Finished`;
                  return (
                    <Pressable
                      accessibilityLabel={title}
                      accessibilityValue={{ text: status }}
                      accessibilityRole="button"
                      key={JSON.stringify([row.environmentId, row.id])}
                      onPress={() => props.onHistory(row)}
                      style={{ minHeight: 52, justifyContent: "center", paddingVertical: 6 }}
                    >
                      <AppText numberOfLines={1} style={{ color: foreground, fontSize: 17 }}>
                        {title}
                      </AppText>
                      <AppText numberOfLines={1} style={{ color: muted, fontSize: 13 }}>
                        {status}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
            ))
          )}
        </ScrollView>
      ) : pageName === "library" ? (
        <View style={{ flex: 1, justifyContent: "center", paddingHorizontal: 32 }}>
          <AppText style={{ color: muted, fontSize: 17, textAlign: "center" }}>
            {gt`Pages, files, and apps this Bot makes show up here`}
          </AppText>
        </View>
      ) : connectorId !== null ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          {props.connectors}
        </ScrollView>
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            alignItems: "center",
            paddingBottom: insets.bottom + 32,
            paddingHorizontal: 16,
          }}
        >
          <BotMascot bot={props.look} size={96} />
          <AppText
            accessibilityRole="header"
            ellipsizeMode="tail"
            numberOfLines={2}
            style={{
              color: foreground,
              fontSize: 28,
              fontWeight: "700",
              marginTop: 12,
              textAlign: "center",
              width: "100%",
            }}
          >
            {props.name}
          </AppText>
          {props.machine === undefined || props.machine === "" ? null : (
            <AppText
              style={{
                color: muted,
                fontSize: 15,
                marginTop: 4,
                textAlign: "center",
                width: "100%",
              }}
              testID="bot-home"
            >
              {gt`Runs on ${{ machine: props.machine }}`}
            </AppText>
          )}
          <Pressable
            accessibilityLabel={gt`Edit`}
            accessibilityRole="button"
            accessibilityState={{ expanded: editing }}
            onPress={() => setEditing((open) => !open)}
            style={{
              backgroundColor: chrome,
              borderRadius: 16,
              marginTop: 12,
              minHeight: 32,
              paddingHorizontal: 14,
              paddingVertical: 6,
            }}
          >
            <AppText style={{ color: foreground, fontSize: 15 }}>{gt`Edit`}</AppText>
          </Pressable>
          {editing ? (
            <LookPicker
              color={props.look.color ?? "gray"}
              foreground={foreground}
              muted={muted}
              onColor={props.onColor}
              onShape={props.onShape}
              shape={props.look.shape ?? "pebble"}
            />
          ) : null}
          <View style={{ alignSelf: "stretch", gap: 18, marginTop: 28 }}>
            <View style={group(card)}>
              <ProfileRow
                foreground={foreground}
                icon="folder"
                label={gt`Library`}
                muted={muted}
                onPress={() => {
                  if (props.hasLibrary) props.onLibrary();
                  else setPageName("library");
                }}
              />
              <ProfileRow
                foreground={foreground}
                icon="desktopcomputer"
                label={gt`Computer`}
                muted={muted}
                onPress={props.onComputer}
                value={props.computerStatus}
              />
              <ProfileRow
                foreground={foreground}
                icon="clock"
                label={gt`History`}
                muted={muted}
                onPress={() => setPageName("history")}
              />
            </View>
            <AppText style={{ color: muted, fontSize: 13, paddingHorizontal: 8 }}>
              {gt`Configure bot`}
            </AppText>
            <View style={group(card)}>
              {props.connectors}
              {props.modelSetting}
            </View>
          </View>
        </ScrollView>
      )}
    </View>
  );
  return (
    <BotConnectorProfileNav onOpen={setConnectorId} openId={connectorId}>
      {profile}
    </BotConnectorProfileNav>
  );
}

function circle(backgroundColor: string) {
  return {
    alignItems: "center" as const,
    backgroundColor,
    borderRadius: 18,
    height: 36,
    justifyContent: "center" as const,
    width: 36,
  };
}

function group(backgroundColor: string) {
  return {
    backgroundColor,
    borderRadius: 16,
    overflow: "hidden" as const,
  };
}

function ProfileRow(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly value?: string;
  readonly foreground: string;
  readonly muted: string;
  readonly onPress: () => void;
}) {
  const label = props.value === undefined ? props.label : `${props.label}, ${props.value}`;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={props.onPress}
      style={{
        alignItems: "center",
        flexDirection: "row",
        gap: 12,
        minHeight: 52,
        paddingHorizontal: 16,
      }}
    >
      <SymbolView name={props.icon} size={18} tintColor={props.foreground} type="monochrome" />
      <AppText style={{ color: props.foreground, flex: 1, fontSize: 17 }}>{props.label}</AppText>
      {props.value === undefined ? null : (
        <AppText style={{ color: props.muted, fontSize: 17 }}>{props.value}</AppText>
      )}
      <SymbolView name="chevron.right" size={14} tintColor={props.muted} type="monochrome" />
    </Pressable>
  );
}

function LookPicker(props: {
  readonly shape: string;
  readonly color: string;
  readonly foreground: string;
  readonly muted: string;
  readonly onShape: (shape: string) => void;
  readonly onColor: (color: string) => void;
}) {
  const gt = useGT();
  return (
    <View style={{ alignItems: "center", gap: 12, marginTop: 16 }}>
      <AppText style={{ color: props.muted, fontSize: 13 }}>{gt`Shape`}</AppText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        {BOT_SHAPES.map((shape) => (
          <Pressable
            key={shape}
            accessibilityLabel={gt`Shape ${{ shape }}`}
            accessibilityRole="button"
            accessibilityState={{ selected: shape === props.shape }}
            onPress={() => props.onShape(shape)}
            style={{
              alignItems: "center",
              borderColor: shape === props.shape ? props.foreground : "transparent",
              borderRadius: 10,
              borderWidth: 1,
              height: 36,
              justifyContent: "center",
              width: 36,
            }}
          >
            <BotMascot bot={{ handle: shape, shape, color: props.color }} size={22} />
          </Pressable>
        ))}
      </View>
      <AppText style={{ color: props.muted, fontSize: 13 }}>{gt`Color`}</AppText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        {BOT_COLORS.map((color) => (
          <Pressable
            key={color.id}
            accessibilityLabel={gt`Color ${{ color: color.id }}`}
            accessibilityRole="button"
            accessibilityState={{ selected: color.id === props.color }}
            onPress={() => props.onColor(color.id)}
            style={{
              backgroundColor: color.fill,
              borderColor: color.id === props.color ? props.foreground : props.muted,
              borderRadius: 12,
              borderWidth: color.id === props.color ? 2 : 1,
              height: 24,
              width: 24,
            }}
          />
        ))}
      </View>
    </View>
  );
}
