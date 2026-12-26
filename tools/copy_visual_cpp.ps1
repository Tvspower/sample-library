# Puts Microsoft's Visual C++ files next to the Python in a folder.
param([Parameter(Mandatory)][string] $folder)
$ErrorActionPreference = 'Stop'

# The AI engine needs Microsoft's Visual C++ files, which many PCs do not have. Microsoft allows
# programs to bring them along unchanged:
# https://learn.microsoft.com/visualstudio/releases/2026/redistribution
$vswhere = "${env:ProgramFiles(x86)}/Microsoft Visual Studio/Installer/vswhere.exe"
$runtime = & $vswhere -products * -find 'VC/Redist/MSVC/*/x64/Microsoft.VC*.CRT/msvcp140.dll' |
    Get-Item | Sort-Object { $_.VersionInfo.FileVersionRaw } | Select-Object -Last 1
if (-not $runtime) { throw 'Install the C++ build tools of Visual Studio, which Rust needs too' }
Write-Host "Visual C++ files: $runtime, $($runtime.VersionInfo.FileVersionRaw)"
# All of them, because Python's own copy of one can be older than the others.
Copy-Item "$($runtime.Directory)/*.dll" $folder -Force
