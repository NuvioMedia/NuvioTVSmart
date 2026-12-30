// Adapted from https://github.com/sharktie/nuvio-uwp-vlc (Nuvio/MainPage.xaml.cs, GPL-3.0)
// for NuvioTVSmart Xbox Series X|S port.
using System;
using System.IO;
using System.Threading.Tasks;
using LibVLCSharp.Platforms.Windows;
using Microsoft.Web.WebView2.Core;
using NuvioXbox.Bridge;
using NuvioXbox.Diagnostics;
using NuvioXbox.Input;
using NuvioXbox.Playback;
using Windows.ApplicationModel;
using Windows.Storage;
using Windows.System;
using Windows.UI.Core;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Input;
using Windows.UI.Xaml.Markup;
using Windows.UI.Xaml.Media;
using Windows.UI.Xaml.Navigation;

namespace NuvioXbox
{
    public sealed partial class MainPage : Page, IAppHost
    {
        private const string BundledHost = "app.nuvio.local";
        private static readonly Uri BundledUri = new Uri("https://" + BundledHost + "/index.html");

        private readonly VlcPlayer _player;
        private AppBridge _bridge;
        private ControllerBridge _controller;
        private Uri _appUri;
        private string _testVideoUrl;
        private bool _servingBundleManually;
        private ulong _appNavigationId;
        private bool _videoViewRequested;
        private bool _videoViewStarting;
        private bool _dialogOpen;

        public MainPage()
        {
            Log.Write("Main page starting");
            this.InitializeComponent();
            _player = new VlcPlayer(Dispatcher);
            _player.MediaPlayerCreated += mediaPlayer =>
            {
                if (VideoView != null)
                {
                    VideoView.MediaPlayer = mediaPlayer;
                }
            };
            _player.VideoVisibleChanged += visible =>
            {
                if (VideoView != null)
                {
                    VideoView.Opacity = visible ? 1 : 0;
                }
            };
            SetPointerMode(false);
            PreviewKeyDown += OnPreviewKeyDown;
            Loaded += OnLoaded;
        }

