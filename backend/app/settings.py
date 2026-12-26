import os
import sys
from pathlib import Path

DEFAULT_DATA_DIR = Path(__file__).parents[2] / "data"


def data_dir() -> Path:
    configured = os.environ.get("SAMPLE_LIBRARY_DATA_DIR")
    return Path(configured) if configured else DEFAULT_DATA_DIR


def database_path() -> Path:
    return data_dir() / "library.db"


def model_dir() -> Path:
    return data_dir() / "models"


def preview_cache_dir() -> Path:
    return data_dir() / "previews"


def analysis_enabled() -> bool:
    """Off in automatic checks, because analysis downloads a large AI model first."""
    return os.environ.get("SAMPLE_LIBRARY_ANALYSIS") != "off"


def shared_library_address() -> str:
    """Leads to the newest release. Only trials and automatic checks use another address."""
    return os.environ.get("SAMPLE_LIBRARY_SHARED_ADDRESS") or (
        "https://github.com/klank-sounds/sounds/releases/latest/download/library.json"
    )


def shared_originals_dir() -> Path:
    """Outside the app's own folder, because removing the app must not break songs."""
    configured = os.environ.get("SAMPLE_LIBRARY_ORIGINALS_DIR")
    return (Path(configured) if configured else music_dir()) / "Klank"


def music_dir() -> Path:
    if sys.platform == "win32":
        import winreg

        # It can be in another place, such as OneDrive or another drive.
        try:
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
            ) as key:
                folder, _ = winreg.QueryValueEx(key, "My Music")
            return Path(winreg.ExpandEnvironmentStrings(folder))
        except OSError:
            pass  # Every account has the usual folder.
    return Path.home() / "Music"
