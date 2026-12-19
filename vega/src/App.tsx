import { handleCompanionRequest } from "../companion/bundle";
import { cancelPluginFetch, pluginFetch } from "./pluginFetch";
import { NativePlayer, type Scaling } from "./nativePlayer";
import React from "react";
import { AppState, Modal, Text, View } from "react-native";
import { KeplerVideoSurfaceView } from "@amazon-devices/react-native-w3cmedia";
import { useTVEventHandler } from "@amazon-devices/react-native-kepler";
import { WebView } from "@amazon-devices/webview";

const source = { uri: "file:///pkg/assets/index.html" };

export function App() {
  const web = React.useRef<any>(null);
  const [video, setVideo] = React.useState<any>(null);
  const [scaling, setScaling] = React.useState<Scaling>("fit");
  const [player] = React.useState(
    () =>
      new NativePlayer(
        (session, message) =>
          web.current?.injectJavaScript(
            `__NUVIO_VEGA_PLAYER__(${session},${JSON.stringify(message)});true;`
          ),
        setVideo,
        setScaling
      )
  );
  const [failed, setFailed] = React.useState(false);
  useTVEventHandler(({ eventType, eventKeyAction }: any) => {
    web.current?.injectJavaScript(
      `globalThis.__NUVIO_VEGA_KEY__?.(${JSON.stringify(eventType)},${eventKeyAction === 1});true;`
    );
  });
  React.useEffect(() => {
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "background") player.session?.pause();
    });
    return () => subscription.remove();
  }, [player]);

  function onMessage(data: string) {
    let message: any;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message?.type === "player") return player.handle(message);
    if (typeof message?.id !== "string") return;
    if (message.type === "companion") {
      void handleCompanionRequest(message.method, message.parameters, player.session?.headers).then(
        (payload: object) =>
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
          style={{ zIndex: 0 }}
          scalingmode={scaling}
          onSurfaceViewCreated={(handle) => video.setSurfaceHandle(handle)}
          onSurfaceViewDestroyed={(handle) => video.clearSurfaceHandle(handle)}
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
            mediaPlaybackRequiresUserAction={false}
            source={source}
            onError={({ nativeEvent }) => {
              if (nativeEvent.url === source.uri) {
                setFailed(true);
              }
            }}
          />
        )}
      </Modal>
    </View>
  );
}
