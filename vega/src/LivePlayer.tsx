import React from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Modal,
  Pressable,
  Text,
  View
} from "react-native";
import { KeplerVideoView, VideoPlayer } from "@amazon-devices/react-native-w3cmedia";

export type LiveRequest = { url: string; error: string; back: string };
let shaka: any;
function getShaka() {
  if (!shaka) {
    // Install Amazon's W3C bindings before evaluating the Shaka bundle.
    const bindings = [
      require("../vendor/shaka-4.16.13-r1.2/polyfills/DocumentPolyfill"),
      require("../vendor/shaka-4.16.13-r1.2/polyfills/ElementPolyfill"),
      require("../vendor/shaka-4.16.13-r1.2/polyfills/TextDecoderPolyfill"),
      require("../vendor/shaka-4.16.13-r1.2/polyfills/W3CMediaPolyfill"),
      require("../vendor/shaka-4.16.13-r1.2/polyfills/MiscPolyfill")
    ];
    for (const binding of bindings) binding.default.install();
    const api = require("../vendor/shaka-4.16.13-r1.2/shaka-player.compiled");
    api.polyfill.installAll();
    api.net.NetworkingEngine.registerScheme(
      "https",
      api.net.HttpFetchPlugin.parse,
      api.net.NetworkingEngine.PluginPriority.APPLICATION,
      true
    );
    shaka = api;
  }
  return shaka;
}

// Vega shares one hardware decoder across playback sessions.
let released = Promise.resolve();
export function LivePlayer({ request, close }: { request: LiveRequest; close: () => void }) {
  const [video, setVideo] = React.useState<VideoPlayer | null>(null);
  const [state, setState] = React.useState<"loading" | "playing" | "error">("loading");
  // WebView keeps its own Back listener for the whole session; the latest one wins.
  React.useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => subscription.remove();
  }, [close]);
  React.useEffect(() => {
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "background") close();
    });
    return () => subscription.remove();
  }, [close]);

  React.useEffect(() => {
    if (state === "error") return;
    let cancelled = false;
    let media: VideoPlayer | undefined;
    let player: any;
    const fail = () => {
      if (!cancelled) setState("error");
    };
    const timer = setTimeout(fail, 30000);
    const playing = () => {
      clearTimeout(timer);
      if (!cancelled) setState("playing");
    };
    const initialize = released.then(async () => {
      if (cancelled) return;
      media = new VideoPlayer();
      (globalThis as any).gmedia = media;
      await media.initialize();
      if (cancelled) return;
      media.addEventListener("playing", playing);
      media.addEventListener("error", fail);
      media.addEventListener("ended", close);
      setVideo(media);
      const api = getShaka();
      player = new api.Player();
      player.addEventListener("error", (event: any) => {
        if (event.detail.severity === api.util.Error.Severity.CRITICAL) fail();
      });
    });
    initialize
      .then(async () => {
        if (cancelled || !media) return;
        await player.attach(media);
        if (cancelled) return;
        await player.load(request.url, null, "application/x-mpegurl");
        if (!cancelled) await media.play();
      })
      .catch(fail);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      released = initialize
        .catch(() => {})
        .then(async () => {
          if (!media) return;
          media.removeEventListener("playing", playing);
          media.removeEventListener("error", fail);
          media.removeEventListener("ended", close);
          try {
            await player?.destroy();
          } finally {
            delete (globalThis as any).gmedia;
            await media.deinitialize();
          }
        })
        .catch(() => {
          console.warn("Vega media release failed");
        });
    };
  }, [request, close, state === "error"]);
  return (
    <Modal visible onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: "black" }}>
        {state === "error" ? (
          <Pressable
            hasTVPreferredFocus
            onPress={close}
            style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ color: "white", fontSize: 32 }}>{request.error}</Text>
            <Text style={{ color: "white", fontSize: 24, marginTop: 24 }}>{request.back}</Text>
          </Pressable>
        ) : (
          video && (
            <KeplerVideoView
              style={{ flex: 1 }}
              videoPlayer={video}
              showControls
              showCaptions
              scalingmode="fit"
            />
          )
        )}
        {state === "loading" && (
          <ActivityIndicator
            size="large"
            style={{ position: "absolute", top: "50%", left: "50%" }}
          />
        )}
      </View>
    </Modal>
  );
}