        protected override void OnNavigatedTo(NavigationEventArgs e)
        {
            base.OnNavigatedTo(e);
            var arg = e?.Parameter as string;
            if (!string.IsNullOrWhiteSpace(arg) && arg.StartsWith("test-video=", StringComparison.OrdinalIgnoreCase))
            {
                _testVideoUrl = arg.Substring("test-video=".Length).Trim();
                Log.Write("Diagnostic test video requested via launch args: " + Log.DescribeUrl(_testVideoUrl));
                return;
            }
            try
            {
                var triggerPath = Path.Combine(ApplicationData.Current.LocalFolder.Path, "test-video.txt");
                if (File.Exists(triggerPath))
                {
                    var url = File.ReadAllText(triggerPath).Trim();
                    File.Delete(triggerPath);
                    if (!string.IsNullOrWhiteSpace(url))
                    {
                        _testVideoUrl = url;
                        Log.Write("Diagnostic test video requested via LocalState trigger: " + Log.DescribeUrl(_testVideoUrl));
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Error("Reading diagnostic trigger failed", ex);
            }
        }

        internal bool TryRecoverFromVideoFailure(Exception error)
        {
            if (!_videoViewStarting)
            {
                return false;
            }
            _videoViewStarting = false;
            Log.Write("VLC video surface failed to start; continuing without VLC playback");
            try
            {
                if (VideoView != null)
                {
                    XamlMarkupHelper.UnloadObject(VideoView);
                }
            }
            catch (Exception ex)
            {
                Log.Error("Removing VLC video surface failed", ex);
            }
            _player.SetUnavailable("the video surface failed to start (" + error.Message + ")");
            return true;
        }

        protected override void OnNavigatedFrom(NavigationEventArgs e)
        {
            base.OnNavigatedFrom(e);
            SystemNavigationManager.GetForCurrentView().BackRequested -= OnBackRequested;
            Window.Current.VisibilityChanged -= OnWindowVisibilityChanged;
            _controller?.Dispose();
            if (_bridge != null)
            {
                _player.EventRaised -= _bridge.SendEvent;
                _bridge.Dispose();
            }
            _player.Dispose();
        }

        private async void OnLoaded(object sender, RoutedEventArgs e)
        {
            Loaded -= OnLoaded;
            Log.Write("Main page loaded, starting WebView2");
            SystemNavigationManager.GetForCurrentView().BackRequested += OnBackRequested;
            Window.Current.VisibilityChanged += OnWindowVisibilityChanged;
            try
            {
                await WebView.EnsureCoreWebView2Async();
            }
            catch (Exception ex)
            {
                Log.Error("WebView2 failed to start", ex);
                ShowLoadError("The web view could not start. " + ex.Message);
                return;
            }
            Log.Write("WebView2 ready");

            var core = WebView.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsPinchZoomEnabled = false;
#if !DEBUG
            core.Settings.AreDevToolsEnabled = false;
#endif
            core.NavigationStarting += OnNavigationStarting;
            core.NavigationCompleted += OnNavigationCompleted;
            core.NewWindowRequested += OnNewWindowRequested;
            core.ProcessFailed += OnProcessFailed;
            ServeBundledApp(core);

            _appUri = string.IsNullOrEmpty(_testVideoUrl)
                ? BundledUri
                : new Uri(BundledUri.AbsoluteUri + "?xboxTestVideo=" + Uri.EscapeDataString(_testVideoUrl));
            _bridge = new AppBridge(core, this, _appUri)
            {
                PlayerMessageHandler = _player.HandleBridgeMessage,
                VlcVersionProvider = () => _player.Version,
            };
            _player.EventRaised += _bridge.SendEvent;
            _controller = new ControllerBridge((action, repeat) => _bridge.SendInput(action, repeat));
            Log.Write("Loading " + Log.DescribeUrl(_appUri.AbsoluteUri));
            core.Navigate(_appUri.AbsoluteUri);
            WebView.Focus(FocusState.Programmatic);
        }

        private void ServeBundledApp(CoreWebView2 core)
        {
            var folder = Path.Combine(Package.Current.InstalledLocation.Path, "web");
            try
            {
                core.SetVirtualHostNameToFolderMapping(BundledHost, folder, CoreWebView2HostResourceAccessKind.Allow);
                Log.Write("Serving the web app from " + folder);
            }
            catch (Exception ex)
            {
                Log.Error("Folder mapping unavailable, falling back to manual serving", ex);
                ServeBundleManually(core);
            }
        }

        private void ServeBundleManually(CoreWebView2 core)
        {
            if (_servingBundleManually)
            {
                return;
            }
            _servingBundleManually = true;
            core.AddWebResourceRequestedFilter("https://" + BundledHost + "/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnBundleResourceRequested;
        }

        private async void OnBundleResourceRequested(CoreWebView2 sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            Uri uri;
            if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out uri) || uri.Host != BundledHost)
            {
                return;
            }
            var deferral = e.GetDeferral();
            try
            {
                var path = Uri.UnescapeDataString(uri.AbsolutePath).TrimStart('/');
                if (path.Length == 0)
                {
                    path = "index.html";
                }
                if (path.Contains(".."))
                {
                    e.Response = sender.Environment.CreateWebResourceResponse(null, 403, "Forbidden", string.Empty);
                    return;
                }
                StorageFile file;
                try
                {
                    file = await StorageFile.GetFileFromApplicationUriAsync(new Uri("ms-appx:///web/" + path));
                }
                catch (FileNotFoundException)
                {
                    e.Response = sender.Environment.CreateWebResourceResponse(null, 404, "Not Found", string.Empty);
                    return;
                }
                var stream = await file.OpenReadAsync();
                e.Response = sender.Environment.CreateWebResourceResponse(stream, 200, "OK",
                    "Content-Type: " + ContentTypeFor(path) + "\nCache-Control: no-cache");
            }
            catch (Exception ex)
            {
                Log.Error("Serving " + e.Request.Uri + " failed", ex);
            }
            finally
            {
                deferral.Complete();
            }
        }

        private static string ContentTypeFor(string path)
        {
            switch (Path.GetExtension(path).ToLowerInvariant())
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": case ".mjs": return "text/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".json": case ".webmanifest": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".jpg": case ".jpeg": return "image/jpeg";
                case ".webp": return "image/webp";
                case ".ico": return "image/x-icon";
                case ".woff2": return "font/woff2";
                case ".woff": return "font/woff";
                case ".ttf": return "font/ttf";
                case ".wasm": return "application/wasm";
                default: return "application/octet-stream";
            }
        }

