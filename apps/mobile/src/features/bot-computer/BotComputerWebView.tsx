import { Button } from "../../components/ui/Button";
import {
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { msg, useGT } from "gt-react-native";
import { View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { m } from "../../i18n/messages";

export interface BotComputerStreamRef {
  paste: (text: string) => void;
}

const COMPUTER_BACKGROUND = "#141414";

function pasteScript(text: string) {
  const payload = JSON.stringify(text);
  // oxlint-disable-next-line t3code/no-untranslated-copy -- JavaScript typed into the viewer page, not UI copy
  return `(() => {
    const text = ${payload};
    const target = document.activeElement;
    if (target && typeof target.value === "string" && typeof target.setRangeText === "function") {
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? start;
      target.setRangeText(text, start, end, "end");
      target.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    document.execCommand("insertText", false, text);
  })(); true;`;
}

/**
 * The bot computer, in a ticketed WebView. The page is the server's viewer mount
 * (`url#hash`); this view only starts it, stops it, and types while the person has control.
 */
export function BotComputerWebView({
  ref,
  ...props
}: {
  readonly ref?: Ref<BotComputerStreamRef>;
  readonly uri: string;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly shareCookies: boolean;
  readonly socketShim: string | null;
  readonly onUnauthorized: () => void;
  readonly onRetry: () => void;
}) {
  const webView = useRef<WebView<object>>(null);
  const gt = useGT();
  const active = useRef(false);
  const failed = useRef(false);
  const bootstrapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<"connecting" | "streaming" | "error">("connecting");
  const [error, setError] = useState<string | null>(null);
  const clearBootstrapTimer = () => {
    if (bootstrapTimer.current === null) return;
    clearTimeout(bootstrapTimer.current);
    bootstrapTimer.current = null;
  };
  const fail = (message: string) => {
    if (!active.current || failed.current) return;
    failed.current = true;
    clearBootstrapTimer();
    webView.current?.stopLoading();
    setError(message);
    setStatus("error");
  };
  const bootstrapTimedOut = useEffectEvent(() =>
    fail(m(msg("The computer viewer could not start. Reconnect to try again."))),
  );
  // The stream lives exactly as long as this view.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the bootstrap timeout and stops the computer WebView when this view unmounts
  useLayoutEffect(() => {
    active.current = true;
    const view = webView.current;
    bootstrapTimer.current = setTimeout(bootstrapTimedOut, 15_000);
    return () => {
      if (bootstrapTimer.current !== null) clearTimeout(bootstrapTimer.current);
      bootstrapTimer.current = null;
      active.current = false;
      view?.stopLoading();
    };
  }, []);
  useImperativeHandle(ref, () => ({
    paste: (text) => {
      if (text.length === 0) return;
      webView.current?.injectJavaScript(pasteScript(text));
    },
  }));
  const origin = (() => {
    try {
      return new URL(props.uri).origin;
    } catch {
      return null;
    }
  })();
  return (
    <View className="flex-1" style={{ backgroundColor: COMPUTER_BACKGROUND }}>
      <WebView<object>
        ref={webView}
        source={{ uri: props.uri, headers: props.headers }}
        originWhitelist={["*"]}
        sharedCookiesEnabled={props.shareCookies}
        injectedJavaScriptBeforeContentLoaded={props.socketShim ?? undefined}
        scrollEnabled={false}
        bounces={false}
        mixedContentMode="always"
        allowUniversalAccessFromFileURLs
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        contentInsetAdjustmentBehavior="never"
        setSupportMultipleWindows={false}
        style={{ flex: 1, backgroundColor: COMPUTER_BACKGROUND }}
        onLoadEnd={() => {
          if (!active.current || failed.current) return;
          clearBootstrapTimer();
          setStatus("streaming");
        }}
        onError={() => fail(m(msg("The computer viewer could not load. Reconnect to try again.")))}
        onHttpError={(event) => {
          const statusCode = event.nativeEvent.statusCode;
          if (statusCode === 401 || statusCode === 403) {
            props.onUnauthorized();
            return;
          }
          fail(m(msg("The computer viewer could not load. Reconnect to try again.")));
        }}
        onContentProcessDidTerminate={() =>
          fail(m(msg("The computer viewer stopped. Reconnect to try again.")))
        }
        onRenderProcessGone={() =>
          fail(m(msg("The computer viewer stopped. Reconnect to try again.")))
        }
        onShouldStartLoadWithRequest={(request) => {
          if (request.url === "about:blank") return true;
          try {
            return origin !== null && new URL(request.url).origin === origin;
          } catch {
            return false;
          }
        }}
      />
      {status !== "streaming" ? (
        <View
          className="absolute inset-0 items-center justify-center gap-4 px-6"
          style={{ backgroundColor: COMPUTER_BACKGROUND }}
        >
          {status === "connecting" ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
          <AppText
            accessibilityLiveRegion="polite"
            className="text-center"
            style={{ color: "#E4E4E7" }}
          >
            {status === "error" ? error : gt`Starting desktop`}
          </AppText>
          {status === "error" ? (
            <View className="items-center">
              <Button label={gt`Reconnect`} tone="secondary" onPress={props.onRetry} />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
