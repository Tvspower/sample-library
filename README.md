<p align="center">
  <img src="docs/images/startup.gif" width="800" alt="Klank's startup screen: five colored bars moving like a level meter above the name Klank">
</p>

<p align="center">
  Klank is a free, open-source sample library for Windows. It has an online library of more than 15,000 free, tagged sounds, so you don't need any sounds of your own. You can also add your own folders, and search, preview and drag everything into your DAW (e.g. Ableton Live, Reaper, Pro Tools, FL Studio).
</p>

<p align="center">
  <a href="https://github.com/Duxlol/Klank-sample-library/releases/latest"><img src="docs/images/download.png" height="60" alt="Download for Windows"></a>
</p>

<p align="center">
  <a href="#what-it-does">What it does</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#good-to-know">Good to know</a> ·
  <a href="#changes">Changes</a> ·
  <a href="#for-developers">For developers</a>
</p>

![Klank's main window: a list of sounds from the free library with their kind, waveform, tempo and key. A drum loop is playing at the project's 120 BPM.](docs/images/main-window.png)

## What it does

- **Free library:** more than 15,000 sounds, already tagged. About 50,000 more are being added right now. You hear a small preview right away, and Klank only downloads the original when you drag the sound into your project.
- **Licenses:** every sound in the free library is CC0, public domain or CC BY. CC BY sounds need a credit, and the settings show who made each one.
- **Your own sounds:** add your folders, and Klank gives each sound a kind, such as kick, 808, pad or riser, and a tempo and key where it can find them.
- **Search:** by name, kind, key or BPM. You can also describe a sound, such as "dusty vinyl snare", and press Enter. Common words work right away, and the optional AI understands any description.
- **Find similar:** lists the sounds that are closest to the one you selected.
- **Project tempo and key:** enter or tap your BPM and pick your key, and loops play and land in your project that way. **Fits my project** hides loops that are too far from your tempo, and sounds in a key that doesn't fit.
- **Drag and drop:** drag one or several sounds from Klank into your project. Loops land as a copy that fits its tempo and key, and **Original** gives you the untouched file.
- **Kit maker:** picks a kick, snare, hi-hat and bass that go together from your own sounds and the free library, which you can play as a beat, save and drag out.
- **Favorites and collections:** a collection can be copied to a normal folder, which you can add to your DAW's browser.
- **Credits:** saves a list for a collection, with the author and license of each sound where they are known.
- **New sounds:** files you add to your folders appear in Klank after a few seconds.

## The kit maker

![The kit maker in use: playing a kit as a beat, where each sound lights up when it plays, then swapping the hi-hat](docs/images/kit-maker.gif)

**Swap** changes one sound, and **Keep** holds on to it when you ask for a new kit. A saved kit is in your collections.

## The small window

Press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> in any program to open a small window that stays on top. Press the keys again to hide it.

<p align="center">
  <img src="docs/images/small-window.gif" width="340" alt="The small window in use: searching for house, playing three loops, then picking Drums and Kick">
  &nbsp;
  <img src="docs/images/small-window-filters.png" width="340" alt="The small window with its filters open, showing only loops that fit a project at 90 BPM in A minor">
</p>

You can change the keys in the settings. They also work after you close the main window, because Klank keeps running next to the clock.

## Get started

