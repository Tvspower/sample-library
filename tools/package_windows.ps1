# Puts the Windows app together in "dist/Klank". Run it with `just package`.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location "$PSScriptRoot/.."

# Virus scanners often distrust programs that pack Python into their own .exe. The official, signed
# Python next to plain source files avoids that.
$pythonVersion = '3.13.11'
$app = 'dist/Klank'
$backend = "$app/backend"

if (Test-Path $app) { Remove-Item -Recurse $app }
New-Item -ItemType Directory $backend | Out-Null

Push-Location frontend
npm run build
Push-Location src-tauri
cargo build --release --locked
Pop-Location
Pop-Location
Copy-Item frontend/src-tauri/target/release/sample-library.exe "$app/Klank.exe"

$zip = Join-Path ([IO.Path]::GetTempPath()) "python-$pythonVersion.zip"
Invoke-WebRequest "https://www.python.org/ftp/python/$pythonVersion/python-$pythonVersion-embed-amd64.zip" -OutFile $zip
Write-Host "Python SHA-256: $((Get-FileHash $zip).Hash)"
Expand-Archive $zip $backend
$signature = Get-AuthenticodeSignature "$backend/python.exe"
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Python Software Foundation') {
    throw "python.exe is not signed by the Python Software Foundation: $($signature.Status)"
}

& tools/copy_visual_cpp.ps1 $backend

$requirements = Join-Path ([IO.Path]::GetTempPath()) 'sample-library-requirements.txt'
uv export --project backend --locked --no-dev --output-file $requirements --quiet
uv pip install --target "$backend/packages" --python-version 3.13 --require-hashes --requirements $requirements
# Command line starters, which the app does not use. They are unsigned .exe files.
if (Test-Path "$backend/packages/bin") { Remove-Item -Recurse "$backend/packages/bin" }
uv run --no-project --python 3.13 python -I tools/collect_licenses.py "$backend/packages" "$app/Licenses.txt"
Copy-Item -Recurse backend/app "$backend/app" -Exclude __pycache__
# The packages that listen to sounds are ten times the size of all others together. The app
# downloads them only for people who want that.
$temporary = [IO.Path]::GetTempPath()
uv export --project backend --locked --no-dev --no-hashes --output-file "$temporary/app.txt" --quiet
uv export --project backend --locked --no-dev --no-hashes --group models --output-file "$temporary/tagger.txt" --quiet
$list = "$PWD/$backend/app/analysis/tagger_packages.json"
Push-Location backend
uv run python -m tools.list_tagger_packages "$temporary/app.txt" "$temporary/tagger.txt" $list
Pop-Location
# This file is Python's whole search path, so nothing else installed on the PC is ever loaded.
Set-Content "$backend/python313._pth" 'python313.zip', '.', 'packages'

Push-Location backend
uv run python -m tools.make_test_sounds "../$app/Test Sounds"
Pop-Location

# Python prepares each file the first time it loads it, which makes the first start after every
# update slow.
# Python would prepare the files again if it compared their dates, which change on the way.
$tests = '[\\/]tests?[\\/]'
& "$backend/python.exe" -m compileall -q --invalidation-mode unchecked-hash -x $tests "$backend/app" "$backend/packages"
