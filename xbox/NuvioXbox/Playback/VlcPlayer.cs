// Adapted from https://github.com/sharktie/nuvio-uwp-vlc (Nuvio/Playback/VlcPlayer.cs, GPL-3.0)
// for NuvioTVSmart Xbox Series X|S port.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;
using LibVLCSharp.Shared;
using NuvioXbox.Bridge;
using NuvioXbox.Diagnostics;
using Windows.Data.Json;
using Windows.UI.Core;

namespace NuvioXbox.Playback
{
    internal sealed class OpenRequest
    {
        public string Id;
        public string Url;
        public double StartSeconds;
        public Dictionary<string, string> Headers = new Dictionary<string, string>();
        public bool HardwareDecoding = true;
    }

    /// <summary>
    /// LibVLCSharp playback engine rendered beneath the transparent WebView2.
    /// All LibVLC calls run on a private serial worker queue to prevent deadlocks.
    /// </summary>
    internal sealed class VlcPlayer : IDisposable
    {
        private const int NetworkCachingMs = 3000;
        private const int MaxReconnects = 5;
        private const long EarlyEndToleranceMs = 60000;
        private const string PlaybackErrorMessage = "VLC could not play this stream.";
        private static readonly TimeSpan StartupTimeout = TimeSpan.FromSeconds(20);
        private static readonly TimeSpan TimeReportInterval = TimeSpan.FromMilliseconds(250);
        private static readonly TimeSpan ReadyFallbackDelay = TimeSpan.FromSeconds(2);
        private static readonly string[] AllowedSchemes = { "http", "https", "rtsp", "rtmp", "rtp", "udp", "mms", "ftp", "smb" };

        private readonly CoreDispatcher _dispatcher;
        private readonly object _queueLock = new object();
        private Task _queue = Task.CompletedTask;

        private long _loadSeq;
        private string _pageId;
        private bool _readySent;
        private bool _durationSent;
        private int _lastBufferingPercent = -1;
        private DateTime _lastTimeReport = DateTime.MinValue;

        private readonly ManualResetEventSlim _ready = new ManualResetEventSlim(false);
        private int _initStarted;
        private LibVLC _libVlc;
        private MediaPlayer _mediaPlayer;
        private string _initError;

        private OpenRequest _request;
        private HttpMediaInput _input;
        private int _vlcLogLines;
        private bool _hasPlayed;
        private bool _inputStarted;
        private int _reconnects;
        private bool _wantPaused;
        private int _wantVolume = 100;
        private bool _wantMute;
        private float _wantRate = 1f;
        private int? _wantAudioTrack;
        private int? _wantSpuTrack;
        private long _pendingSeekMs = -1;
        private long _spuDelayUs;
        private long _audioDelayUs;
        private string _aspectMode = "fit";
        private int _viewWidth;
        private int _viewHeight;

        private long _workerLoadSeq;
        private long _lastTimeMs;
        private long _lengthMs;
        private int _trackRefreshQueued;

        public VlcPlayer(CoreDispatcher dispatcher)
        {
            _dispatcher = dispatcher;
        }

        public event Action<string, JsonObject> EventRaised;
        public event Action<MediaPlayer> MediaPlayerCreated;
        public event Action<bool> VideoVisibleChanged;
        public string Version { get; private set; }

        public void Initialize(string[] swapChainOptions)
        {
            var options = new List<string>(swapChainOptions)
            {
                "--no-video-title-show",
                "--no-osd",
                "--no-sub-autodetect-file",
                "--http-reconnect",
                "--network-caching=" + NetworkCachingMs,
            };
            if (Interlocked.Exchange(ref _initStarted, 1) == 1)
            {
                return;
            }
            Task.Run(() =>
            {
                try
                {
                    Log.Write("Starting LibVLC");
                    Core.Initialize();
#if DEBUG
                    _libVlc = new LibVLC(true, options.ToArray());
#else
                    _libVlc = new LibVLC(false, options.ToArray());
#endif
                    _mediaPlayer = new MediaPlayer(_libVlc);
                    Subscribe(_mediaPlayer);
                    _libVlc.Log += OnLibVlcLog;
                    Log.Write("LibVLC " + _libVlc.Version + " ready");
                }
                catch (Exception ex)
                {
                    Log.Error("LibVLC failed to start", ex);
                    _initError = ex.Message;
                    _mediaPlayer = null;
                    _libVlc = null;
                }
                finally
                {
                    _ready.Set();
                }
                var mediaPlayer = _mediaPlayer;
                if (mediaPlayer != null)
                {
                    var version = _libVlc.Version;
                    RunOnUi(() =>
                    {
                        Version = version;
                        MediaPlayerCreated?.Invoke(mediaPlayer);
                    });
                }
            });
        }

