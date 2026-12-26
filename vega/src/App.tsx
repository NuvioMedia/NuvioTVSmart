import { NuvioEngine } from "nuvio-engine-vega";
import { resolveAspectScale, handleCompanionRequest, setNativeBridge } from "../companion/bundle";
import { cancelPluginFetch, pluginFetch } from "./pluginFetch";
import { handleTorrentRequest, isTorrentRequest } from "./torrentEngine";
import { lastSession, note } from "./testBox";
import { NativePlayer, type Scaling } from "./nativePlayer";
import { missingHevcDecoder } from "./videoCapabilities";
import React from "react";
import {
  findNodeHandle,
  useWindowDimensions,
  AppState,
  BackHandler,
  Keyboard,
  Modal,
  Text,
  TextInput,
  View
} from "react-native";
import { KeplerVideoSurfaceView } from "@amazon-devices/react-native-w3cmedia";
import { useTVEventHandler } from "@amazon-devices/react-native-kepler";
import { WebView } from "@amazon-devices/webview";

const source = { uri: "file:///pkg/assets/index.html" };
setNativeBridge((operation: string, data: string) => NuvioEngine.local(operation, data));

export function App() {
  const handleRef = React.useRef<string | null>(null);
  const surface = React.useRef<KeplerVideoSurfaceView>(null);
  const web = React.useRef<any>(null);
  const [video, setVideo] = React.useState<any>(null);
  const [surfaceKey, setSurfaceKey] = React.useState(0);
  const [scaling, setScaling] = React.useState<Scaling>("ORIGINAL");
  const [ratio, setRatio] = React.useState(0);
  const { width, height } = useWindowDimensions();
  const { scaleX, scaleY } = resolveAspectScale(scaling, width / height, ratio);
  const [player] = React.useState(
    () =>
      new NativePlayer(
        (session, message: any) => {
          if (message.state?.width && message.state?.height)
            setRatio(message.state.width / message.state.height);
          web.current?.injectJavaScript(
            `__NUVIO_VEGA_PLAYER__(${session},${JSON.stringify(message)});true;`
          );
        },
        (next) => {
          setVideo(next);
          setSurfaceKey((key) => key + 1);
        },
        setScaling,
        (zoom) => {
          if (handleRef.current === null) return undefined;
          try {
            const tag = findNodeHandle(surface.current);
            return !!tag && NuvioEngine.videoViewport(tag, zoom);
          } catch {
            return false;
          }
        }
      )
  );
  const [field, setField] = React.useState<any>(null);
  const sendText = (text: string, submitted: boolean) =>
    web.current?.injectJavaScript(
      `__NUVIO_VEGA_TEXT__(${JSON.stringify(text)},${submitted});true;`
    );
  const [failed, setFailed] = React.useState(false);
  // The page asks media servers for the formats this device can decode.
  const [capabilities] = React.useState(
    () => `window.__NUVIO_VEGA_HEVC__ = ${!missingHevcDecoder()};true;`
  );
  useTVEventHandler(({ eventType, eventKeyAction }: any) => {
    if (field) return;
    web.current?.injectJavaScript(
      `globalThis.__NUVIO_VEGA_KEY__?.(${JSON.stringify(eventType)},${eventKeyAction === 1});true;`
    );
  });
  React.useEffect(() => {
    // Back closes the keyboard without blurring the field.
    const subscription = Keyboard.addListener("keyboardDidHide", () => setField(null));
    return () => subscription.remove();
  }, []);
  React.useEffect(() => {
    const subscription = AppState.addEventListener("change", (status) => {
      note(status.toUpperCase());
      if (status === "background") player.suspend();
      if (status === "active") player.resume();
    });
    return () => subscription.remove();
  }, [player]);

  // Test build: frame rate of the interface, and the end of a session that did not close by itself.
  const [report, setReport] = React.useState(lastSession);
  React.useEffect(() => {
    const hide = setTimeout(() => setReport(""), 60000);
    const timer = setInterval(() => {
      web.current?.injectJavaScript(`(() => {
        const w = window;
        if (!w.__vegaTest) {
          w.__vegaTest = { frames: 0, late: 0, last: 0 };
          const step = (now) => {
            const s = w.__vegaTest;
            if (s.last && now - s.last > 50) s.late += 1;
            s.last = now;
            s.frames += 1;
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        }
        const s = w.__vegaTest;
        w.ReactNativeWebView.postMessage(JSON.stringify({
          type: "vega-test",
          text: "frames=" + s.frames + " late=" + s.late +
            " light=" + document.body.classList.contains("performance-constrained") +
            " ram=" + navigator.deviceMemory
        }));
        s.frames = 0;
        s.late = 0;
      })();true;`);
    }, 5000);
    return () => {
      clearTimeout(hide);
      clearInterval(timer);
    };
  }, []);

  function onMessage(data: string) {
    let message: any;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message?.type === "vega-test") return note("ui", message.text);
    if (message?.type === "player") return player.handle(message);
    if (message?.type === "keyboard") return setField(message);
    if (message?.type === "exit") {
      note("BACKGROUND");
      return BackHandler.exitApp();
    }
    if (typeof message?.id !== "string") return;
    if (message.type === "companion") {
      const answer = isTorrentRequest(message.method)
        ? handleTorrentRequest(message.method, message.parameters)
        : handleCompanionRequest(message.method, message.parameters, player.session?.headers);
      void answer.then((payload: object) =>
        web.current?.injectJavaScript(
          `__NUVIO_VEGA_COMPANION_REPLY__(${JSON.stringify(message.id)},${JSON.stringify(payload)});true;`
        )
      );
    }
    if (message.type === "plugin-cancel") cancelPluginFetch(message.id);
    if (message.type === "plugin-fetch") {
      pluginFetch(message.id, message.payload, (result) =>
        web.current?.injectJavaScript(
          `__NUVIO_VEGA_PLUGIN_REPLY__(${JSON.stringify(message.id)},${JSON.stringify(result)});true;`
        )
      );
    }
  }

  return (
    <View style={{ flex: 1 }}>
      {video && (
        <KeplerVideoSurfaceView
          // Each player needs a surface of its own, even when it replaces another at once.
          key={surfaceKey}
          ref={surface}
          style={{ zIndex: 0, width, height }}
          scalingmode={scaling === "STRETCH" ? "strech" : scaleX > 1 || scaleY > 1 ? "fill" : "fit"}
          onSurfaceViewCreated={(handle) => {
            handleRef.current = handle;
            video.setSurfaceHandle(handle);
            player.surfaceReady(video);
          }}
          onSurfaceViewDestroyed={(handle) => {
            if (handleRef.current === handle) handleRef.current = null;
            video.clearSurfaceHandle(handle);
          }}
        />
      )}
      {field && (
        <TextInput
          autoFocus
          hasTVPreferredFocus
          defaultValue={field.value}
          secureTextEntry={field.secure}
          keyboardType={field.numeric ? "numeric" : "default"}
          onChangeText={(text) => sendText(text, false)}
          onSubmitEditing={({ nativeEvent }) => {
            setField(null);
            sendText(nativeEvent.text, true);
          }}
          onBlur={() => setField(null)}
          style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
        />
      )}
      {/* The video surface covers everything in its own window, so the page needs another one.
          Holding the system splash would bring the window below back to the front. */}
      <Modal visible transparent>
        {failed ? (
          <Text style={{ color: "white" }}>Nuvio could not load.</Text>
        ) : (
          <WebView
            ref={web}
            style={{ flex: 1, backgroundColor: "transparent" }}
            allowSystemKeyEvents
            onShouldStartLoadWithRequest={(request) => request.url === source.uri}
            onMessage={({ nativeEvent }) => onMessage(nativeEvent.data)}
            allowsDefaultMediaControl
            domStorageEnabled
            hasTVPreferredFocus
            javaScriptEnabled
            injectedJavaScriptBeforeContentLoaded={capabilities}
            mediaPlaybackRequiresUserAction={false}
            source={source}
            onError={({ nativeEvent }) => {
              if (nativeEvent.url === source.uri) {
                setFailed(true);
              }
            }}
          />
        )}
        {!!report && (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              padding: 20,
              backgroundColor: "#000"
            }}
          >
            <Text style={{ color: "#ffd400", fontSize: 18, marginBottom: 12 }}>
              The app closed by itself. Take a photo of this screen (it disappears after 60 seconds).
            </Text>
            <Text style={{ color: "white", fontSize: 12, lineHeight: 14, fontFamily: "monospace" }}>
              {report.split("\n").reverse().slice(0, 32).join("\n")}
            </Text>
          </View>
        )}
      </Modal>
    </View>
  );
}