1. Download `Klank-Setup` from the [releases page](https://github.com/Duxlol/Klank-sample-library/releases/latest) and open it. You need Windows 10 or 11, but no administrator.
2. Windows may say that it doesn't know the publisher, because Klank isn't signed with a paid certificate. Click **More info**, then **Run anyway**.
3. Click **Use Klank's free library**, choose a folder with your own sounds, or do both. Your own sounds can be WAV, AIFF, FLAC, MP3 or OGG.

The free library needs an internet connection.

Your own sounds are first sorted by their names. To also listen to them, Klank asks before it downloads an AI (740 MB, once). After that, it tags them in the background and works without the internet.

### Useful keys

| Keys | What they do |
|---|---|
| <kbd>↑</kbd> <kbd>↓</kbd> | Play the previous or next sound |
| <kbd>Space</kbd> | Play the sound again |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | Go to the search box |
| <kbd>Enter</kbd> in the search box | Search by description instead of name |
| <kbd>Esc</kbd> | Stop the sound and go back to the list |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> | Show or hide the small window |

## Good to know

- **Your files:** Klank never changes, moves, deletes or uploads your sounds. It only goes online for its free library, to download its AI and to look for updates.
- **Virus scan:** every build is scanned with Microsoft Defender, and each release lists the checksums of its files.
- **DAWs:** Klank drags normal files, so it isn't tied to one DAW. We have only tested it with FL Studio so far. If you use another one, please [report how it went](https://github.com/Duxlol/Klank-sample-library/issues).
- **Wrong tags:** in a test with 244 sounds, 82% got the right main kind from the audio alone. Clear file names help. The key is often empty, because Klank leaves it out when it isn't sure. You can correct any tag, and Klank keeps your correction.
- **Mac:** there is no Mac version.

<details>
<summary><b>Updating, moving and removing Klank</b></summary>

### Update

When there is a new version, Klank shows **Update available**, and one click installs it. To update by hand, run the newer installer. You can update in the middle of tagging, and it continues afterwards.

### Without the installer

`Klank-….zip` on the releases page is the same app. Unzip it and open `Klank.exe`.

To change to the installed app later, close Klank, run the installer, and choose the folder that has your `Klank.exe` (`Sample Library.exe` in version 0.1.0) and `data`. Your library stays, so nothing is tagged again. To have the app somewhere else, move that whole folder before you run the installer.

### From Sample Library 0.1.0

Klank was called Sample Library until version 0.1.0. An update replaces the old program and its shortcuts, and leaves your library where it is. That folder keeps its old name. If you pinned the old app to the taskbar, pin Klank again.

### Quit

Closing the main window leaves Klank running next to the clock. Right-click its icon there to quit. The settings have a switch to quit on closing instead, and one to start Klank with Windows.

### Where your library is

The database and temporary files are in a `data` folder next to the program. Before an update changes the database, Klank saves a copy there as `library.backup.db`. Each new copy replaces the last.

### Remove

Uninstall Klank in Windows' settings. Your library's database stays unless you tick **Delete the application data**. If you only unzipped the app, turn off **Start Klank with Windows** in its settings, quit it, and delete its folder. Your sounds and the folder with your copied collections stay where they are.

</details>

## Changes

[CHANGELOG.md](CHANGELOG.md) has what changed in each version. For ideas and bugs, [open an issue](https://github.com/Duxlol/Klank-sample-library/issues).

## For developers

Klank is a Python and FastAPI backend with a React interface, in a Tauri desktop app. Sounds and tags are in SQLite, and an open [CLAP model](https://huggingface.co/laion/clap-htsat-unfused) compares sounds with words and with each other.

### Run it from source

Install the tools once. On Windows, in PowerShell:

```powershell
winget install --id astral-sh.uv
winget install --id OpenJS.NodeJS.LTS
winget install --id Casey.Just
```

Open a new terminal in the project folder, then:

```shell
just setup
just dev
```

Open http://127.0.0.1:5173 and paste the path of a folder to import it. `just setup` also downloads Python if you don't have the right version. In the browser you can't drag sounds out or open the small window, because those need the Windows app.

| Command | What it does |
|---|---|
| `just check` | Runs every check. Do this before you open a pull request. |
| `just format` | Fixes formatting and simple lint problems |
| `just package` | Builds the Windows app. Also needs [Rust](https://www.rust-lang.org/tools/install) and PowerShell 7. |
| `just bench` | Times the API with 80,000 made-up sounds, without touching your library |
| `just` | Lists all commands |

To try the newest build without building it, sign in to GitHub, open the latest successful run of [Windows app](https://github.com/Duxlol/Klank-sample-library/actions/workflows/windows-app.yml), and download `klank-installer`.

### Folders and documents

| Folder | Contents |
|---|---|
| `backend/` | Python API, database and audio analysis |
| `frontend/` | React interface, with the Tauri desktop app in `src-tauri/` |
| `tools/` | The Sound Collector, and the scripts that build and check the Windows app |
| `docs/` | Decisions, sound sources and how releases are made |

- [The master plan](open_source_sample_library_master_plan.md) has the full design and the order of work.
- [docs/decisions.md](docs/decisions.md) has the decisions made along the way, and how well the tags scored.
- [docs/fl-studio.md](docs/fl-studio.md) has the drag and drop tests.
- [docs/releasing.md](docs/releasing.md) has the steps for a new version.

## License

The code is under the [MIT License](LICENSE). It does not cover sounds you import or download, which keep their own licenses.

`Licenses.txt` in the Windows app has the licenses of the free software it contains. The app also contains Microsoft's Visual C++ files, unchanged and under [Microsoft's terms](https://learn.microsoft.com/visualstudio/releases/2026/redistribution).
