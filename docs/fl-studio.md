# Dragging sounds into FL Studio

A drag hands over the original file from its own folder. A loop with a known BPM is copied first, and the copy is dragged. It gets the tempo and key under "My project", and carries its tempo inside, so FL Studio fits it to the project too. The **Original** button always gives the original.

The copies stay in "Matched by Klank", inside the folder for copied collections. Klank never deletes them, so a saved project can find both kinds of files again.

## Checked automatically

Each build of the Windows app drags sounds out with real mouse input and compares the path that lands on a plain Windows drop target. FL Studio is not on that machine.

| Case | Result |
|---|---|
| WAV, FLAC, MP3, OGG and AIFF | Original path lands |
| Names with accents, Cyrillic and Japanese | Original path lands |
| Path of 259 characters | Original path lands |
| Two files from different folders in one drag | Both original paths land, in order |
| Path over 259 characters | Not imported, and the import says why |
| Esc during a drag, then a new drag | Cancelled, and the next one works |

259 characters is the limit in Windows unless a setting allows more, and many programs keep to it either way.

The open report of rare Windows drags that never end (https://github.com/crabnebula-dev/drag-rs/issues/94) was about version 2.1.1 of the drag plugin. The app uses 2.2.0. No drag has hung in these checks, but they are too few to rule out something rare.

## Tested in FL Studio 2026.2

Task 0.1 dropped a WAV on the channel rack, the playlist and a sampler channel, and reopened a saved project. FLAC, MP3, long paths, names in other alphabets and several files in one drag have not been tried yet. They are part of the test at the end of Phase 6.

On 2026-12-26, the owner dropped two WAV files of the same 120 BPM loop in a faster project. The one that carried its tempo went faster, and the other stayed as it was. FL Studio does this while "Read sample tempo information" is on in its general settings, which it was already.