        public void SetPointerMode(bool enabled)
        {
            Log.Write("Pointer mode " + (enabled ? "on" : "off"));
            var mode = enabled ? RequiresPointer.WhenFocused : RequiresPointer.Never;
            RequiresPointer = mode;
            WebView.RequiresPointer = mode;
        }

        private void ReloadPage()
        {
            Frame.Navigate(typeof(MainPage));
            Frame.BackStack.Clear();
        }

        private void EnsureWebViewFocus()
        {
            if (LoadErrorPanel.Visibility != Visibility.Collapsed || _dialogOpen)
            {
                return;
            }
            for (var element = FocusManager.GetFocusedElement() as DependencyObject; element != null; element = VisualTreeHelper.GetParent(element))
            {
                if (element == WebView)
                {
                    return;
                }
            }
            WebView.Focus(FocusState.Programmatic);
        }

        async Task<TextEntryResult> IAppHost.RequestTextAsync(TextEntryRequest request)
        {
            if (_dialogOpen)
            {
                return null;
            }
            var isPassword = request.Kind == "password";
            var passwordBox = new PasswordBox { Password = isPassword ? request.Value ?? string.Empty : string.Empty };
            var textBox = new TextBox { Text = request.Value ?? string.Empty, IsSpellCheckEnabled = false };
            var scopeName = InputScopeFor(request.Kind);
            if (scopeName.HasValue)
            {
                var scope = new InputScope();
                scope.Names.Add(new InputScopeName(scopeName.Value));
                textBox.InputScope = scope;
            }
            Control input = isPassword ? (Control)passwordBox : textBox;

            var dialog = new ContentDialog
            {
                Title = string.IsNullOrWhiteSpace(request.Label) ? "Enter text" : request.Label,
                Content = input,
                PrimaryButtonText = "OK",
                CloseButtonText = "Cancel",
                DefaultButton = ContentDialogButton.Primary,
            };
            var submitted = false;
            input.KeyDown += (s, e) =>
            {
                if (e.Key == VirtualKey.Enter)
                {
                    e.Handled = true;
                    submitted = true;
                    dialog.Hide();
                }
            };
            input.GotFocus += (s, e) => ShowOnScreenKeyboard();
            dialog.Opened += async (s, e) =>
            {
                input.Focus(FocusState.Keyboard);
                textBox.SelectAll();
                await Task.Delay(TimeSpan.FromMilliseconds(200));
                if (input.FocusState == FocusState.Unfocused)
                {
                    input.Focus(FocusState.Keyboard);
                }
                ShowOnScreenKeyboard();
            };

            _dialogOpen = true;
            if (_controller != null)
            {
                _controller.Paused = true;
            }
            ContentDialogResult result;
            try
            {
                result = await dialog.ShowAsync();
            }
            finally
            {
                _dialogOpen = false;
                if (_controller != null)
                {
                    _controller.Paused = LoadErrorPanel.Visibility != Visibility.Collapsed;
                }
                WebView.Focus(FocusState.Programmatic);
            }
            if (result != ContentDialogResult.Primary && !submitted)
            {
                return null;
            }
            return new TextEntryResult(isPassword ? passwordBox.Password : textBox.Text, submitted);
        }

        private static InputScopeNameValue? InputScopeFor(string kind)
        {
            switch (kind)
            {
                case "email": return InputScopeNameValue.EmailSmtpAddress;
                case "url": return InputScopeNameValue.Url;
                case "search": return InputScopeNameValue.Search;
                case "number": return InputScopeNameValue.Number;
                default: return null;
            }
        }

        private static void ShowOnScreenKeyboard()
        {
            try
            {
                InputPane.GetForCurrentView().TryShow();
            }
            catch (Exception ex)
            {
                Log.Error("Showing on-screen keyboard failed", ex);
            }
        }

        private void OnPreviewKeyDown(object sender, KeyRoutedEventArgs e)
        {
            var key = (int)e.Key;
            var isController = (key >= (int)VirtualKey.GamepadA && key <= (int)VirtualKey.GamepadRightThumbstickLeft) ||
                (key >= (int)VirtualKey.NavigationView && key <= (int)VirtualKey.NavigationCancel);
            if (isController && LoadErrorPanel.Visibility == Visibility.Collapsed && !_dialogOpen)
            {
                e.Handled = true;
                EnsureWebViewFocus();
            }
        }

