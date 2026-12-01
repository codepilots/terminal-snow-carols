import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { album } from '../data/album';
import type { Track } from '../types';

// The MP3s ship with the site (public/album), so they are served same-origin.
// BASE_URL keeps the path correct for a GitHub Pages project site, which is
// served under /<repo>/.
export const audioUrl = (file: string) => `${import.meta.env.BASE_URL}${album.base}/${file}`;

export type DeckStatus = 'stopped' | 'playing' | 'paused';

/**
 * A side is a list of segments: its tracks, then (if the side is the shorter of
 * the two) a run of blank leader so both sides last exactly as long as each
 * other. Treating the leader as just another segment keeps the transport logic
 * uniform, and makes the padding visible on the reels.
 */
type Segment =
  | { kind: 'track'; track: Track; duration: number }
  | { kind: 'pad'; duration: number };

export interface TapeDeck {
  sideIndex: number;
  side: (typeof album.sides)[number];
  segments: Segment[];
  segIndex: number;
  status: DeckStatus;
  track: Track | null;
  trackTime: number;
  elapsed: number;
  fraction: number;
  fractionRef: React.MutableRefObject<number>;
  autoReverse: boolean;
  setAutoReverse: (v: boolean) => void;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  selectSide: (i: number) => void;
  selectTrack: (sideIdx: number, trackNumber: number) => void;
  play: () => void;
  pause: () => void;
  stop: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
}

