let shaka: any;

// Loaded on the first adaptive stream. Amazon's W3C bindings must be installed
// before the Shaka bundle is evaluated.
export function getShaka() {
  if (!shaka) {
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
    const { HttpFetchPlugin, NetworkingEngine } = api.net;
    for (const scheme of ["http", "https"]) {
      NetworkingEngine.registerScheme(
        scheme,
        HttpFetchPlugin.parse,
        NetworkingEngine.PluginPriority.APPLICATION,
        true
      );
    }
    shaka = api;
  }
  return shaka;
}
