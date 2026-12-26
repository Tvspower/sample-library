import pytest

from tools.list_tagger_packages import wheels, windows_packages

LOCKFILE = """
[[package]]
name = "fast"
wheels = [
    { url = "https://files.example/a/fast-1.0-py3-none-any.whl", size = 1, hash = "sha256:aa" },
    { url = "https://files.example/b/fast-1.0-cp313-cp313-win_amd64.whl", size = 2, hash = "sha256:bb" },
    { url = "https://files.example/c/fast-1.0-cp313-cp313-win_arm64.whl", size = 3, hash = "sha256:cc" },
    { url = "https://files.example/d/fast-1.0-cp314-cp314-win_amd64.whl", size = 4, hash = "sha256:dd" },
]
[[package]]
name = "linux-only"
wheels = [{ url = "https://files.example/l-1.0-cp313-cp313-linux_x86_64.whl", size = 1, hash = "sha256:ee" }]
"""  # noqa: E501


def test_only_packages_for_windows_are_needed() -> None:
    requirements = """
# This file was made by uv
Fast==1.0
    # via app
colorama==0.4 ; sys_platform == 'win32'
uvloop==1 ; sys_platform != 'win32'
old==1 ; python_full_version < '3.13'
"""
    assert windows_packages(requirements) == {"fast", "colorama"}


def test_the_wheel_for_the_apps_own_python_is_picked() -> None:
    assert wheels({"fast"}, LOCKFILE) == [
        {
            "name": "fast-1.0-cp313-cp313-win_amd64.whl",
            "url": "https://files.example/b/fast-1.0-cp313-cp313-win_amd64.whl",
            "size": 2,
            "sha256": "bb",
        }
    ]


def test_a_package_that_windows_cannot_use_is_reported() -> None:
    with pytest.raises(ValueError, match="linux-only"):
        wheels({"linux-only"}, LOCKFILE)
