# Puts the Windows program together in "dist/Sound Collector".
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location $PSScriptRoot

# Virus scanners often distrust programs that pack Python into their own .exe. The official, signed
# Python next to plain source files avoids that.
$pythonVersion = '3.13.11'
$folder = 'dist/Sound Collector'
$program = "$folder/program"

if (Test-Path $folder) { Remove-Item -Recurse $folder }
New-Item -ItemType Directory "$program/app" | Out-Null

$zip = Join-Path ([IO.Path]::GetTempPath()) "python-$pythonVersion.zip"
Invoke-WebRequest "https://www.python.org/ftp/python/$pythonVersion/python-$pythonVersion-embed-amd64.zip" -OutFile $zip
Expand-Archive $zip $program
$signature = Get-AuthenticodeSignature "$program/python.exe"
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Python Software Foundation') {
    throw "python.exe is not signed by the Python Software Foundation: $($signature.Status)"
}
& ../copy_visual_cpp.ps1 $program

$requirements = Join-Path ([IO.Path]::GetTempPath()) 'sound-collector-requirements.txt'
uv export --locked --no-dev --output-file $requirements --quiet
uv pip install --target "$program/packages" --python-version 3.13 --require-hashes --requirements $requirements
# Command line starters, which the program does not use. They are unsigned .exe files.
if (Test-Path "$program/packages/bin") { Remove-Item -Recurse "$program/packages/bin" }
Copy-Item *.py "$program/app"
# Klank's own import and analysis, which find the tags.
Copy-Item -Recurse ../../backend/app "$program/app/app" -Exclude __pycache__
# This file is Python's whole search path, so nothing else installed on the PC is ever loaded.
Set-Content "$program/python313._pth" 'python313.zip', '.', 'app', 'packages'
Copy-Item 'Sound Collector.bat', 'Upload Sounds.bat' $folder
