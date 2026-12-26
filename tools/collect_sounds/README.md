# Sound Collector

Downloads openly licensed sounds and tags them at the same time, with the same analysis as Klank.
It is the first step of Klank's shared sound library. The sources and
their terms are listed in [docs/sources.md](../../docs/sources.md).

## Use it on Windows

1. Unzip the `Sound Collector` folder on a drive with 12 GB free for the small collection, or 80 GB
   for the full one.
2. Double-click `Sound Collector.bat` in it. Windows may warn about a file from the internet. Choose
   **Run**, or **More info** and then **Run anyway**.
3. Type 1 for the small collection or 2 for the full one, then press Enter.
4. Leave the window open until it says it is finished. If anything interrupts it, start it again and
   it continues.

If Klank is installed and has the collection from an earlier version, the program finds it, keeps
the sounds where they are, and copies the tags that are finished, with the corrections you made. Your
own sounds are left out, and Klank's library is only read. Without Klank, put the `Collected Sounds`
folder from an earlier version next to `Sound Collector.bat`.

The small collection is about 5 GB, for trying out the app: a mix of effects, loops, percussion,
electric guitar and orchestral notes. To get the full one later, start the program from the same
place and choose 2. It keeps the sounds you have and adds the rest.

It creates a `Collected Sounds` folder next to that file:

| File | What it is |
|---|---|
| Folders of audio | The sounds, unchanged from the source |
| `Credits.xlsx` | Every file name with its author, license, source and a credit line to paste |
| `sounds.jsonl` | The same details for the library's importer, one sound per line |
| `_tagging` | The tags in `library.db`, and the AI model of about 620 MB that finds them |
| `finished.txt` | Which sources are done, so starting it again does not download them twice |
| `problems.txt` | Any sounds that were damaged. Only there if something went wrong |

Nothing is installed, and everything stays in that one folder. Downloaded archives are deleted as
soon as their sounds are unpacked. The tagging uses only the computing time that other programs leave
over. Afterwards you can delete everything except `Collected Sounds`.

Do not rename or move the audio before importing it, because `sounds.jsonl` points to it.

## Put the sounds on GitHub

`Upload Sounds.bat` puts the tagged sounds in https://github.com/klank-sounds/sounds, as release files that
Klank can read. It needs 4 GB of free space, and continues where it stopped if you start it again.

1. Start it and choose 1. It puts 10 previews next to their originals, to hear whether they are good
   enough.
2. Make sure that the repository has a README, because GitHub accepts no releases in an empty one.
3. Make a key at **Settings > Developer settings > Personal access tokens > Fine-grained tokens**. Choose
   `klank-sounds` as the owner, give it only that repository, and under **Contents** choose **Read and write**.
4. Start `Upload Sounds.bat` again, choose 2, and paste the key. It is not saved anywhere.

Everything first goes into a draft that only you can see, and is published once it is complete. Later
runs only upload new sounds, and always a new list.

| File on GitHub | What it is |
|---|---|
| `library.json` | What Klank reads first: where the newest list is |
| `list.db.gz` | A database with each sound's tags, credits, waveform and place in the packs |
| `originals-0001.pack` and on | The unchanged sounds, one after the other |
| `previews-0001.pack` and on | Small Ogg Vorbis versions to listen to while browsing |
| `Credits.xlsx` | The author, source and license of every sound |

## Develop

```
uv sync
uv run pytest
uv run --env-file develop.env python collect.py --set full --only percussion
pwsh package_windows.ps1
```
