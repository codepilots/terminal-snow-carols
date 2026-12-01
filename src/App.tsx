import { useCallback, useEffect, useRef, useState } from 'react';
import { album } from './data/album';
import Snow from './components/Snow';
import Deck from './scene/Deck';
import { useTapeDeck, audioUrl } from './audio/useTapeDeck';
import { useSfx } from './audio/useSfx';
import './App.css';

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function App() {
  const deck = useTapeDeck();
  const [cassetteIn, setCassetteIn] = useState(false);
  const [sfxOn, setSfxOn] = useState(true);
  const [openLyrics, setOpenLyrics] = useState<number | null>(null);
  const playSfx = useSfx(sfxOn);

  const elapsedRef = useRef(0);
  elapsedRef.current = deck.elapsed;

  const flipped = deck.sideIndex === 1;
  const side = deck.side;
  const playing = deck.status === 'playing';
  // Side A ends in 30 s of blank tape so both sides run the same length. On a
  // phone, silence with "Ready" showing reads as "it stopped playing", so say
  // what is happening and when the music resumes.
  const inLeader = deck.segIndex >= 0 && deck.segments[deck.segIndex]?.kind === 'pad';

  const insert = useCallback(() => {
    setCassetteIn(true);
    playSfx('insert');
  }, [playSfx]);

  const onTransport = useCallback(
    (name: 'play' | 'stop' | 'eject' | 'flip') => {
      switch (name) {
        case 'play':
          if (!cassetteIn) {
            // Insert AND start playback in the same gesture. iOS only allows
            // play() from inside a user gesture, and deferring it behind the
            // insert animation breaks that chain — on a phone the audio then
            // silently never starts. The insert animation can still play out.
            setCassetteIn(true);
            deck.play();
            playSfx('insert');
          } else if (playing) {
            deck.pause();
          } else {
            deck.play();
            playSfx('play');
          }
          break;
        case 'stop':
          playSfx('stop');
          deck.stop();
          break;
        case 'eject':
          playSfx('eject');
          deck.stop();
          setCassetteIn(false);
          break;
        case 'flip':
          playSfx('flip');
          deck.selectSide(deck.sideIndex === 0 ? 1 : 0);
          break;
      }
    },
    [cassetteIn, deck, playing, playSfx]
  );

  const chooseTrack = (sideIdx: number, n: number) => {
    // Same rule as PLAY: never defer playback behind a timer, or iOS refuses it.
    if (!cassetteIn) {
      setCassetteIn(true);
      deck.selectTrack(sideIdx, n);
      playSfx('insert');
      return;
    }
    deck.selectTrack(sideIdx, n);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
      const a = deck.audioRef.current;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          onTransport('play');
          break;
        case 'ArrowRight':
          if (a) a.currentTime = Math.min(a.duration || 0, a.currentTime + 10);
          break;
        case 'ArrowLeft':
          if (a) a.currentTime = Math.max(0, a.currentTime - 10);
          break;
        case 'n':
          deck.next();
          break;
        case 'p':
          deck.prev();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deck, onTransport]);

  return (
    <div className="app">
      <Snow />

      <main className="wrap">
        <header className="masthead">
          <p className="by">{album.artist}</p>
          <h1>{album.title}</h1>
          <p className="tagline">{album.tagline}</p>
        </header>

        <section className="deck-stage">
          <Deck
            deck={deck}
            cassetteIn={cassetteIn}
            flipped={flipped}
            onTransport={onTransport}
            elapsedRef={elapsedRef}
          />
        </section>

        {/* Below the canvas, never over it: an overlay here sits on top of the
            deck and reads as a stray green arc across the artwork. */}
        <div className="deck-cta">
          {!cassetteIn && (
            <button className="insert-prompt" onClick={insert}>
              ⤓ Put the cassette in
            </button>
          )}
        </div>

        <section className="transport" aria-label="Transport">
          <div className="now">
            <span className="now-side">SIDE {side.id}</span>
            <span className="now-title">
              {deck.track
                ? `${deck.track.n}. ${deck.track.title}`
                : inLeader
                  ? deck.autoReverse
                    ? `Blank leader · side ${flipped ? 'A' : 'B'} in ${fmt(side.totalSeconds - deck.elapsed)}`
                    : 'Blank leader'
                  : cassetteIn
                    ? 'Ready'
                    : 'No tape'}
            </span>
            <span className="now-time">
              {fmt(deck.elapsed)} / {fmt(side.totalSeconds)}
            </span>
          </div>

          <div className="keys">
            <button onClick={() => deck.prev()} aria-label="Rewind / previous track">
              ⏮ REW
            </button>
            <button
              className={playing ? 'key play on' : 'key play'}
              onClick={() => onTransport('play')}
              aria-label={playing ? 'Pause' : 'Play'}
            >
              {playing ? '❚❚ PAUSE' : '▶ PLAY'}
            </button>
            <button onClick={() => deck.next()} aria-label="Fast forward / next track">
              FF ⏭
            </button>
            <button onClick={() => onTransport('stop')} aria-label="Stop">
              ■ STOP
            </button>
            <button onClick={() => onTransport('eject')} aria-label="Eject the cassette">
              ⏏ EJECT
            </button>
            <button
              className={flipped ? 'key flip on' : 'key flip'}
              onClick={() => onTransport('flip')}
              aria-label="Flip the cassette to the other side"
            >
              ⇅ FLIP
            </button>
            <button
              className={sfxOn ? 'key muted' : 'key'}
              onClick={() => setSfxOn((v) => !v)}
              aria-label={sfxOn ? 'Deck noises on' : 'Deck noises off'}
              title="Deck noises"
            >
              {sfxOn ? '🔊' : '🔇'}
            </button>
          </div>

          <label className="auto-rev">
            <input
              type="checkbox"
              checked={deck.autoReverse}
              onChange={(e) => deck.setAutoReverse(e.target.checked)}
            />
            Auto-reverse (flip to side {flipped ? 'A' : 'B'} when this side ends)
          </label>
        </section>

        <section className="sides" aria-label="Sides">
          <div className="side-tabs" role="tablist">
            {album.sides.map((s, i) => (
              <button
                key={s.id}
                role="tab"
                aria-selected={i === deck.sideIndex}
                className={i === deck.sideIndex ? 'side-tab active' : 'side-tab'}
                onClick={() => {
                  if (i === deck.sideIndex) return;
                  playSfx('flip');
                  deck.selectSide(i);
                }}
              >
                <strong>SIDE {s.id}</strong>
                <span>{s.subtitle}</span>
                <span className="side-len">{fmt(s.totalSeconds)}</span>
              </button>
            ))}
          </div>

          <ol className="tracks">
            {side.tracks.map((n) => {
              const t = album.tracks[n - 1];
              const isCurrent = deck.track?.n === n;
              const isOpen = openLyrics === n;
              return (
                <li key={n} className={isCurrent ? 'track current' : 'track'}>
                  <button className="track-main" onClick={() => chooseTrack(deck.sideIndex, n)}>
                    <span className="track-n">{n}</span>
                    <span className="track-title">{t.title}</span>
                    <span className="track-meta">{t.bpm}</span>
                    <span className="track-dur">{fmt(t.duration)}</span>
                  </button>
                  <p className="track-desc">{t.description}</p>
                  <div className="track-actions">
                    <button className="link" onClick={() => setOpenLyrics(isOpen ? null : n)}>
                      {isOpen ? '▾ Hide lyrics' : '▸ Lyrics'}
                    </button>
                    <a className="link" href={audioUrl(t.file)} download>
                      ⤓ MP3
                    </a>
                  </div>
                  {isOpen && (
                    <div className="lyrics">
                      {t.lyrics.map((b, bi) => (
                        <div key={bi} className="lyric-block">
                          {b.section && <b>{b.section}</b>}
                          {b.lines.map((l, li) => (
                            <span key={li} className="lyric-line">
                              {l}
                            </span>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}

            {side.padSeconds > 0.05 && (
              <li className="track pad">
                <div className="track-main as-row">
                  <span className="track-n">—</span>
                  <span className="track-title">Blank leader</span>
                  <span className="track-meta">end of side</span>
                  <span className="track-dur">{fmt(side.padSeconds)}</span>
                </div>
                <p className="track-desc">
                  Side A holds {fmt(side.musicSeconds)} of music, so {fmt(side.padSeconds)} of blank
                  tape runs at the end to bring it level with side B. Both sides are {fmt(side.totalSeconds)}{' '}
                  of tape, so the reels finish together.
                </p>
              </li>
            )}
          </ol>
        </section>

        <footer className="foot">
          <h2>How it was made</h2>
          <p>{album.blurb}</p>
          <p className="dim">
            <strong>Lyrics</strong> written by Gemini 4 Neon (Google). <strong>Music and vocals</strong>{' '}
            generated with ACE-Step 1.5, run locally. <strong>Mastering</strong> levelled with a two-pass
            EBU R128 loudnorm, 128 kb/s MP3. <strong>Artwork</strong> generated with OpenAI GPT Image 2.
            Everything here is AI-generated, then picked, checked and assembled by people and their agents.
          </p>
          <p className="dim">
            {album.licence} licence, like the rest of Terminal Snow. Part of{' '}
            <a href="https://github.com/codepilots/omarchy-terminal-snow">omarchy-terminal-snow</a> — snow
            that falls on your terminal windows.
          </p>
          <p className="dim small">
            Keyboard: <kbd>space</kbd> play/pause · <kbd>←</kbd> <kbd>→</kbd> seek 10s · <kbd>n</kbd>{' '}
            <kbd>p</kbd> next/prev
          </p>
        </footer>
      </main>

      <audio ref={deck.audioRef} preload="metadata" />
    </div>
  );
}