export function useTapeDeck(): TapeDeck {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [sideIndex, setSideIndex] = useState(0);
  const [status, setStatus] = useState<DeckStatus>('stopped');
  const [segIndex, setSegIndex] = useState(-1);
  const [trackTime, setTrackTime] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [fraction, setFraction] = useState(0);
  const [autoReverse, setAutoReverse] = useState(true);

  const fractionRef = useRef(0);
  const padStartRef = useRef<number | null>(null);
  const segIndexRef = useRef(-1);
  const sideIndexRef = useRef(0);
  const statusRef = useRef<DeckStatus>('stopped');
  const autoReverseRef = useRef(true);
  // Switching sides replaces `segments` on the next render, so a load asked for
  // during a switch must wait for the new segments to exist — otherwise it loads
  // the OLD side's track and the audio silently disagrees with the UI.
  const pendingRef = useRef<{ idx: number; autoplay: boolean } | null>(null);

  segIndexRef.current = segIndex;
  sideIndexRef.current = sideIndex;
  statusRef.current = status;
  autoReverseRef.current = autoReverse;

  const side = album.sides[sideIndex];

  const segments = useMemo<Segment[]>(() => {
    const s = album.sides[sideIndex];
    const segs: Segment[] = s.tracks.map((n) => {
      const t = album.tracks[n - 1];
      return { kind: 'track' as const, track: t, duration: t.duration };
    });
    if (s.padSeconds > 0.05) segs.push({ kind: 'pad', duration: s.padSeconds });
    return segs;
  }, [sideIndex]);

  /** Seconds of side already played before segment i starts. */
  const offsetOf = useCallback(
    (i: number) => segments.slice(0, i).reduce((a, s) => a + s.duration, 0),
    [segments]
  );

  const total = useMemo(
    () => segments.reduce((a, s) => a + s.duration, 0),
    [segments]
  );

  const loadSegment = useCallback(
    (i: number, autoplay: boolean) => {
      const seg = segments[i];
      const audio = audioRef.current;
      if (!seg) return;
      padStartRef.current = null;
      setSegIndex(i);
      segIndexRef.current = i;
      if (seg.kind === 'track') {
        if (audio) {
          if (audio.dataset.track !== String(seg.track.n)) {
            audio.src = audioUrl(seg.track.file);
            audio.dataset.track = String(seg.track.n);
          }
          audio.currentTime = 0;
          if (autoplay) void audio.play().catch(() => setStatus('paused'));
        }
      } else if (autoplay) {
        // blank leader: nothing to play, but the reels keep turning
        padStartRef.current = performance.now();
      }
    },
    [segments]
  );

  const play = useCallback(() => {
    const audio = audioRef.current;
    const i = segIndexRef.current;
    if (i < 0) {
      loadSegment(0, true);
      setStatus('playing');
      return;
    }
    const seg = segments[i];
    setStatus('playing');
    if (seg?.kind === 'track') {
      void audio?.play().catch(() => setStatus('paused'));
    } else {
      padStartRef.current = performance.now();
    }
  }, [loadSegment, segments]);

  const pause = useCallback(() => {
    audioRef.current?.pause();
    padStartRef.current = null;
    setStatus('paused');
  }, []);

  const stop = useCallback(() => {
    const audio = audioRef.current;
    audio?.pause();
    padStartRef.current = null;
    pendingRef.current = null;
    setStatus('stopped');
    setSegIndex(-1);
    segIndexRef.current = -1;
    setTrackTime(0);
    setElapsed(0);
    setFraction(0);
    fractionRef.current = 0;
  }, []);

  const advance = useCallback(
    (dir: 1 | -1) => {
      const i = segIndexRef.current;
      const nextIdx = i + dir;
      if (nextIdx >= 0 && nextIdx < segments.length) {
        const wasPlaying = statusRef.current === 'playing';
        loadSegment(nextIdx, wasPlaying);
        if (!wasPlaying) setStatus('paused');
        return;
      }
      if (dir === 1) {
        // end of side: auto-reverse like a real deck, otherwise stop
        if (autoReverseRef.current) {
          const other = sideIndexRef.current === 0 ? 1 : 0;
          audioRef.current?.pause();
          pendingRef.current = { idx: 0, autoplay: true };
          setSideIndex(other);
          sideIndexRef.current = other;
          setStatus('playing');
          return;
        }
        stop();
      } else {
        loadSegment(0, statusRef.current === 'playing');
      }
    },
    [loadSegment, segments.length, stop]
  );

  // perform a load that had to wait for a new side's segments to exist
  useEffect(() => {
    const p = pendingRef.current;
    if (!p) return;
    pendingRef.current = null;
    loadSegment(p.idx, p.autoplay);
  }, [segments, loadSegment]);

  const next = useCallback(() => advance(1), [advance]);
  const prev = useCallback(() => advance(-1), [advance]);

  const selectSide = useCallback(
    (i: number) => {
      if (i === sideIndex) return;
      audioRef.current?.pause();
      pendingRef.current = null;
      setSideIndex(i);
      sideIndexRef.current = i;
      setSegIndex(-1);
      segIndexRef.current = -1;
      setStatus('stopped');
      setTrackTime(0);
      setElapsed(0);
      setFraction(0);
      fractionRef.current = 0;
    },
    [sideIndex]
  );

  const selectTrack = useCallback(
    (sideIdx: number, trackNumber: number) => {
      const targetSide = album.sides[sideIdx];
      const idxInSide = targetSide.tracks.indexOf(trackNumber);
      if (idxInSide < 0) return;
      if (sideIdx !== sideIndexRef.current) {
        pendingRef.current = { idx: idxInSide, autoplay: true };
        setSideIndex(sideIdx);
        sideIndexRef.current = sideIdx;
        setStatus('playing');
        return;
      }
      loadSegment(idxInSide, true);
      setStatus('playing');
    },
    [loadSegment]
  );

  const seek = useCallback(
    (seconds: number) => {
      const i = segIndexRef.current;
      if (i < 0) return;
      const seg = segments[i];
      const clamped = Math.max(0, Math.min(seg.duration, seconds));
      if (seg.kind === 'track') {
        if (audioRef.current) audioRef.current.currentTime = clamped;
        setTrackTime(clamped);
      } else {
        padStartRef.current = performance.now() - clamped * 1000;
      }
      const e = offsetOf(i) + clamped;
      setElapsed(e);
      const f = total ? e / total : 0;
      setFraction(f);
      fractionRef.current = f;
    },
    [offsetOf, segments, total]
  );

  // ---- audio element events --------------------------------------------
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onEnded = () => advance(1);
    audio.addEventListener('ended', onEnded);
    return () => audio.removeEventListener('ended', onEnded);
  }, [advance]);

  // ---- per-frame tape position ------------------------------------------
  useEffect(() => {
    let raf = 0;
    let lastUi = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (statusRef.current !== 'playing') return;
      const i = segIndexRef.current;
      if (i < 0) return;
      const seg = segments[i];
      if (!seg) return;

      let within = 0;
      if (seg.kind === 'track') {
        const a = audioRef.current;
        if (!a) return;
        within = a.currentTime;
      } else {
        if (padStartRef.current === null) padStartRef.current = performance.now();
        within = (performance.now() - padStartRef.current) / 1000;
        if (within >= seg.duration) {
          advance(1);
          return;
        }
      }

      const e = offsetOf(i) + within;
      const f = total ? Math.min(1, e / total) : 0;
      fractionRef.current = f;

      const now = performance.now();
      if (now - lastUi > 200) {
        lastUi = now;
        setElapsed(e);
        setFraction(f);
        if (seg.kind === 'track') setTrackTime(within);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [advance, offsetOf, segments, total]);

  const track = segIndex >= 0 && segments[segIndex]?.kind === 'track'
    ? (segments[segIndex] as Extract<Segment, { kind: 'track' }>).track
    : null;

  return {
    sideIndex,
    side,
    segments,
    segIndex,
    status,
    track,
    trackTime,
    elapsed,
    fraction,
    fractionRef,
    autoReverse,
    setAutoReverse,
    audioRef,
    selectSide,
    selectTrack,
    play,
    pause,
    stop,
    next,
    prev,
    seek,
  };
}
