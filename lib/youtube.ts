const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Extract the 11-character YouTube video ID from common YouTube URL formats
 * or a raw video ID. Returns null when invalid.
 */
export function extractVideoId(input: string): string | null {
  const candidate = input.trim();
  if (!candidate) return null;
  if (YOUTUBE_ID_RE.test(candidate)) return candidate;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  let host = parsed.hostname.toLowerCase();
  if (host.startsWith("www.")) host = host.slice(4);
  if (host.startsWith("m.")) host = host.slice(2);

  let videoId = "";
  if (host === "youtu.be") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    videoId = parts[0] ?? "";
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (parsed.pathname === "/watch") {
      videoId = parsed.searchParams.get("v") ?? "";
    } else {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && ["shorts", "embed", "live", "v"].includes(parts[0])) {
        videoId = parts[1];
      }
    }
  }

  return YOUTUBE_ID_RE.test(videoId) ? videoId : null;
}

export function normalizeYouTubeUrl(input: string): {
  videoId: string;
  canonicalUrl: string;
} | null {
  const videoId = extractVideoId(input);
  if (!videoId) return null;
  return {
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

export function getThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

export function getEmbedUrl(videoId: string, startSeconds = 0, autoplay = false): string {
  const params = new URLSearchParams({
    rel: "0",
    modestbranding: "1",
  });
  if (startSeconds > 0) params.set("start", String(Math.floor(startSeconds)));
  if (autoplay) params.set("autoplay", "1");
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
}

/**
 * Parse a timestamp like "04:32", "1:02:15", or "90s" into whole seconds.
 */
export function parseTimestampToSeconds(timestamp: string | undefined | null): number {
  if (!timestamp) return 0;
  const cleaned = timestamp.trim().replace(/^\[|\]$/g, "");
  if (/^\d+(\.\d+)?s$/i.test(cleaned)) {
    return Math.max(0, Math.floor(parseFloat(cleaned)));
  }
  const parts = cleaned.split(":").map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + Math.floor(parts[1]);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + Math.floor(parts[2]);
  return 0;
}

export function getTimestampLink(videoId: string, timestamp: string): string {
  const seconds = parseTimestampToSeconds(timestamp);
  const base = `https://www.youtube.com/watch?v=${videoId}`;
  return seconds > 0 ? `${base}&t=${seconds}s` : base;
}

export function formatOffsetParam(value: string | undefined | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?s$/i.test(trimmed)) return trimmed.toLowerCase();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return `${trimmed}s`;
  if (trimmed.includes(":")) {
    const secs = parseTimestampToSeconds(trimmed);
    return secs >= 0 ? `${secs}s` : null;
  }
  return null;
}
