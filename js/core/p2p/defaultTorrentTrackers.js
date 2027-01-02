// Android adds these to every torrent before the addon's own trackers
// (TorrentMagnet.kt, DefaultTorrentTrackers). EngineFS replaces its built-in
// tracker list whenever the app sends a peerSearch block, so the app has to
// carry them itself.
export const DEFAULT_TORRENT_TRACKERS = [
  "http://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://open.tracker.cl:1337/announce",
  "udp://tracker.qu.ax:6969/announce",
  "udp://tracker.theoks.net:6969/announce",
  "udp://tracker-udp.gbitt.info:80/announce",
  "udp://tracker.startwork.cv:1337/announce",
  "udp://tracker2.dler.org:80/announce",
  "http://tracker.dler.com:6969/announce",
  "udp://explodie.org:6969/announce",
  "udp://tracker.t-rb.org:6969/announce",
  "https://tracker.aburaya.live:443/announce",
  "https://track3r.site:443/announce",
  "https://t1.hloli.org:443/announce",
  "udp://tracker.tryhackx.org:6969/announce",
  "udp://tracker.peerfect.org:6969/announce",
  "udp://tracker.opentrackr.com:6969/announce",
  "udp://tracker.ilibr.org:6969/announce",
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://tracker.publictracker.xyz:6969/announce",
  "udp://tracker.plx.im:6969/announce",
  "udp://tracker.nyaa.vc:6969/announce",
  "udp://tracker.iperson.xyz:6969/announce",
  "udp://tracker.fnix.net:6969/announce",
  "udp://tracker.ducks.party:1984/announce"
];
