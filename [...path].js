const json = (data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "*",
      ...extraHeaders,
    },
  });

const QUALITY_MAP = new Map([
  ["max", "hi_res"],
  ["best", "hi_res"],
  ["hires", "hi_res"],
  ["hi_res", "hi_res"],
  ["hi-res", "hi_res"],
  ["hi_res_lossless", "hi_res"],
  ["hires_lossless", "hi_res"],
  ["lossless", "lossless"],
  ["cd", "lossless"],
  ["high", "high"],
  ["low", "low"],
  ["atmos", "atmos"],
]);

function mapQuality(input) {
  const key = String(input || "hi_res").trim().toLowerCase();
  return QUALITY_MAP.get(key) || "hi_res";
}

function cleanRoot(value) {
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("LASTWAVE_ADDON_URL must use HTTPS");
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/\/+$/, "") + "/";
  return url;
}

function upstreamUrl(root, suffix) {
  return new URL(suffix.replace(/^\/+/, ""), root);
}

async function fetchJson(url, headers = {}) {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "accept": "application/json",
      "user-agent": "LastWave-Player/1.0",
      ...headers,
    },
    signal: AbortSignal.timeout(11000),
    redirect: "follow",
  });

  const bodyText = await response.text();
  let data;
  try {
    data = bodyText ? JSON.parse(bodyText) : {};
  } catch {
    throw new Error(`LastWave returned non-JSON (HTTP ${response.status})`);
  }

  if (!response.ok) {
    const err = new Error(`LastWave request failed (HTTP ${response.status})`);
    err.status = response.status;
    err.upstream = data;
    throw err;
  }
  return data;
}

function publicError(error) {
  const status = Number.isInteger(error.status) ? error.status : 502;
  // Do not return upstream URLs, tokens, or raw request details to the client.
  return json({ error: "LastWave upstream request failed", status }, status);
}

export default async function handler(req) {
  if (req.method === "OPTIONS") return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "*",
    },
  });

  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);

  const bridgeToken = process.env.BRIDGE_TOKEN;
  const lastwaveUrl = process.env.LASTWAVE_ADDON_URL;
  if (!bridgeToken || !lastwaveUrl) {
    return json({ error: "Server configuration is incomplete" }, 503);
  }

  const parts = Array.isArray(req.query.path)
    ? req.query.path
    : String(req.query.path || "").split("/").filter(Boolean);

  // The private bridge token is in the path; the LastWave personal URL stays server-side.
  if (parts[0] !== bridgeToken) return json({ error: "Not found" }, 404);

  let root;
  try {
    root = cleanRoot(lastwaveUrl);
  } catch {
    return json({ error: "Invalid LastWave URL configuration" }, 500);
  }

  const route = parts[1] || "";
  const incoming = new URL(req.url, "https://bridge.invalid");
  const requestedQuality = incoming.searchParams.get("quality") || "hi_res";
  const quality = mapQuality(requestedQuality);
  const atmos = quality === "atmos" || incoming.searchParams.get("atmos") === "auto"
    ? "auto"
    : "none";

  try {
    if (route === "manifest.json" && parts.length === 2) {
      return json({
        id: "in.lastwave.bitchord.bridge",
        name: "LastWave Lossless (BitChord Bridge)",
        version: "1.0.0",
        resources: ["search", "stream"],
        allowDownloads: 0,
        checkValidLossless: 0,
        settings: [{
          key: "quality",
          type: "select",
          label: "Audio quality",
          default: "hi_res",
          options: [
            { label: "Best available · Hi-Res first", value: "hi_res" },
            { label: "Lossless · CD quality", value: "lossless" },
            { label: "High · lossy", value: "high" },
            { label: "Dolby Atmos", value: "atmos" }
          ]
        }]
      });
    }

    if (route === "search" && parts.length === 2) {
      const q = incoming.searchParams.get("q") || "";
      if (!q.trim()) return json({ tracks: [] });

      const target = upstreamUrl(root, "search");
      target.searchParams.set("q", q);
      target.searchParams.set("quality", quality);
      target.searchParams.set("atmos", atmos);

      const upstream = await fetchJson(target);
      const tracks = Array.isArray(upstream.tracks)
        ? upstream.tracks
        : Array.isArray(upstream.results) ? upstream.results : [];

      // Keep upstream IDs unchanged: BitChord sends the selected ID back to /stream.
      const normalized = tracks
        .filter(t => t && t.id != null && String(t.title || "").trim())
        .map(t => ({
          id: String(t.id),
          title: String(t.title),
          artist: t.artist == null ? "" : String(t.artist),
          album: t.album == null ? "" : String(t.album),
          duration: Number(t.duration) || 0,
          artworkURL: t.artworkURL || t.albumArtworkURL || t.coverUrl || t.coverURL || undefined,
          format: t.format || "",
          audioQuality: t.audioQuality || t.quality || "",
          atmos: Boolean(t.atmos),
          audioModes: Array.isArray(t.audioModes) ? t.audioModes : undefined
        }));

      return json({ tracks: normalized });
    }

    if (route === "stream" && parts.length === 3) {
      const id = parts[2];
      if (!id || id.length > 512) return json({ error: "Invalid track ID" }, 400);

      const target = upstreamUrl(root, `stream/${encodeURIComponent(id)}`);
      target.searchParams.set("quality", quality);
      target.searchParams.set("atmos", atmos);

      // LastWave's player sends this intent header; the bridge supplies it so
      // the LastWave service treats the request as a real playback stream.
      const upstream = await fetchJson(target, {
        "X-LW-Intent": "stream",
        "User-Agent": "LastWave-Player/1.0"
      });

      const stream = upstream.stream || upstream.data || upstream;
      if (!stream || !(stream.url || stream.dataUrl || stream.directUrl ||
          stream.streamUrl || stream.downloadUrl || stream.mediaUrl || stream.manifestXml)) {
        return json({ error: "LastWave returned no playable stream" }, 502);
      }

      // Pass through real technical metadata only. Never manufacture Hi-Res labels.
      return json({
        url: stream.url || stream.directUrl || stream.streamUrl ||
             stream.dataUrl || stream.downloadUrl || stream.mediaUrl || undefined,
        manifestXml: stream.manifestXml || undefined,
        format: stream.format || "",
        codec: stream.codec || "",
        container: stream.container || "",
        manifest: stream.manifest || "none",
        quality: stream.quality || stream.audioQuality || "",
        audioQuality: stream.audioQuality || undefined,
        sampleRate: stream.sampleRate || stream.sample_rate || undefined,
        bitDepth: stream.bitDepth || stream.bit_depth || undefined,
        bitrate: stream.bitrate || undefined,
        encrypted: stream.encrypted === true
      });
    }

    return json({ error: "Not found" }, 404);
  } catch (error) {
    return publicError(error);
  }
}
