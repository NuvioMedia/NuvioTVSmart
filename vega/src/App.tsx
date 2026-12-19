import { LivePlayer, type LiveRequest } from "./LivePlayer";
import { cancelPluginFetch, pluginFetch } from "./pluginFetch";
import React from "react";
import { Text, View } from "react-native";
import { WebView } from "@amazon-devices/webview";
import {
  useHideSplashScreenCallback,
  usePreventHideSplashScreen
} from "@amazon-devices/react-native-kepler";

const source = { uri: "file:///pkg/assets/index.html" };

export function App() {
  const [live, setLive] = React.useState<LiveRequest | null>(null);
  const web = React.useRef<any>(null);
  const close = React.useCallback(() => setLive(null), []);
  usePreventHideSplashScreen();
  const hideSplash = useHideSplashScreenCallback();
  const [failed, setFailed] = React.useState(false);
  return (
    <View style={{ flex: 1, backgroundColor: "black" }}>
      {failed ? (
        <Text style={{ color: "white" }}>Nuvio could not load.</Text>
      ) : (
        <WebView
          ref={web}
          style={{ flex: 1, backgroundColor: "black" }}
          allowSystemKeyEvents
          onShouldStartLoadWithRequest={(request) => request.url === source.uri}
          onMessage={({ nativeEvent }) => {
            try {
              const message = JSON.parse(nativeEvent.data);
              if (typeof message?.id === "string" && message.type === "plugin-cancel")
                return cancelPluginFetch(message.id);
              if (typeof message?.id === "string" && message.type === "plugin-fetch")
                return pluginFetch(message.id, message.payload, (result) =>
                  web.current?.injectJavaScript(
                    `__NUVIO_VEGA_PLUGIN_REPLY__(${JSON.stringify(message.id)},${JSON.stringify(result)});true;`
                  )
                );
              if (live || nativeEvent.data.length > 16384) return;
              if (
                message?.type === "live-hls" &&
                typeof message.url === "string" &&
                /^https:\/\//i.test(message.url) &&
                typeof message.error === "string" &&
                typeof message.back === "string"
              )
                setLive(message);
            } catch {
              return;
            }
          }}
          allowsDefaultMediaControl
          domStorageEnabled
          hasTVPreferredFocus
          javaScriptEnabled
          mediaPlaybackRequiresUserAction={false}
          source={source}
          onLoad={() => hideSplash()}
          onError={({ nativeEvent }) => {
            if (nativeEvent.url === source.uri) {
              setFailed(true);
              hideSplash();
            }
          }}
        />
      )}
      {live && <LivePlayer request={live} close={close} />}
    </View>
  );
}
