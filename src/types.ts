export interface LyricBlock {
  section: string | null;
  lines: string[];
}

export interface Track {
  n: number;
  title: string;
  duration: number;
  file: string;
  art: string;
  sha256: string;
  bytes: number;
  bpm: string;
  description: string;
  caption: string;
  lyrics: LyricBlock[];
}

export interface AlbumSection {
  name: string;
  tracks: number[];
}

export interface Side {
  id: string;
  title: string;
  subtitle: string;
  tracks: number[];
  musicSeconds: number;
  padSeconds: number;
  totalSeconds: number;
}

export interface Album {
  title: string;
  artist: string;
  tagline: string;
  blurb: string;
  base: string;
  licence: string;
  made_with: string;
  sections: AlbumSection[];
  sides: Side[];
  tracks: Track[];
}
