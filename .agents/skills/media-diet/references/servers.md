# Reaching Plex and Jellyfin

This repo is public. Server names, URLs and keys go only into the environment of the one command that needs them, never into a file, a commit, a test or your reply. Both servers are read-only to you: you only call their history and library endpoints.

The user's dotfiles (`~/.config/dotfiles`) describe the fleet: `docs/jellyfin.md` and the host configs under `nix/hosts/` name the host that runs each service and its tailnet address, and `secrets/fnox.toml` holds the keys. Read them to find each value; when a lookup fails, ask the user rather than guessing a host.

## Jellyfin

- **Key:** `fnox get BAZARR_JELLYFIN_API_KEY -c secrets/fnox.toml`, run from the dotfiles folder. The stored value is base64: decode it (`| base64 -d | tr -d '\n'`) before use.
- **Header:** Jellyfin wants `Authorization: MediaBrowser Token="<key>"`. `X-Emby-Token` answers 401 on this server. `scripts/watched.mjs` already sends the right one.
- **TLS:** the server's certificate chains to the system store, which Node does not read by default. Set `NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt` on the command.
- **History:** its activity log starts on 2026-09-17, so anything earlier comes from Plex or from the user.

## Plex

- **Token:** the `PlexOnlineToken` attribute of `Plex Media Server/Preferences.xml` in the Plex config folder on its host. Only the service account can read it, so read it over ssh with `sudo -u <service user> cat '<path>'` and extract the attribute in the same pipeline, so the token reaches only the next command.
- **History:** `/status/sessions/history/all`. It ignores a `type` filter, so the script sorts movies from episodes itself. Account 1 is the owner, the user; other accounts are family and don't count.
- **2025-03-10** is the day the library was bulk-imported, and every play stamped that day is unknown, not real. The script treats it so; a season whose only dates are that day stays undated.

## Running the sync

```sh
PLEX_URL=… PLEX_TOKEN="$(…)" JELLYFIN_URL=… JELLYFIN_TOKEN="$(…)" \
NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
node scripts/watched.mjs --dry-run
```

Each `…` is the lookup above, substituted on the command line so no value is echoed or saved. If a server is down or unreachable, leave its variables out; the script syncs what it can.
