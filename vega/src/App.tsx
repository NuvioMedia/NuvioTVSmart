import React from "react";
import { Text, View } from "react-native";
import { WebView } from "@amazon-devices/webview";
import {
  useHideSplashScreenCallback,
  usePreventHideSplashScreen
} from "@amazon-devices/react-native-kepler";

const source = { uri: "file:///pkg/assets/index.html" };

export function App() {
  usePreventHideSplashScreen();
  const hideSplash = useHideSplashScreenCallback();
  const [failed, setFailed] = React.useState(false);
  return (
    <View style={{ flex: 1, backgroundColor: "black" }}>
      {failed ? (
        <Text style={{ color: "white" }}>Nuvio could not load.</Text>
      ) : (
        <WebView
          style={{ flex: 1, backgroundColor: "black" }}
          allowSystemKeyEvents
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
    </View>
  );
}