        public void SetUnavailable(string reason)
        {
            if (Interlocked.Exchange(ref _initStarted, 1) == 1)
            {
                return;
            }
            _initError = reason;
            _ready.Set();
        }

        public void HandleBridgeMessage(string type, JsonObject message)
        {
            switch (type)
            {
                case "player.open":
                    var request = new OpenRequest
                    {
                        Id = AppBridge.GetString(message, "id") ?? string.Empty,
                        Url = AppBridge.GetString(message, "url"),
                        StartSeconds = AppBridge.GetNumber(message, "start", 0),
                        HardwareDecoding = AppBridge.GetBool(message, "hwdec", true),
                    };
                    var headers = message.GetNamedValue("headers", JsonValue.CreateNullValue());
                    if (headers.ValueType == JsonValueType.Object)
                    {
                        foreach (var header in headers.GetObject())
                        {
                            if (header.Value.ValueType == JsonValueType.String)
                            {
                                request.Headers[header.Key] = header.Value.GetString();
                            }
                        }
                    }
                    Open(request);
                    break;
                case "player.stop":
                    Stop();
                    break;
                case "player.pause":
                    SetPaused(AppBridge.GetBool(message, "paused", true));
                    break;
                case "player.play":
                    SetPaused(false);
                    break;
                case "player.toggle":
                    TogglePause();
                    break;
                case "player.seek":
                    Seek(AppBridge.GetNumber(message, "time", -1));
                    break;
                case "player.volume":
                    SetVolume((int)Math.Round(AppBridge.GetNumber(message, "volume", 100)));
                    break;
                case "player.mute":
                    SetMute(AppBridge.GetBool(message, "muted", false));
                    break;
                case "player.rate":
                    SetRate(AppBridge.GetNumber(message, "rate", 1));
                    break;
                case "player.audioTrack":
                    SetAudioTrack((int)AppBridge.GetNumber(message, "trackId", -1));
                    break;
                case "player.subtitleTrack":
                    SetSubtitleTrack((int)AppBridge.GetNumber(message, "trackId", -1));
                    break;
                case "player.subtitleDelay":
                    SetSubtitleDelay((long)AppBridge.GetNumber(message, "ms", 0));
                    break;
                case "player.audioDelay":
                    SetAudioDelay((long)AppBridge.GetNumber(message, "ms", 0));
                    break;
                case "player.aspect":
                    SetAspect(AppBridge.GetString(message, "mode"));
                    break;
            }
        }

        public void Open(OpenRequest request)
        {
            BeginTransition();
            var seq = _loadSeq;
            _pageId = request.Id;
            if (string.IsNullOrEmpty(request.Url) || !IsAllowedUrl(request.Url))
            {
                Log.Write("Can't play " + Log.DescribeUrl(request.Url) + ": unsupported link");
                Enqueue(() =>
                {
                    StopPlayer();
                    Interlocked.Exchange(ref _workerLoadSeq, seq);
                    _request = null;
                    _hasPlayed = false;
                });
                RaiseEnded("error", "This kind of link can't be played.");
                return;
            }

            Log.Write("Open " + Log.DescribeUrl(request.Url) + (request.StartSeconds > 0 ? " at " + Math.Round(request.StartSeconds) + "s" : ""));
            RaiseState("opening", null);
            Enqueue(() =>
            {
                if (!_ready.Wait(StartupTimeout) || _mediaPlayer == null)
                {
                    var message = "VLC failed to start" + (_initError != null ? ": " + _initError : " (timed out).");
                    Log.Write(message);
                    RunOnUi(() =>
                    {
                        if (seq == _loadSeq)
                        {
                            RaiseEnded("error", message);
                        }
                    });
                    return;
                }
                StopPlayer();
                Interlocked.Exchange(ref _workerLoadSeq, seq);
                Interlocked.Exchange(ref _lengthMs, 0);
                _request = request;
                _hasPlayed = false;
                _reconnects = 0;
                _pendingSeekMs = -1;
                _wantPaused = false;
                _wantAudioTrack = null;
                _wantSpuTrack = null;
                StartPlayback(request.StartSeconds);
            });
        }

