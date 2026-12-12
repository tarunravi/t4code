import { createComputerViewer, createCuaEnvironmentAtoms } from "@t3tools/client-runtime/state/cua";
import type { ScopedThreadRef, TemporaryComputerState } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import { connectionAtomRuntime } from "../../connection/runtime";
import { uuidv4 } from "../../lib/uuid";
import { useAtomCommand } from "../../state/use-atom-command";

const returnKey = "Return";
const computer = createCuaEnvironmentAtoms(connectionAtomRuntime).computer;
function controller() {
  const key = "t3.temporary-controller";
  const existing = SecureStore.getItem(key);
  if (existing) return existing;
  const id = uuidv4();
  SecureStore.setItem(key, id);
  return id;
}

export function TemporaryComputer({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<TemporaryComputerState | null>(null);
  const [text, setText] = useState("");
  const [width, setWidth] = useState(0);
  const send = useAtomCommand(computer, { reportFailure: false });
  const [viewer] = useState(() => createComputerViewer(threadRef, controller, send, setState));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Capture frames only while this viewer is open.
  useEffect(() => (open ? viewer.watch() : undefined), [open, viewer]);
  const { act } = viewer;
  const frame = state?.frame;
  const mine = state?.control === "mine";
  return (
    <>
      <Button
        title={mine ? gt`Temporary computer · You have control` : gt`Temporary computer`}
        onPress={() => setOpen(true)}
      />
      <Modal
        visible={open}
        onRequestClose={() => setOpen(false)}
        presentationStyle="pageSheet"
        animationType="slide"
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: "white" }}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 16, gap: 12 }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <Text style={{ fontSize: 18, fontWeight: "600" }}>{gt`Temporary computer`}</Text>
              <Button title={gt`Close`} onPress={() => setOpen(false)} />
            </View>
            {state === null ? (
              <Button title={gt`Reconnect`} onPress={() => void act("status")} />
            ) : (
              <>
                {state.error ? <Text accessibilityRole="alert">{state.error}</Text> : null}
                {state.power === "off" || state.power === "requested" ? (
                  <>
                    <Text>
                      {state.power === "requested"
                        ? gt`The agent requested a temporary computer.`
                        : null}{" "}
                      {gt`Allow this thread to use an offline Linux desktop on this environment? Files stay in the guest. Its disk is deleted after 24 hours stopped.`}
                    </Text>
                    <Button title={gt`Allow for this thread`} onPress={() => void act("approve")} />
                    <Button
                      title={gt`Deny`}
                      onPress={() => {
                        void act("deny");
                        setOpen(false);
                      }}
                    />
                  </>
                ) : (
                  <>
                    <Text>
                      {state.control === "other"
                        ? gt`Another client has control`
                        : state.power === "stopped"
                          ? gt`Stopped · disk retained`
                          : state.power === "ready"
                            ? gt`Approved · starts on first use`
                            : state.power === "deleting"
                              ? gt`Deletion pending`
                              : state.power === "unknown"
                                ? gt`Power unknown`
                                : mine
                                  ? gt`You have control · agent paused`
                                  : gt`Running · agent has control`}
                    </Text>
                    {frame ? (
                      <Pressable
                        disabled={!mine}
                        accessibilityLabel={gt`Live Linux desktop`}
                        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
                        onPress={(e) => {
                          if (width > 0)
                            void act("input", {
                              action: "click",
                              x: Math.floor((e.nativeEvent.locationX * frame.width) / width),
                              y: Math.floor((e.nativeEvent.locationY * frame.width) / width),
                            });
                        }}
                      >
                        <Image
                          style={{ width: "100%", aspectRatio: frame.width / frame.height }}
                          source={{ uri: `data:image/png;base64,${frame.dataBase64}` }}
                        />
                      </Pressable>
                    ) : null}
                    {mine ? (
                      <>
                        <TextInput
                          style={{ borderWidth: 1, borderRadius: 8, padding: 12 }}
                          placeholder={gt`Type on desktop`}
                          autoCapitalize="none"
                          autoCorrect={false}
                          maxLength={1024}
                          value={text}
                          onChangeText={setText}
                        />
                        <View style={{ flexDirection: "row", justifyContent: "space-around" }}>
                          <Button
                            title={gt`Type`}
                            disabled={!text}
                            onPress={() => {
                              void act("input", { action: "type", text });
                              setText("");
                            }}
                          />
                          <Button
                            title={gt`Enter`}
                            onPress={() => void act("input", { action: "key", text: returnKey })}
                          />
                        </View>
                      </>
                    ) : null}
                    {state.control !== "other" ? (
                      <>
                        {state.power !== "deleting" ? (
                          <Button
                            title={mine ? gt`Hand back to agent` : gt`Take control`}
                            onPress={() => void act(mine ? "release" : "take")}
                          />
                        ) : null}
                        {!mine && state.power === "running" ? (
                          <Button title={gt`Stop`} onPress={() => void act("stop")} />
                        ) : null}
                        <Button
                          color="#b42318"
                          title={gt`Delete`}
                          onPress={() =>
                            Alert.alert(
                              gt`Delete this temporary computer and all its files?`,
                              undefined,
                              [
                                { text: gt`Cancel`, style: "cancel" },
                                {
                                  text: gt`Delete`,
                                  style: "destructive",
                                  onPress: () => void act("delete"),
                                },
                              ],
                            )
                          }
                        />
                      </>
                    ) : null}
                  </>
                )}
              </>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
