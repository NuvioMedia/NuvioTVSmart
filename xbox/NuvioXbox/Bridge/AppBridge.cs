// Adapted from https://github.com/sharktie/nuvio-uwp-vlc (Nuvio/Bridge/AppBridge.cs, GPL-3.0)
// for NuvioTVSmart Xbox Series X|S port.
using System;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using NuvioXbox.Diagnostics;
using Windows.ApplicationModel;
using Windows.Data.Json;
using Windows.Storage.Streams;
using Windows.System;
using Windows.System.Profile;
using Windows.Web.Http;
using Windows.Web.Http.Filters;

namespace NuvioXbox.Bridge
{
    internal sealed class TextEntryRequest
    {
        public TextEntryRequest(string label, string kind, string value)
        {
            Label = label;
            Kind = kind;
            Value = value;
        }

        public string Label { get; }
        public string Kind { get; }
        public string Value { get; }
    }

    internal sealed class TextEntryResult
    {
        public TextEntryResult(string text, bool submitted)
        {
            Text = text;
            Submitted = submitted;
        }

        public string Text { get; }
        public bool Submitted { get; }
    }

    internal interface IAppHost
    {
        Task<TextEntryResult> RequestTextAsync(TextEntryRequest request);
        void SetPointerMode(bool enabled);
    }

    /// <summary>
    /// JSON message bridge between the packaged NuvioTVSmart web app and the UWP host.
    /// </summary>
    internal sealed class AppBridge : IDisposable
    {
        private const int MaxFetchBytes = 32 * 1024 * 1024;
        private static readonly bool IsXbox = AnalyticsInfo.VersionInfo.DeviceFamily == "Windows.Xbox";
        private static readonly HttpClient FetchClient = CreateFetchClient();

        private readonly CoreWebView2 _webView;
        private readonly IAppHost _host;
        private readonly Uri _trustedOrigin;

        public Action<string, JsonObject> PlayerMessageHandler { get; set; }
        public Func<string> VlcVersionProvider { get; set; }

        public AppBridge(CoreWebView2 webView, IAppHost host, Uri trustedOrigin)
        {
            _webView = webView;
            _host = host;
            _trustedOrigin = trustedOrigin;
            _webView.WebMessageReceived += OnWebMessageReceived;
        }

        public void Dispose()
        {
            _webView.WebMessageReceived -= OnWebMessageReceived;
        }

        public void SendInput(string action, bool repeat)
        {
            var payload = new JsonObject();
            payload.SetNamedValue("action", JsonValue.CreateStringValue(action));
            payload.SetNamedValue("repeat", JsonValue.CreateBooleanValue(repeat));
            Send("input", payload);
        }

        public void SendVisibility(bool visible)
        {
            var payload = new JsonObject();
            payload.SetNamedValue("visible", JsonValue.CreateBooleanValue(visible));
            Send("app.visibility", payload);
        }

        public void SendEvent(string type, JsonObject payload)
        {
            Send(type, payload);
        }

        private void OnWebMessageReceived(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!IsTrustedSource(e.Source))
            {
                return;
            }
            try
            {
                JsonObject message;
                if (!JsonObject.TryParse(e.WebMessageAsJson, out message))
                {
                    return;
                }
                var type = GetString(message, "type");
                if (type == null)
                {
                    return;
                }
                if (type.StartsWith("player.", StringComparison.Ordinal))
                {
                    PlayerMessageHandler?.Invoke(type, message);
                }
                else
                {
                    HandleApp(type, message);
                }
            }
            catch (Exception ex)
            {
                Log.Error("Bridge message failed", ex);
            }
        }

        private void HandleApp(string type, JsonObject message)
        {
            switch (type)
            {
                case "app.hello":
                    Log.Write("Web app connected");
                    SendHello();
                    break;
                case "app.log":
                    Log.Write("page: " + GetString(message, "message"));
                    break;
                case "app.textInput":
                    RequestText(message);
                    break;
                case "app.openExternal":
                    OpenExternal(GetString(message, "url"));
                    break;
                case "app.pointer":
                    _host.SetPointerMode(GetBool(message, "enabled", false));
                    break;
                case "app.exit":
                    Windows.UI.Xaml.Application.Current.Exit();
                    break;
                case "net.fetch":
                    Fetch(message);
                    break;
                case "app.getLog":
                    var log = new JsonObject();
                    log.SetNamedValue("current", JsonValue.CreateStringValue(Log.ReadRecent(false, 200000)));
                    log.SetNamedValue("previous", JsonValue.CreateStringValue(Log.ReadRecent(true, 100000)));
                    Respond(GetString(message, "requestId"), log, null);
                    break;
            }
        }