        public void Stop()
        {
            if (_pageId != null)
            {
                Log.Write("Stop");
            }
            BeginTransition();
            _pageId = null;
            var seq = _loadSeq;
            Enqueue(() =>
            {
                StopPlayer();
                Interlocked.Exchange(ref _workerLoadSeq, seq);
                _request = null;
                _hasPlayed = false;
            });
        }

        public void SetPaused(bool paused)
        {
            Enqueue(() =>
            {
                _wantPaused = paused;
                if (_hasPlayed)
                {
                    _mediaPlayer.SetPause(paused);
                }
            });
        }

        public void TogglePause()
        {
            Enqueue(() =>
            {
                _wantPaused = !_wantPaused;
                if (_hasPlayed)
                {
                    _mediaPlayer.SetPause(_wantPaused);
                }
            });
        }

        public void Seek(double seconds)
        {
            if (double.IsNaN(seconds) || seconds < 0)
            {
                return;
            }
            var ms = (long)(seconds * 1000);
            Interlocked.Exchange(ref _lastTimeMs, ms);
            Enqueue(() =>
            {
                if (_hasPlayed && _mediaPlayer.IsSeekable)
                {
                    _mediaPlayer.Time = ms;
                }
                else if (!_hasPlayed)
                {
                    _pendingSeekMs = ms;
                }
            });
        }

        public void SetVolume(int volume)
        {
            var v = Math.Max(0, Math.Min(200, volume));
            Enqueue(() =>
            {
                _wantVolume = v;
                if (_hasPlayed)
                {
                    _mediaPlayer.Volume = v;
                }
            });
        }

        public void SetMute(bool muted)
        {
            Enqueue(() =>
            {
                _wantMute = muted;
                if (_hasPlayed)
                {
                    _mediaPlayer.Mute = muted;
                }
            });
        }

        public void SetRate(double rate)
        {
            if (double.IsNaN(rate) || rate <= 0)
            {
                return;
            }
            var r = (float)Math.Min(4, rate);
            Enqueue(() =>
            {
                _wantRate = r;
                if (_hasPlayed)
                {
                    _mediaPlayer.SetRate(r);
                }
            });
        }

        public void SetAudioTrack(int id)
        {
            Enqueue(() =>
            {
                _wantAudioTrack = id;
                ApplyTrackPreferences();
                QueueTrackRefresh();
            });
        }

        public void SetSubtitleTrack(int id)
        {
            Enqueue(() =>
            {
                _wantSpuTrack = id;
                ApplyTrackPreferences();
                QueueTrackRefresh();
            });
        }

        public void SetSubtitleDelay(long ms)
        {
            var us = ms * 1000;
            Enqueue(() =>
            {
                _spuDelayUs = us;
                if (_hasPlayed)
                {
                    _mediaPlayer.SetSpuDelay(us);
                }
            });
        }

        public void SetAudioDelay(long ms)
        {
            var us = ms * 1000;
            Enqueue(() =>
            {
                _audioDelayUs = us;
                if (_hasPlayed)
                {
                    _mediaPlayer.SetAudioDelay(us);
                }
            });
        }

        public void SetAspect(string mode)
        {
            Enqueue(() =>
            {
                _aspectMode = string.IsNullOrEmpty(mode) ? "fit" : mode;
                ApplyVideoScale();
            });
        }

        public void SetViewSize(double width, double height)
        {
            var w = (int)Math.Round(width);
            var h = (int)Math.Round(height);
            if (w <= 0 || h <= 0)
            {
                return;
            }
            Enqueue(() =>
            {
                _viewWidth = w;
                _viewHeight = h;
                ApplyVideoScale();
            });
        }

        public void Dispose()
        {
            EventRaised = null;
            MediaPlayerCreated = null;
            VideoVisibleChanged = null;
            Enqueue(() =>
            {
                StopPlayer();
                _mediaPlayer?.Dispose();
                _mediaPlayer = null;
                _libVlc?.Dispose();
                _libVlc = null;
            });
        }

