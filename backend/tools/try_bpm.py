"""Throwaway: how often measured tempos are right, by confidence. Not for merging."""
import math
from pathlib import Path
from app.analysis.audio import load_audio
from app.analysis.rhythm import measure_rhythm
from tools.labeled_sounds import fetch_sounds, read_list
sounds = [s for s in read_list() if s.bpm]; folder = Path("data/eval"); fetch_sounds(sounds, folder)
rows = []
for s in sounds:
    try: r = measure_rhythm(load_audio(s.path_in(folder)))
    except Exception as e: print("BAD", e); continue
    ratio = r.bpm / s.bpm if r.bpm else 0
    kind = "none" if not r.bpm else "right" if abs(r.bpm - s.bpm) <= 1 else "octave" if min(abs(ratio - 2), abs(ratio - .5)) < .02 else "wrong"
    rows.append((r.bpm_confidence or 0, kind, r.sample_type)); print("ROW", s.bpm, r.bpm, round(r.bpm_confidence or 0, 2), kind)
for lo, hi in ((.6, 9), (.5, .6), (.4, .5), (.3, .4), (.01, .3), (0, .01)):
    g = [k for c, k, _ in rows if lo <= c < hi]; print("SUM", lo, hi, len(g), {k: g.count(k) for k in sorted(set(g))})
