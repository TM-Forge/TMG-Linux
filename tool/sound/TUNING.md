# Sound Tool tuning references

The Sound Tool synthesis engine is code-only (no SoundFont). Pitch and timbre
parameters are tuned against these references:

- **Concert pitch / equal temperament**: ISO 16:1975 sets A4 = 440 Hz; each
  MIDI note is `f = 440 * 2^((midi - 69) / 12)`.
  - <https://hyperphysics.phy-astr.gsu.edu/hbase/Music/et.html>
  - <https://wavelab.tools/blog/why-a4-is-440hz>
- **General MIDI 1 program families**: 16 families of 8 programs used to keep
  preset engines and timbre families consistent.
  - <https://midi.org/general-midi-level-1>
  - <https://midi.to/docs/general-midi>
- **Fractional-delay plucked / waveguide loops**: the Karplus-Strong, bowed and
  wind loops use fractional delay interpolation so the effective round-trip is
  exactly `sampleRate / frequency`; bowed/wind loops also compensate the phase
  delay of the loop low-pass filter. The Karplus excitation uses the pluck
  position comb.
  - <https://ccrma.stanford.edu/~jos/pasp/Extended_Karplus_Strong_Algorithm.html>
  - <http://musicweb.ucsd.edu/~trsmyth/papers/KSExtensions.pdf>
  - <https://ccrma.stanford.edu/~jos/wiki/waveguide_synthesis/concepts/differentiable-karplus-strong.html>
- **String body resonances / formants**: violin body modes cluster around
  270–460 Hz (A0/B1), viola ~220/350 Hz, cello ~300 Hz with higher body modes,
  contrabass ~70–250 Hz; orchestral wind formants follow reference tables
  (flute ~800 Hz, oboe ~1.4 kHz, English horn ~930 Hz, bassoon ~480 Hz,
  clarinet ~1.6 kHz, trumpet ~1.25 kHz, trombone ~700 Hz, tuba ~300 Hz, horn
  ~450 Hz).
  - <https://conf.uni-ruse.bg/bg/docs/cp17/6.3/6.3-9.pdf>
  - <http://www.hsc.edu.kw/student/materials/Physics/website/hyperphysics%20modified/hbase/music/orchins.html>
  - <https://synthedit-help.co.uk/category/formant-synthesis>
  - <https://euphonics.org/5-3-signature-modes-and-formants/>
- **Erhu resonator**: air/membrane resonance spans roughly the fundamental to
  4.6× the fundamental, with nasal colour around the 1–2 kHz region.
  - <https://www.jac.ac.cn/en/article/doi/10.15949/j.cnki.0371-0025.1991.01.011>
- **Chinese instrument references**:
  - Erhu standard D4–A4 fifth tuning, pipa A2–D3–E3–A3, guzheng D-major
    pentatonic layout: <https://en.wikipedia.org/wiki/Jiangnan_sizhu>,
    <https://www.evolutionseries.com/instruments/tuning/pipa/>,
    <https://www.theguzhengshop.com/blogs/news/how-to-tune-the-guzheng>
  - Dizi/xiao/suona/hulusi/sheng tone and range notes:
    <https://orientalmusic.org/traditional-chinese-instruments-flute-guide/>,
    <https://www.atlasensemble.nl/introduction/>,
    <https://arxiv.org/pdf/2609.17612v1.pdf>,
    <https://en.wikipedia.org/wiki/Jiangnan_sizhu>
- **Percussion fundamentals**: kick around 60 Hz, snare around 190 Hz, and
  low/mid/high toms around 85/125/175 Hz.
  - <https://drum-tuning.com/kick-drum-tuning-frequency>
  - <https://www.idrumtune.com/mixing-drums-know-your-drum-frequencies/>
  - <https://geratools.com/drum-tuning-frequency>

## Engine fixes from the tuning pass

- Waveguide/Karplus loops use fractional delay + loop-filter phase-delay
  compensation, keeping C3–C6 within a few cents.
- The loops read their real sustain parameters (`loopGain` / `decayAmt`) instead
  of the ADSR `decay` time; plucked and bowed notes now sustain naturally.
- The subtractive filter envelope uses the same envelope value as the amplitude
  envelope (no double advance).
- Bowed vibrato modulates the delay-line read position (~5.4 Hz) instead of
  being ignored.
- Preset gains are calibrated at C4/velocity 0.8 so every preset is audible and
  none passes the 0.95 peak target.
- The Sound Tool picker exposes a curated set of 34 main General MIDI
  instruments across the standard families plus all 11 Chinese instruments;
  `presetForProgram()` still retains the complete GM 1–120 map for legacy
  `.tmsong` files.
- General MIDI percussion programs (Agogo, Woodblock, Taiko, Melodic Tom,
  Synth Drum, Reverse Cymbal) now route through the drum engine, and recorded
  or imported clips can be dragged onto notes to play as one-shot audio layers.