        private void BeginTransition()
        {
            _loadSeq++;
            _readySent = false;
            _durationSent = false;
            _lastBufferingPercent = -1;
            VideoVisibleChanged?.Invoke(false);
        }

        private void StartPlayback(double startSeconds)
        {
            StopPlayer();
            _inputStarted = false;
            Interlocked.Exchange(ref _lastTimeMs, (long)(startSeconds * 1000));
            var options = new List<string>
            {
                ":network-caching=" + NetworkCachingMs,
                ":http-reconnect",
            };
            if (startSeconds > 0)
            {
                options.Add(":start-time=" + startSeconds.ToString("0.###", CultureInfo.InvariantCulture));
            }
            if (!_request.HardwareDecoding)
            {
                options.Add(":avcodec-hw=none");
            }
            Media media;
            if (UseWindowsHttp(_request.Url))
            {
                options.Add(":file-caching=" + NetworkCachingMs);
                _input = new HttpMediaInput(_request.Url, _request.Headers);
                media = new Media(_libVlc, _input, options.ToArray());
            }
            else
            {
                string value;
                if (_request.Headers.TryGetValue("User-Agent", out value))
                {
                    options.Add(":http-user-agent=" + value);
                }
                if (_request.Headers.TryGetValue("Referer", out value))
                {
                    options.Add(":http-referrer=" + value);
                }
                media = new Media(_libVlc, _request.Url, FromType.FromLocation, options.ToArray());
            }
            using (media)
            {
                _mediaPlayer.Play(media);
            }
        }

        private void StopPlayer()
        {
            _input?.Abort();
            _mediaPlayer?.Stop();
            _input?.Dispose();
            _input = null;
        }

        private static bool UseWindowsHttp(string url)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) ||
                (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
            {
                return false;
            }
            var path = uri.AbsolutePath;
            return !path.EndsWith(".m3u8", StringComparison.OrdinalIgnoreCase) &&
                !path.EndsWith(".m3u", StringComparison.OrdinalIgnoreCase) &&
                !path.EndsWith(".mpd", StringComparison.OrdinalIgnoreCase);
        }

        private void OnLibVlcLog(object sender, LogEventArgs e)
        {
            try
            {
                if (e.Level < LogLevel.Warning || Interlocked.Increment(ref _vlcLogLines) > 400)
                {
                    return;
                }
                Log.Write("vlc " + e.Level.ToString().ToLowerInvariant() + " [" + e.Module + "] " + e.Message);
            }
            catch
            {
            }
        }

        private void Subscribe(MediaPlayer mediaPlayer)
        {
            mediaPlayer.Playing += (s, e) => QueueFromVlc(OnPlaying);
            mediaPlayer.Paused += (s, e) => PostFromVlc(seq => RaiseState("paused", null));
            mediaPlayer.Buffering += (s, e) =>
            {
                var cache = e.Cache;
                PostFromVlc(seq => OnBuffering(cache));
            };
            mediaPlayer.TimeChanged += (s, e) =>
            {
                var time = e.Time;
                Interlocked.Exchange(ref _lastTimeMs, time);
                PostFromVlc(seq => OnTimeChanged(time));
            };
            mediaPlayer.LengthChanged += (s, e) =>
            {
                var length = e.Length;
                Interlocked.Exchange(ref _lengthMs, length);
                PostFromVlc(seq => OnLengthChanged(length));
            };
            mediaPlayer.Vout += (s, e) =>
            {
                if (e.Count > 0)
                {
                    QueueFromVlc(OnVideoOutput);
                }
            };
            mediaPlayer.ESAdded += (s, e) => QueueTrackRefresh();
            mediaPlayer.ESDeleted += (s, e) => QueueTrackRefresh();
            mediaPlayer.ESSelected += (s, e) => QueueTrackRefresh();
            mediaPlayer.EndReached += (s, e) => QueueFromVlc(OnEndReached);
            mediaPlayer.EncounteredError += (s, e) => QueueFromVlc(OnEncounteredError);
        }