        private void SendHello()
        {
            var version = Package.Current.Id.Version;
            var vlcVersion = VlcVersionProvider?.Invoke();
            var payload = new JsonObject();
            payload.SetNamedValue("platform", JsonValue.CreateStringValue(IsXbox ? "xbox" : "desktop"));
            payload.SetNamedValue("appVersion", JsonValue.CreateStringValue(
                string.Format("{0}.{1}.{2}", version.Major, version.Minor, version.Build)));
            payload.SetNamedValue("vlcVersion", vlcVersion != null ? JsonValue.CreateStringValue(vlcVersion) : JsonValue.CreateNullValue());
            payload.SetNamedValue("bundled", JsonValue.CreateBooleanValue(true));
            Send("app.hello", payload);
        }

        private async void RequestText(JsonObject message)
        {
            var requestId = GetString(message, "requestId");
            JsonObject result = null;
            try
            {
                var entry = await _host.RequestTextAsync(new TextEntryRequest(
                    GetString(message, "label") ?? string.Empty,
                    GetString(message, "kind") ?? "text",
                    GetString(message, "value") ?? string.Empty));
                if (entry != null)
                {
                    result = new JsonObject();
                    result.SetNamedValue("text", JsonValue.CreateStringValue(entry.Text ?? string.Empty));
                    result.SetNamedValue("submitted", JsonValue.CreateBooleanValue(entry.Submitted));
                }
            }
            catch (Exception ex)
            {
                Log.Error("Text entry failed", ex);
            }
            Respond(requestId, result, null);
        }

