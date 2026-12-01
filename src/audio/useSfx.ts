import { useCallback, useEffect, useRef } from 'react';

export type SfxName = 'insert' | 'play' | 'stop' | 'eject' | 'flip';

const NAMES: SfxName[] = ['insert', 'play', 'stop', 'eject', 'flip'];

/** Mechanical deck noises. Preloaded, played on demand, never blocking. */
export function useSfx(enabled: boolean) {
  const pool = useRef<Record<string, HTMLAudioElement>>({});

  useEffect(() => {
    const base = import.meta.env.BASE_URL || '/';
    for (const n of NAMES) {
      const a = new Audio(`${base}sfx/${n}.mp3`);
      a.preload = 'auto';
      a.volume = 0.7;
      pool.current[n] = a;
    }
  }, []);

  return useCallback(
    (name: SfxName, volume = 0.7) => {
      if (!enabled) return;
      const a = pool.current[name];
      if (!a) return;
      try {
        a.currentTime = 0;
        a.volume = volume;
        void a.play().catch(() => {});
      } catch {
        /* a missing clunk must never break the transport */
      }
    },
    [enabled]
  );
}