        private void OnPlaying(long seq)
        {
            _hasPlayed = true;
            if (!_inputStarted)
            {
                _inputStarted = true;
                Log.Write("Playing");
                if (_pendingSeekMs >= 0 && _mediaPlayer.IsSeekable)
                {
                    _mediaPlayer.Time = _pendingSeekMs;
                }
                _pendingSeekMs = -1;
                if (_spuDelayUs != 0)
                {
                    _mediaPlayer.SetSpuDelay(_spuDelayUs);
                }
                if (_audioDelayUs != 0)
                {
                    _mediaPlayer.SetAudioDelay(_audioDelayUs);
                }
                ApplyVideoScale();
            }
            _mediaPlayer.Volume = _wantVolume;
            _mediaPlayer.Mute = _wantMute;
            if (Math.Abs(_mediaPlayer.Rate - _wantRate) > 0.001f)
            {
                _mediaPlayer.SetRate(_wantRate);
            }
            if (_wantPaused)
            {
                _mediaPlayer.SetPause(true);
            }
            ApplyTrackPreferences();
            RefreshTracks(seq);

            var hasVideoOutput = _mediaPlayer.VoutCount > 0;
            var paused = _wantPaused;
            RunOnUi(() =>
            {
                if (seq != _loadSeq)
                {
                    return;
                }
                RaiseState(paused ? "paused" : "playing", null);
                if (hasVideoOutput)
                {
                    MarkVideoReady(seq);
                }
                else
                {
                    ScheduleReadyFallback(seq);
                }
            });
        }

        private void OnVideoOutput(long seq)
        {
            uint width = 0;
            uint height = 0;
            _mediaPlayer.Size(0, ref width, ref height);
            if (width > 0 && height > 0)
            {
                Log.Write("Video output ready " + width + "x" + height);
            }
            RunOnUi(() =>
            {
                if (seq != _loadSeq)
                {
                    return;
                }
                if (width > 0 && height > 0)
                {
                    var payload = new JsonObject();
                    payload.SetNamedValue("width", JsonValue.CreateNumberValue(width));
                    payload.SetNamedValue("height", JsonValue.CreateNumberValue(height));
                    Raise("player.video", payload);
                }
                MarkVideoReady(seq);
            });
        }

        private void OnEndReached(long seq)
        {
            var length = Interlocked.Read(ref _lengthMs);
            var time = Interlocked.Read(ref _lastTimeMs);
            if (_hasPlayed && length > 0 && time + EarlyEndToleranceMs < length && TryReconnect(time / 1000.0))
            {
                return;
            }
            var failedToOpen = !_hasPlayed;
            Log.Write(failedToOpen ? "Stream ended before it played" : "Stream finished");
            RunOnUi(() =>
            {
                if (seq == _loadSeq)
                {
                    RaiseEnded(failedToOpen ? "error" : "eof", failedToOpen ? PlaybackErrorMessage : null);
                }
            });
        }

        private void OnEncounteredError(long seq)
        {
            var length = Interlocked.Read(ref _lengthMs);
            var time = Interlocked.Read(ref _lastTimeMs);
            if (_hasPlayed && TryReconnect(length > 0 ? time / 1000.0 : 0))
            {
                return;
            }
            Log.Write("VLC could not play the stream");
            RunOnUi(() =>
            {
                if (seq == _loadSeq)
                {
                    RaiseEnded("error", PlaybackErrorMessage);
                }
            });
        }

        private bool TryReconnect(double resumeSeconds)
        {
            if (_request == null || _reconnects >= MaxReconnects)
            {
                return false;
            }
            _reconnects++;
            Log.Write("Stream dropped, reconnecting at " + Math.Round(resumeSeconds) + "s (attempt " + _reconnects + ")");
            var seq = Interlocked.Read(ref _workerLoadSeq);
            RunOnUi(() =>
            {
                if (seq == _loadSeq)
                {
                    RaiseState("buffering", null);
                }
            });
            StartPlayback(resumeSeconds);
            return true;
        }

        private void ApplyTrackPreferences()
        {
            if (_mediaPlayer == null || !_hasPlayed)
            {
                return;
            }
            if (_wantAudioTrack.HasValue && _mediaPlayer.AudioTrack != _wantAudioTrack.Value)
            {
                _mediaPlayer.SetAudioTrack(_wantAudioTrack.Value);
            }
            if (_wantSpuTrack.HasValue && _mediaPlayer.Spu != _wantSpuTrack.Value)
            {
                _mediaPlayer.SetSpu(_wantSpuTrack.Value);
            }
        }