        private async void Fetch(JsonObject message)
        {
            var requestId = GetString(message, "requestId");
            var url = GetString(message, "url");
            Uri uri;
            if (url == null || !Uri.TryCreate(url, UriKind.Absolute, out uri) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            {
                Respond(requestId, null, "Invalid URL");
                return;
            }
            try
            {
                var method = (GetString(message, "method") ?? "GET").ToUpperInvariant();
                var request = new HttpRequestMessage(new HttpMethod(method), uri);
                var headers = message.GetNamedValue("headers", JsonValue.CreateNullValue());
                string contentType = null;
                if (headers.ValueType == JsonValueType.Object)
                {
                    foreach (var header in headers.GetObject())
                    {
                        if (header.Value.ValueType != JsonValueType.String)
                        {
                            continue;
                        }
                        if (header.Key.Equals("Content-Type", StringComparison.OrdinalIgnoreCase))
                        {
                            contentType = header.Value.GetString();
                            continue;
                        }
                        request.Headers.TryAppendWithoutValidation(header.Key, header.Value.GetString());
                    }
                }
                var body = GetString(message, "body");
                if (body != null && method != "GET" && method != "HEAD")
                {
                    request.Content = new HttpStringContent(body, UnicodeEncoding.Utf8, "application/json");
                    Windows.Web.Http.Headers.HttpMediaTypeHeaderValue parsedType;
                    if (contentType != null && Windows.Web.Http.Headers.HttpMediaTypeHeaderValue.TryParse(contentType, out parsedType))
                    {
                        request.Content.Headers.ContentType = parsedType;
                    }
                }
                using (var response = await FetchClient.SendRequestAsync(request, HttpCompletionOption.ResponseHeadersRead))
                {
                    var length = response.Content.Headers.ContentLength;
                    if (length.HasValue && length.Value > MaxFetchBytes)
                    {
                        Respond(requestId, null, "Response too large");
                        return;
                    }
                    var buffer = await response.Content.ReadAsBufferAsync();
                    if (buffer.Length > MaxFetchBytes)
                    {
                        Respond(requestId, null, "Response too large");
                        return;
                    }
                    var bytes = new byte[buffer.Length];
                    using (var reader = DataReader.FromBuffer(buffer))
                    {
                        reader.ReadBytes(bytes);
                    }
                    var result = new JsonObject();
                    result.SetNamedValue("status", JsonValue.CreateNumberValue((int)response.StatusCode));
                    result.SetNamedValue("url", JsonValue.CreateStringValue(
                        response.RequestMessage?.RequestUri?.AbsoluteUri ?? uri.AbsoluteUri));
                    var responseHeaders = new JsonObject();
                    foreach (var header in response.Headers)
                    {
                        responseHeaders.SetNamedValue(header.Key.ToLowerInvariant(), JsonValue.CreateStringValue(header.Value));
                    }
                    foreach (var header in response.Content.Headers)
                    {
                        responseHeaders.SetNamedValue(header.Key.ToLowerInvariant(), JsonValue.CreateStringValue(header.Value));
                    }
                    result.SetNamedValue("headers", responseHeaders);
                    result.SetNamedValue("bodyBase64", JsonValue.CreateStringValue(Convert.ToBase64String(bytes)));
                    Respond(requestId, result, null);
                }
            }
            catch (Exception ex)
            {
                Log.Write("Fetch failed for " + Log.DescribeUrl(url) + ": " + ex.Message);
                Respond(requestId, null, ex.Message);
            }
        }

        private void Respond(string requestId, JsonObject result, string error)
        {
            if (requestId == null)
            {
                return;
            }
            var payload = new JsonObject();
            payload.SetNamedValue("requestId", JsonValue.CreateStringValue(requestId));
            payload.SetNamedValue("result", result != null ? (IJsonValue)result : JsonValue.CreateNullValue());
            if (error != null)
            {
                payload.SetNamedValue("error", JsonValue.CreateStringValue(error));
            }
            Send("response", payload);
        }

        private void Send(string type, JsonObject payload)
        {
            try
            {
                payload.SetNamedValue("type", JsonValue.CreateStringValue(type));
                _webView.PostWebMessageAsJson(payload.Stringify());
            }
            catch (Exception ex)
            {
                Log.Write("Bridge post failed: " + ex.Message);
            }
        }

        private bool IsTrustedSource(string source)
        {
            Uri uri;
            return Uri.TryCreate(source, UriKind.Absolute, out uri) &&
                uri.Scheme == _trustedOrigin.Scheme &&
                string.Equals(uri.Host, _trustedOrigin.Host, StringComparison.OrdinalIgnoreCase) &&
                uri.Port == _trustedOrigin.Port;
        }

        internal static void OpenExternal(string url)
        {
            Uri uri;
            if (url != null && Uri.TryCreate(url, UriKind.Absolute, out uri) &&
                (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp))
            {
                var ignored = Launcher.LaunchUriAsync(uri);
            }
        }

        internal static string GetString(JsonObject message, string name)
        {
            var value = message.GetNamedValue(name, JsonValue.CreateNullValue());
            return value.ValueType == JsonValueType.String ? value.GetString() : null;
        }

        internal static double GetNumber(JsonObject message, string name, double fallback)
        {
            var value = message.GetNamedValue(name, JsonValue.CreateNullValue());
            return value.ValueType == JsonValueType.Number ? value.GetNumber() : fallback;
        }

        internal static bool GetBool(JsonObject message, string name, bool fallback)
        {
            var value = message.GetNamedValue(name, JsonValue.CreateNullValue());
            return value.ValueType == JsonValueType.Boolean ? value.GetBoolean() : fallback;
        }

        private static HttpClient CreateFetchClient()
        {
            var filter = new HttpBaseProtocolFilter { AllowAutoRedirect = true };
            filter.CacheControl.WriteBehavior = HttpCacheWriteBehavior.NoCache;
            var client = new HttpClient(filter);
            var version = Package.Current.Id.Version;
            client.DefaultRequestHeaders.UserAgent.TryParseAdd(
                string.Format("NuvioXbox/{0}.{1}.{2}", version.Major, version.Minor, version.Build));
            return client;
        }
    }
}
