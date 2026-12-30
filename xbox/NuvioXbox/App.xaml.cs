// Adapted from https://github.com/sharktie/nuvio-uwp-vlc (Nuvio/App.xaml.cs, GPL-3.0)
// for NuvioTVSmart Xbox Series X|S port.
using System;
using System.Threading.Tasks;
using NuvioXbox.Diagnostics;
using Windows.ApplicationModel;
using Windows.ApplicationModel.Activation;
using Windows.UI;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Media;
using Windows.UI.Xaml.Navigation;

namespace NuvioXbox
{
    sealed partial class App : Application
    {
        public App()
        {
            Log.Start();
            Log.Write("NuvioXbox starting, version " + VersionText());
            this.UnhandledException += OnUnhandledException;
            TaskScheduler.UnobservedTaskException += (s, e) => Log.Error("Unobserved task exception", e.Exception);

            // Transparent WebView2 default background lets the native VLC surface render underneath.
            Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "0");
            // Allow plain HTTP LAN add-ons / media servers and autoplay without user gesture.
            Environment.SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--autoplay-policy=no-user-gesture-required --allow-running-insecure-content " +
                "--disable-features=BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights," +
                "PrivateNetworkAccessRespectPreflightResults,LocalNetworkAccessChecks,AutoupgradeMixedContent");

            this.InitializeComponent();
            // Xbox: disable virtual mouse pointer so gamepad drives TV focus navigation directly.
            this.RequiresPointerMode = ApplicationRequiresPointerMode.WhenRequested;
        }

        protected override void OnLaunched(LaunchActivatedEventArgs e)
        {
            // Fill the entire 1920x1080 display so video has no forced overscan frame;
            // the Nuvio web UI applies TV-safe margins for interactive elements.
            ApplicationView.GetForCurrentView().SetDesiredBoundsMode(ApplicationViewBoundsMode.UseCoreWindow);

            var rootFrame = Window.Current.Content as Frame;
            if (rootFrame == null)
            {
                rootFrame = new Frame();
                rootFrame.NavigationFailed += OnNavigationFailed;
                Window.Current.Content = rootFrame;
            }

            if (e.PrelaunchActivated == false)
            {
                if (rootFrame.Content == null)
                {
                    try
                    {
                        rootFrame.Navigate(typeof(MainPage), e.Arguments);
                    }
                    catch (Exception ex)
                    {
                        Log.Error("Main page failed to load", ex);
                        ShowFatalError(ex);
                    }
                }
                Window.Current.Activate();
                Log.Write("Window activated");
            }
        }

        private void OnUnhandledException(object sender, Windows.UI.Xaml.UnhandledExceptionEventArgs e)
        {
            Log.Write("Unhandled exception: " + e.Message + Environment.NewLine + e.Exception);
            e.Handled = true;
            var page = (Window.Current.Content as Frame)?.Content as MainPage;
            if (page == null || !page.TryRecoverFromVideoFailure(e.Exception))
            {
                ShowFatalError(e.Exception);
            }
        }

        private static void ShowFatalError(Exception error)
        {
            var text = new TextBlock
            {
                Text = "Nuvio (Xbox) hit an error and cannot continue." +
                    Environment.NewLine + Environment.NewLine + "Version " + VersionText() + Environment.NewLine + error,
                Foreground = new SolidColorBrush(Colors.White),
                TextWrapping = TextWrapping.Wrap,
                IsTextSelectionEnabled = true,
                Margin = new Thickness(48),
            };
            Window.Current.Content = new ScrollViewer
            {
                Content = text,
                Background = new SolidColorBrush(Colors.Black),
            };
            Window.Current.Activate();
        }

        private static string VersionText()
        {
            var version = Package.Current.Id.Version;
            return string.Format("{0}.{1}.{2}.{3}", version.Major, version.Minor, version.Build, version.Revision);
        }

        private void OnNavigationFailed(object sender, NavigationFailedEventArgs e)
        {
            throw new Exception("Failed to load Page " + e.SourcePageType.FullName);
        }
    }
}