        private void ApplyVideoScale()
        {
            if (_mediaPlayer == null)
            {
                return;
            }
            var viewAspect = _viewWidth > 0 && _viewHeight > 0 ? _viewWidth + ":" + _viewHeight : null;
            switch (_aspectMode)
            {
                case "fill":
                case "cover":
                    _mediaPlayer.AspectRatio = null;
                    _mediaPlayer.CropGeometry = viewAspect;
                    break;
                case "stretch":
                    _mediaPlayer.CropGeometry = null;
                    _mediaPlayer.AspectRatio = viewAspect;
                    break;
                case "fit":
                case "contain":
                    _mediaPlayer.AspectRatio = null;
                    _mediaPlayer.CropGeometry = null;
                    break;
                default:
                    _mediaPlayer.CropGeometry = null;
                    _mediaPlayer.AspectRatio = _aspectMode.Contains(":") ? _aspectMode : null;
                    break;
            }
        }

        private void QueueTrackRefresh()
        {
            if (Interlocked.Exchange(ref _trackRefreshQueued, 1) == 1)
            {
                return;
            }
            Enqueue(() =>
            {
                Interlocked.Exchange(ref _trackRefreshQueued, 0);
                if (_mediaPlayer == null || _request == null)
                {
                    return;
                }
                ApplyTrackPreferences();
                RefreshTracks(Interlocked.Read(ref _workerLoadSeq));
            });
        }

        private void RefreshTracks(long seq)
        {
            MediaTrack[] mediaTracks;
            using (var media = _mediaPlayer.Media)
            {
                mediaTracks = media != null ? media.Tracks : new MediaTrack[0];
            }
            var currentAudio = _mediaPlayer.AudioTrack;
            var currentSpu = _mediaPlayer.Spu;
            var audio = TracksToJson(_mediaPlayer.AudioTrackDescription, mediaTracks, TrackType.Audio, currentAudio);
            var subtitles = TracksToJson(_mediaPlayer.SpuDescription, mediaTracks, TrackType.Text, currentSpu);

            RunOnUi(() =>
            {
                if (seq != _loadSeq)
                {
                    return;
                }
                var payload = new JsonObject();
                payload.SetNamedValue("audio", audio);
                payload.SetNamedValue("subtitles", subtitles);
                payload.SetNamedValue("audioId", JsonValue.CreateNumberValue(currentAudio));
                payload.SetNamedValue("subtitleId", JsonValue.CreateNumberValue(currentSpu));
                Raise("player.tracks", payload);
            });
        }

        private static JsonArray TracksToJson(LibVLCSharp.Shared.Structures.TrackDescription[] descriptions,
            MediaTrack[] mediaTracks, TrackType trackType, int selectedId)
        {
            var array = new JsonArray();
            if (descriptions == null)
            {
                return array;
            }
            foreach (var description in descriptions)
            {
                if (description.Id < 0)
                {
                    continue;
                }
                var item = new JsonObject();
                item.SetNamedValue("id", JsonValue.CreateNumberValue(description.Id));
                item.SetNamedValue("name", JsonValue.CreateStringValue(description.Name ?? string.Empty));
                item.SetNamedValue("selected", JsonValue.CreateBooleanValue(description.Id == selectedId));
                foreach (var mediaTrack in mediaTracks)
                {
                    if (mediaTrack.Id != description.Id || mediaTrack.TrackType != trackType)
                    {
                        continue;
                    }
                    if (!string.IsNullOrEmpty(mediaTrack.Language))
                    {
                        item.SetNamedValue("lang", JsonValue.CreateStringValue(mediaTrack.Language));
                    }
                    if (!string.IsNullOrEmpty(mediaTrack.Description))
                    {
                        item.SetNamedValue("title", JsonValue.CreateStringValue(mediaTrack.Description));
                    }
                    var codec = FourCcToString(mediaTrack.Codec);
                    if (codec != null)
                    {
                        item.SetNamedValue("codec", JsonValue.CreateStringValue(codec));
                    }
                    break;
                }
                array.Add(item);
            }
            return array;
        }

