import { VideoPlayer } from "@amazon-devices/react-native-w3cmedia";
import { FileSource } from "./fileSource";
import { getShaka } from "./shaka";

export type Scaling = "fit" | "fill" | "strech";
type Headers = Record<string, string>;
type Track = { label: string; language: string; codec: string; enabled: boolean };
type Send = (session: number, message: object) => void;

const EVENTS = ["loadedmetadata", "canplay", "playing", "waiting", "pause", "ended"];
const MIME = { hls: "application/x-mpegurl", dash: "application/dash+xml" };
// The player offers three scaling modes; the zoom presets map to the closest one.
const SCALING: Record<string, Scaling> = {
  FULL_SCREEN: "fill",
  SLIGHT_ZOOM: "fill",
  CINEMA_ZOOM: "fill",
  STRETCH: "strech"
};

function adaptiveKind(url: string, mimeType: string) {
  if (/mpegurl/i.test(mimeType) || /\.m3u8(?:[?#]|$)/i.test(url)) return "hls";
  if (/dash\+xml/i.test(mimeType) || /\.mpd(?:[?#]|$)/i.test(url)) return "dash";
  return null;
}

class Session {
  video: any = null;
  file: FileSource | null = null;
  adaptive: any = null;
  closed = false;
  wantsPlay = false;
  started = false;
  seekTo: number | null = null;
  rate = 1;
  volume = 1;
  audio = -1;
  timer: any = null;

  constructor(
    readonly id: number,
    readonly url: string,
    readonly mimeType: string,
    readonly headers: Headers,
    readonly send: Send
  ) {}

  report(event: string, extra: object = {}) {
    const { video } = this;
    if (this.closed || !video) return;
    const buffered = video.buffered;
    this.send(this.id, {
      event,
      state: {
        time: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : null,
        readyState: video.readyState,
        paused: video.paused,
        ended: video.ended,
        buffered: buffered?.length ? buffered.end(buffered.length - 1) : 0,
        width: video.videoWidth,
        height: video.videoHeight,
        advancing: this.started && !video.paused && !video.seeking && video.readyState >= 3
      },
      ...extra
    });
  }

  fail(error: any) {
    console.warn("Native playback failed", String(error?.message || error?.code || error));
    this.report("error", { code: 4, message: String(error?.message || error?.code || "") });
  }

  async open(onVideo: (video: any) => void) {
    this.video = new VideoPlayer();
    (globalThis as any).gmedia = this.video;
    await this.video.initialize();
    if (this.closed) return;
    this.video.autoplay = false;
    onVideo(this.video);
    for (const name of EVENTS) {
      this.video.addEventListener(name, () => {
        if (name === "playing") this.started = true;
        // Switching codecs makes Shaka reopen the media, which comes back paused.
        if (name === "canplay" && this.wantsPlay && this.started) this.start();
        // Shaka lists the HLS audio tracks only once it can play.
        if (name === "loadedmetadata" || name === "canplay") this.reportTracks(name);
        else this.report(name);
      });
    }
    this.video.addEventListener("seeked", () => this.report("seeked", { time: this.seekTo }));
    this.video.addEventListener("error", () => {
      // Opening a file falls back to the URL before the error is final.
      if (this.started || !this.file) this.fail(this.video.error);
    });
    this.timer = setInterval(() => this.report("timeupdate"), 250);
    const kind = adaptiveKind(this.url, this.mimeType);
    if (kind) await this.openAdaptive(MIME[kind]);
    else await this.openFile(0);
    if (this.closed) return;
    this.video.playbackRate = this.rate;
    this.video.volume = this.volume;
    if (this.seekTo !== null) await this.seek(this.seekTo);
    if (this.wantsPlay) this.start();
  }

  async openAdaptive(mimeType: string) {
    const api = getShaka();
    const player = (this.adaptive = new api.Player());
    player.addEventListener("error", (event: any) => {
      if (event.detail.severity === api.util.Error.Severity.CRITICAL) this.fail(event.detail);
    });
    if (Object.keys(this.headers).length) {
      player.getNetworkingEngine().registerRequestFilter((_type: number, request: any) => {
        Object.assign(request.headers, this.headers);
      });
    }
    await player.attach(this.video);
    if (!this.closed) await player.load(this.url, null, mimeType);
  }

  async openFile(startAt: number) {
    const file = (this.file = new FileSource(this.video, this.url, this.headers));
    file.onError = (error) => this.fail(error);
    try {
      this.audio = await file.open(this.audio, startAt);
    } catch (error) {
      file.close();
      if (this.closed) return;
      if (this.started) throw error;
      // Containers or servers the reader cannot handle: let the player try the URL.
      console.warn("File reader unavailable", String((error as any)?.message || error));
      this.file = null;
      this.video.setSrcWithCustomHeaders(this.url, this.headers);
      this.video.load();
    }
  }

  tracks(): Track[] {
    if (this.file) return this.file.describeAudio(this.audio);
    const active = this.adaptive?.getAudioTracks?.() || [];
    return active.map((track: any) => ({
      label: track.label || "",
      language: track.language || "",
      codec: track.codecs || "",
      enabled: track.active
    }));
  }

  reportTracks(event = "loadedmetadata") {
    this.report(event, { tracks: this.tracks() });
  }

  // The play promise can stay pending while a live stream buffers: never wait for it.
  start() {
    Promise.resolve(this.video.play()).catch(() => {});
  }

  play() {
    this.wantsPlay = true;
    if (this.video?.readyState > 0) this.start();
  }

  pause() {
    this.wantsPlay = false;
    this.video?.pause();
  }

  async seek(time: number) {
    this.seekTo = time;
    if (!(this.video?.readyState > 0)) return;
    if (this.file) await this.file.seek(time);
    else this.video.currentTime = time;
  }

  async selectAudio(index: number) {
    if (this.adaptive) {
      const track = this.adaptive.getAudioTracks()[index];
      if (track) this.adaptive.selectAudioTrack(track);
      return;
    }
    if (!this.file?.canPlayAudio(index)) return this.reportTracks();
    const time = this.video.currentTime;
    this.file.close();
    this.audio = index;
    await this.openFile(time);
    this.video.playbackRate = this.rate;
    if (this.wantsPlay) this.start();
  }

  async close() {
    this.closed = true;
    clearInterval(this.timer);
    this.file?.close();
    const { video } = this;
    if (!video) return;
    try {
      await this.adaptive?.destroy();
    } finally {
      await video.deinitialize();
    }
  }
}

// Vega shares one hardware decoder, so a session opens after the last one closed.
export class NativePlayer {
  session: Session | null = null;
  queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly send: Send,
    readonly onVideo: (video: any) => void,
    readonly onScaling: (scaling: Scaling) => void
  ) {}

  run(session: Session, task: () => Promise<unknown>) {
    this.queue = this.queue
      .then(() => (session.closed ? undefined : task()))
      .catch((error) => {
        if (!session.closed) session.fail(error);
      });
  }

  close() {
    const session = this.session;
    if (!session) return;
    this.session = null;
    session.closed = true;
    this.onVideo(null);
    this.queue = this.queue
      .then(() => session.close())
      .catch((error) => console.warn("Native player release failed", String(error)));
  }

  handle(message: any) {
    if (message.op === "open") {
      this.close();
      if (!/^https?:\/\//i.test(message.url)) return;
      const session = new Session(
        message.session,
        message.url,
        message.mimeType,
        message.headers || {},
        this.send
      );
      session.rate = message.rate;
      this.session = session;
      this.onScaling("fit");
      this.run(session, () => session.open(this.onVideo));
      return;
    }
    const session = this.session;
    if (!session || session.id !== message.session) return;
    switch (message.op) {
      case "play":
        return session.play();
      case "pause":
        return session.pause();
      case "seek":
        return this.run(session, () => session.seek(message.time));
      case "audio":
        return this.run(session, () => session.selectAudio(message.index));
      case "aspect":
        return this.onScaling(SCALING[message.mode] || "fit");
      case "rate":
        session.rate = message.rate;
        if (session.video) session.video.playbackRate = message.rate;
        return;
      case "volume":
        session.volume = message.volume;
        if (session.video) session.video.volume = message.volume;
        return;
      case "close":
        return this.close();
    }
  }
}