        private void CreateVideoView()
        {
            if (_videoViewRequested)
            {
                return;
            }
            _videoViewRequested = true;
            try
            {
                Log.Write("Creating VLC video surface");
                _videoViewStarting = true;
                FindName(nameof(VideoView));
                VideoView.Initialized += VideoView_Initialized;
            }
            catch (Exception ex)
            {
                _videoViewStarting = false;
                Log.Error("Creating VLC video surface failed", ex);
                _player.SetUnavailable("the video surface could not be created (" + ex.Message + ")");
            }
        }

        private void VideoView_Initialized(object sender, InitializedEventArgs e)
        {
            _videoViewStarting = false;
            Log.Write("VLC video surface ready");
            _player.Initialize(e.SwapChainOptions);
        }

        private void VideoView_SizeChanged(object sender, SizeChangedEventArgs e)
        {
            _player.SetViewSize(e.NewSize.Width, e.NewSize.Height);
        }

        private void OnNavigationStarting(CoreWebView2 sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (IsWebApp(e.Uri))
            {
                _appNavigationId = e.NavigationId;
                return;
            }
            Log.Write("Opening outside the app: " + Log.DescribeUrl(e.Uri));
            e.Cancel = true;
            AppBridge.OpenExternal(e.Uri);
        }

        private void OnNavigationCompleted(CoreWebView2 sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.NavigationId != _appNavigationId)
            {
                return;
            }
            Log.Write("Web app load finished: " + (e.IsSuccess ? "success" : e.WebErrorStatus.ToString()));
            if (e.IsSuccess)
            {
                LoadErrorPanel.Visibility = Visibility.Collapsed;
                if (_controller != null)
                {
                    _controller.Paused = false;
                }
                EmulatePageFocus(sender);
                CreateVideoView();
            }
            else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
            {
                if (!_servingBundleManually)
                {
                    Log.Write("Retrying bundled web app without folder mapping");
                    ServeBundleManually(sender);
                    sender.Navigate(BundledUri.AbsoluteUri);
                    return;
                }
                ShowLoadError("The built-in web app failed to load. (" + e.WebErrorStatus + ")");
            }
        }

        private static async void EmulatePageFocus(CoreWebView2 core)
        {
            try
            {
                await core.CallDevToolsProtocolMethodAsync("Emulation.setFocusEmulationEnabled", "{\"enabled\":true}");
            }
            catch (Exception ex)
            {
                Log.Error("Page focus emulation failed", ex);
            }
        }

        private void OnNewWindowRequested(CoreWebView2 sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            if (IsWebApp(e.Uri))
            {
                sender.Navigate(e.Uri);
            }
            else
            {
                AppBridge.OpenExternal(e.Uri);
            }
        }

        private void OnProcessFailed(CoreWebView2 sender, CoreWebView2ProcessFailedEventArgs e)
        {
            Log.Write("WebView2 process failed: " + e.ProcessFailedKind);
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited ||
                e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
            {
                _player.Stop();
                sender.Reload();
            }
            else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            {
                ShowLoadError("The web view stopped unexpectedly.");
            }
        }

        private void OnBackRequested(object sender, BackRequestedEventArgs e)
        {
            if (LoadErrorPanel.Visibility == Visibility.Collapsed)
            {
                e.Handled = true;
            }
        }

        private void OnWindowVisibilityChanged(object sender, VisibilityChangedEventArgs e)
        {
            _bridge?.SendVisibility(e.Visible);
        }

        private void RetryButton_Click(object sender, RoutedEventArgs e)
        {
            ReloadPage();
        }

        private void ShowLoadError(string message)
        {
            LoadErrorText.Text = message;
            LoadErrorPanel.Visibility = Visibility.Visible;
            if (_controller != null)
            {
                _controller.Paused = true;
            }
            RetryButton.Focus(FocusState.Programmatic);
        }

        private bool IsWebApp(string url)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || _appUri == null)
            {
                return false;
            }
            return uri.Scheme == _appUri.Scheme &&
                string.Equals(uri.Host, _appUri.Host, StringComparison.OrdinalIgnoreCase) &&
                uri.Port == _appUri.Port;
        }
    }
}
