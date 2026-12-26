# Preparing a release

1. Raise the version in `frontend/src-tauri/tauri.conf.json`. Without a new version number, nothing is released.
2. Add its section to [CHANGELOG.md](../CHANGELOG.md), from the "Patch note" lines of the merged pull requests.
3. Let the [Windows check](../.github/workflows/windows-app.yml) update from the version published before it.
4. Get that into `main`. The [Release](https://github.com/Duxlol/Klank-sample-library/actions/workflows/release.yml) workflow then starts by itself. You can also start it by hand.
5. Approve the workflow when it asks. It needs that before it uses the signing key. It makes a draft that only you can see.
6. Open the draft on the releases page and press **Publish release**. Nothing is public until then.

## The signing key

The workflow signs the installer with the secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in the GitHub environment `release`. Limit that environment to `main`, with yourself as required reviewer, and keep the secrets nowhere else on GitHub.

Keep a copy of both elsewhere, because GitHub never shows them again. The public key that belongs to it is in `tauri.conf.json`, and the app accepts no other.