        private void OnBuffering(float cache)
        {
            var percent = (int)Math.Round(cache);
            if (percent == _lastBufferingPercent)
            {
                return;
            }
            _lastBufferingPercent = percent;
            var payload = new JsonObject();
            payload.SetNamedValue("percent", JsonValue.CreateNumberValue(percent));
            Raise("player.buffering", payload);
        }

        private void OnLengthChanged(long lengthMs)
        {
            if (_durationSent || lengthMs <= 0)
            {
                return;
            }
            _durationSent = true;
            var payload = new JsonObject();
            payload.SetNamedValue("duration", JsonValue.CreateNumberValue(lengthMs / 1000.0));
            Raise("player.duration", payload);
        }

        private void OnTimeChanged(long timeMs)
        {
            var now = DateTime.UtcNow;
            if (now - _lastTimeReport < TimeReportInterval)
            {
                return;
            }
            _lastTimeReport = now;
            var payload = new JsonObject();
            payload.SetNamedValue("time", JsonValue.CreateNumberValue(Math.Max(0, timeMs) / 1000.0));
            payload.SetNamedValue("duration", JsonValue.CreateNumberValue(Math.Max(0, Interlocked.Read(ref _lengthMs)) / 1000.0));
            Raise("player.time", payload);
        }

        private void MarkVideoReady(long seq)
        {
            if (seq != _loadSeq || _readySent)
            {
                return;
            }
            _readySent = true;
            Raise("player.ready", new JsonObject());
            VideoVisibleChanged?.Invoke(true);
        }

        private async void ScheduleReadyFallback(long seq)
        {
            await Task.Delay(ReadyFallbackDelay);
            MarkVideoReady(seq);
        }

        private void RaiseState(string state, string message)
        {
            var payload = new JsonObject();
            payload.SetNamedValue("state", JsonValue.CreateStringValue(state));
            if (message != null)
            {
                payload.SetNamedValue("message", JsonValue.CreateStringValue(message));
            }
            Raise("player.state", payload);
        }

        private void RaiseEnded(string reason, string errorMessage)
        {
            var payload = new JsonObject();
            payload.SetNamedValue("reason", JsonValue.CreateStringValue(reason));
            if (errorMessage != null)
            {
                payload.SetNamedValue("message", JsonValue.CreateStringValue(errorMessage));
            }
            Raise("player.ended", payload);
        }

        private void Raise(string type, JsonObject payload)
        {
            payload.SetNamedValue("id", _pageId != null ? JsonValue.CreateStringValue(_pageId) : JsonValue.CreateNullValue());
            EventRaised?.Invoke(type, payload);
        }

        private void QueueFromVlc(Action<long> work)
        {
            var seq = Interlocked.Read(ref _workerLoadSeq);
            Enqueue(() =>
            {
                if (seq == Interlocked.Read(ref _workerLoadSeq))
                {
                    work(seq);
                }
            });
        }

        private void PostFromVlc(Action<long> work)
        {
            var seq = Interlocked.Read(ref _workerLoadSeq);
            RunOnUi(() =>
            {
                if (seq == _loadSeq)
                {
                    work(seq);
                }
            });
        }

        private void Enqueue(Action action)
        {
            lock (_queueLock)
            {
                _queue = _queue.ContinueWith(_ =>
                {
                    try
                    {
                        action();
                    }
                    catch (Exception ex)
                    {
                        Log.Error("VLC worker", ex);
                    }
                }, TaskScheduler.Default);
            }
        }

        private void RunOnUi(Action action)
        {
            var ignored = _dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                try
                {
                    action();
                }
                catch (Exception ex)
                {
                    Log.Error("VLC UI callback", ex);
                }
            });
        }

        private static bool IsAllowedUrl(string url)
        {
            var colon = url.IndexOf(':');
            return colon > 0 && Array.IndexOf(AllowedSchemes, url.Substring(0, colon).ToLowerInvariant()) >= 0;
        }

        private static string FourCcToString(uint fourcc)
        {
            if (fourcc == 0)
            {
                return null;
            }
            var chars = new char[4];
            for (var i = 0; i < 4; i++)
            {
                chars[i] = (char)((fourcc >> (8 * i)) & 0xFF);
            }
            var text = new string(chars).Trim(' ', '\0');
            return text.Length == 0 ? null : text.ToLowerInvariant();
        }
    }
}
