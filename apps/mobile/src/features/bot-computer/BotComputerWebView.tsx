import { msg, useGT } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { m } from "../../i18n/messages";
import { inlineBotComputerViewer, listBotComputerViewerAssets } from "./viewerRequest";

class ViewerAssetError extends Error {
  constructor(readonly status: number) {
    super("viewer asset");
  }
}

async function readViewerAsset(url: string, headers: Readonly<Record<string, string>> | undefined) {
  const response = await fetch(url, {
    headers: headers === undefined ? undefined : { ...headers },
    credentials: "omit",
  });
  if (!response.ok) throw new ViewerAssetError(response.status);
  return response.text();
}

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

/** Ticketed computer WebView. The document cookie authorizes assets and sockets. */
export function BotComputerWebView({
  ref,
  ...props
}: {
  readonly ref?: Ref<BotComputerStreamRef>;
  readonly uri: string;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly shareCookies: boolean;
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
  const [documentHtml, setDocumentHtml] = useState<string | null>(null);
  const authorization = props.headers?.Authorization ?? "";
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
  const assetsFailed = useEffectEvent((statusCode: number | null) => {
    if (statusCode === 401 || statusCode === 403) {
      props.onUnauthorized();
      return;
    }
    fail(m(msg("The computer viewer could not load. Reconnect to try again.")));
  });
  // Script tags in the WebView cannot send the document's Authorization header, so the
  // phone stays on a black page. Fetch the viewer with that header and inline it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads viewer.js with the credential a WebView script tag cannot send
  useEffect(() => {
    let cancelled = false;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Authorization and the viewer URL are the refetch signal. The header object is a new literal every render.
    const headers = props.headers;
    const documentUrl = props.uri;
    void (async () => {
      try {
        const html = await readViewerAsset(documentUrl, headers);
        const listed = listBotComputerViewerAssets(html, documentUrl);
        const assets = new Map<string, string>();
        await Promise.all(
          listed.map(async (asset) => {
            assets.set(asset.url, await readViewerAsset(asset.url, headers));
          }),
        );
        if (cancelled) return;
        setDocumentHtml(inlineBotComputerViewer({ html, documentUrl, assets }));
      } catch (cause) {
        if (cancelled) return;
        assetsFailed(cause instanceof ViewerAssetError ? cause.status : null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authorization, props.uri]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps asset-load failures reportable until this view unmounts
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the bootstrap timeout and stops the computer WebView when this view unmounts
  useLayoutEffect(() => {
    const view = webView.current;
    bootstrapTimer.current = setTimeout(bootstrapTimedOut, 20_000);
    return () => {
      if (bootstrapTimer.current !== null) clearTimeout(bootstrapTimer.current);
      bootstrapTimer.current = null;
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
  // Show the ticketed URL immediately. When the inlined document arrives, swap to it so a
  // phone that cannot attach Authorization to viewer.js does not stay on a black page.
  const source =
    documentHtml === null
      ? props.headers === undefined
        ? { uri: props.uri }
        : { uri: props.uri, headers: props.headers }
      : { html: documentHtml, baseUrl: props.uri };
  return (
    <View className="flex-1" style={{ backgroundColor: COMPUTER_BACKGROUND }}>
      <WebView<object>
        key={documentHtml === null ? "uri" : "inline"}
        ref={webView}
        source={source}
        originWhitelist={["*"]}
        sharedCookiesEnabled={props.shareCookies}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        mixedContentMode="always"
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
