import { connectorActionsFor, connectorSurface, type BotConnector } from "@t3tools/bots/connectors";
import { useGT } from "gt-react-native";
import { createContext, use, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

/** The profile sheet owns which service is open. Settings keeps that state itself. */
export const BotConnectorProfileContext = createContext<{
  readonly openId: string | null;
  readonly onOpen: (id: string) => void;
} | null>(null);

export function BotConnectorProfileNav(props: {
  readonly openId: string | null;
  readonly onOpen: (id: string) => void;
  readonly children: ReactNode;
}) {
  return (
    <BotConnectorProfileContext.Provider value={{ openId: props.openId, onOpen: props.onOpen }}>
      {props.children}
    </BotConnectorProfileContext.Provider>
  );
}

/** Service rows, or one service's setup. The profile sheet navigates; settings uses local state. */
export function BotConnectorList(props: {
  readonly connectors: readonly BotConnector[] | null;
  readonly error: string | null;
  readonly botName: string;
  readonly canWrite: boolean;
  readonly pending: boolean;
  readonly onAdd: () => void;
  readonly onConnectGmail: () => void;
}) {
  const gt = useGT();
  const profile = use(BotConnectorProfileContext);
  const [localOpenId, setLocalOpenId] = useState<string | null>(null);
  const openId = profile === null ? localOpenId : profile.openId;
  const setOpenId = profile === null ? setLocalOpenId : profile.onOpen;
  const open = props.connectors?.find((connector) => connector.id === openId) ?? null;

  if (open !== null) {
    return (
      <View>
        {profile === null ? (
          <Pressable
            accessibilityLabel={gt`Back`}
            accessibilityRole="button"
            onPress={() => setLocalOpenId(null)}
          >
            <AppText>{gt`Back`}</AppText>
          </Pressable>
        ) : null}
        <ConnectorSetup
          botName={props.botName}
          connector={open}
          disabled={!props.canWrite || props.pending}
          onConnectGmail={props.onConnectGmail}
          pending={props.pending}
        />
      </View>
    );
  }

  return (
    <View>
      {props.error !== null && props.connectors === null ? (
        <AppText style={{ fontSize: 15, paddingHorizontal: 16, paddingVertical: 12 }}>
          {gt`Could not load connectors.`}
        </AppText>
      ) : null}
      {props.connectors === null && props.error === null ? (
        <AppText style={{ fontSize: 15, paddingHorizontal: 16, paddingVertical: 12 }}>
          {gt`Loading connectors…`}
        </AppText>
      ) : null}
      {props.connectors?.map((connector) => (
        <ServiceRow
          key={connector.id}
          label={connector.name}
          onPress={() => setOpenId(connector.id)}
          value={connector.connected ? (connector.account ?? gt`Connected`) : undefined}
        />
      ))}
      {props.canWrite ? <ServiceRow icon="plus" label={gt`Add`} onPress={props.onAdd} /> : null}
    </View>
  );
}

function ServiceRow(props: {
  readonly label: string;
  readonly value?: string;
  readonly icon?: "link" | "plus";
  readonly onPress: () => void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  return (
    <Pressable
      accessibilityLabel={
        props.value === undefined ? props.label : `${props.label}, ${props.value}`
      }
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
      <SymbolView name={props.icon ?? "link"} size={18} tintColor={foreground} type="monochrome" />
      <AppText style={{ color: foreground, flex: 1, fontSize: 17 }}>{props.label}</AppText>
      {props.value === undefined ? null : (
        <AppText style={{ color: muted, fontSize: 17 }}>{props.value}</AppText>
      )}
      <SymbolView name="chevron.right" size={14} tintColor={muted} type="monochrome" />
    </Pressable>
  );
}

function ConnectorSetup(props: {
  readonly connector: BotConnector;
  readonly botName: string;
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly onConnectGmail: () => void;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const surface = connectorSurface(props.connector);
  const actions = connectorActionsFor(props.connector);
  const title = props.connector.connected
    ? gt`${{ name: props.connector.name }} for ${{ bot: props.botName }}`
    : gt`Connect ${{ name: props.connector.name }} for ${{ bot: props.botName }}`;
  return (
    <View style={{ gap: 8, paddingHorizontal: 16, paddingTop: 8 }}>
      <AppText
        accessibilityRole="header"
        style={{ color: foreground, fontSize: 28, fontWeight: "700" }}
      >
        {title}
      </AppText>
      <AppText style={{ color: muted, fontSize: 15 }}>
        {gt`Uses your ${{ name: props.connector.name }} connection`}
      </AppText>
      {props.connector.account ? (
        <AppText style={{ color: foreground, fontSize: 17 }}>{props.connector.account}</AppText>
      ) : null}
      {(props.connector.scopes ?? []).map((scope) => (
        <AppText key={scope} style={{ color: muted, fontSize: 15 }}>
          {scope}
        </AppText>
      ))}
      {actions.length === 0 ? (
        <AppText style={{ color: muted, fontSize: 15 }}>
          {gt`No tools are listed for this connector.`}
        </AppText>
      ) : (
        actions.map((action) => (
          <View key={action.id}>
            <AppText style={{ color: foreground, fontSize: 17 }}>{action.title}</AppText>
            <AppText style={{ color: muted, fontSize: 13 }}>{action.id}</AppText>
            {action.approval ? (
              <AppText style={{ color: muted, fontSize: 13 }}>{gt`Asks you first`}</AppText>
            ) : null}
          </View>
        ))
      )}
      {surface === "gmail" && !props.connector.connected ? (
        <Pressable
          accessibilityLabel={gt`Connect Gmail`}
          accessibilityRole="button"
          accessibilityState={{ disabled: props.disabled }}
          disabled={props.disabled}
          onPress={props.onConnectGmail}
          style={{
            alignItems: "center",
            backgroundColor: foreground,
            borderRadius: 12,
            justifyContent: "center",
            marginTop: 12,
            minHeight: 48,
          }}
        >
          <AppText
            style={{ color: themeVariables["--color-screen"], fontSize: 17, fontWeight: "600" }}
          >
            {gt`Connect Gmail`}
          </AppText>
        </Pressable>
      ) : null}
      {surface === "credential" || surface === "discovered" ? (
        <AppText style={{ color: muted, fontSize: 15 }}>
          {gt`Finish setup on the computer. This phone does not take the credential.`}
        </AppText>
      ) : null}
      {surface === "gmail" && props.connector.connected ? (
        <AppText style={{ color: muted, fontSize: 15 }}>
          {gt`Gmail is managed on the computer.`}
        </AppText>
      ) : null}
    </View>
  );
}
