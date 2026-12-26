set dotenv-load
# PowerShell blocks npm's script on a default Windows install, so use cmd.
set windows-shell := ["cmd.exe", "/c"]

# List the commands
default:
    @just --list

# Install everything the project needs
setup: setup-backend setup-frontend

# Start the app at http://127.0.0.1:5173
[parallel]
dev: dev-backend dev-frontend

# Run every check that CI runs
check: check-backend check-frontend

# Fix formatting and simple lint problems
[working-directory: 'backend']
format: format-frontend
    uv run ruff check --fix
    uv run ruff format

# Time the API against 80,000 made-up sounds, without touching the real library
[working-directory: 'backend']
bench *arguments:
    uv run python -m tools.bench {{ arguments }}

# Update the frontend's API types after changing the backend's API
types: export-openapi
    cd frontend && npm run types

[private]
[working-directory: 'backend']
export-openapi:
    uv run python -m tools.export_openapi

# Build the Windows app in dist/Klank. Needs Windows, Rust and PowerShell 7.
[windows]
package:
    pwsh -File tools/package_windows.ps1

# Build the installer from the app that `just package` made
[windows]
installer:
    pwsh -File tools/package_installer.ps1

[working-directory: 'backend']
setup-backend:
    uv sync --locked

[working-directory: 'frontend']
setup-frontend:
    npm ci

[private]
[working-directory: 'backend']
dev-backend:
    uv run --group models uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

[private]
[working-directory: 'frontend']
dev-frontend:
    npm run dev

[working-directory: 'backend']
check-backend:
    uv run ruff check
    uv run ruff format --check
    uv run mypy
    uv run pytest --cov=app --cov-report=term-missing

[working-directory: 'frontend']
check-frontend:
    npm run lint
    npm run format:check
    npm run types:check
    npm run typecheck
    npm test
    npm run build

# Test the real AI model. Downloads 620 MB into the data folder the first time
[working-directory: 'backend']
test-local:
    uv run --group models pytest -m local

# Work out what the words in backend/app/search/known_words.txt sound like, after changing that list
[working-directory: 'backend']
describe-words:
    uv run --group models python -m tools.describe_words

# Score the automatic tags on 549 labeled sounds. Downloads about 1 GB into the data folder once
[working-directory: 'backend']
eval *arguments:
    uv run --group models python -m tools.score_tags {{ arguments }}

[private]
[working-directory: 'frontend']
format-frontend:
    npm run format
