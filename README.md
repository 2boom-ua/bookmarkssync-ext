<div align="center">  
    <img src="https://github.com/2boom-ua/bookmarkssync-ext/blob/main/icons/icon128.png?raw=true" alt="" width="128" height="128">
</div>

# Bookmarks Sync — Browser Extension

Manifest V3 extension for Chrome and Edge. Keeps bookmarks in sync with a
self-hosted [Bookmarks Sync server](https://github.com/2boom-ua/bookmarkssync).

---

## Requirements

- Google Chrome 88+ or Microsoft Edge 88+ (Manifest V3 support).
- A running Bookmarks Sync server (see the server README).

---

## Installation

The extension is not published to the Chrome Web Store or Edge Add-ons.
Install it manually via **Load unpacked**.

1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked**.
4. Select the `bookmarks-sync-extension` folder.
5. The extension appears in the list and its icon is added to the toolbar.

To update after files change, click the **Reload** button on the extension
card. For development, open the service worker console via the
**Inspect views: service worker** link.

---

## First-time setup

Open the extension popup by clicking its toolbar icon.

| Field | Description |
|---|---|
| **Server URL** | Full URL of the server, e.g. `https://bookmarks.example.com`. No trailing slash. |
| **Password** | The same password used to sign in to the web UI. |
| **Slot** | `Slot 1` … `Slot 8`. A slot is a server-side label, not a browser name. See the *Slots* section below. |
| **Sync every** | Interval between automatic syncs: 5m / 10m / 15m / 30m / 1h / 2h. |
| **Automatic sync** | When enabled, the extension syncs on bookmark events and on the timer. |

Click **Save**, then **Sync now** to do an initial sync.

The extension automatically reads the browser account email (via
`chrome.identity.getProfileUserInfo`) and sends it to the server as the
slot's **comment**. This email is shown in the web UI under each slot. If
the browser is not signed in, or `identity.email` is not available, the
comment is sent empty.

---

## How syncing works

1. **On bookmark changes** — `onCreated`, `onRemoved`, `onChanged`, `onMoved`
   trigger a sync after a 5-second debounce. This groups multiple rapid
   changes into one request.
2. **On timer** — a `chrome.alarms` alarm runs sync at the chosen interval.
   The alarm is recreated whenever the interval changes.
3. **Manually** — the **Sync now** button in the popup.

Each sync:

1. Reads the local bookmark tree.
2. Sends it to the server via `POST /sync`.
3. Receives `add` and `remove` lists.
4. Applies them locally (`chrome.bookmarks.create` / `chrome.bookmarks.remove`).
5. Sends `POST /sync/ack` with the `sync_id` from the server and the
   account email as `comment`.

Local changes made by the extension itself are suppressed to avoid loops.

---

## Slots

A **slot** is a server-side channel for one browser profile. The server has
eight slots: `slot1` … `slot8`. The popup shows them as **Slot 1** …
**Slot 8**.

A slot is **not** a browser name. It does not matter whether the client is
Chrome or Edge; what matters is that each client has its own slot.

### When one slot is enough

- Syncing bookmarks between **different browsers** (for example, Chrome and
  Edge) that have separate accounts and do not sync bookmarks with each
  other.
- Keeping a **backup** of bookmarks on your own server, in addition to the
  cloud sync provided by the browser.
- Keeping a **version history** and being able to roll back to a previous
  state.

In these cases one slot is enough. All clients send their state to the same
slot, and the server merges them into one canonical tree.

### When you need several slots

- Two computers with the **same Chrome account**. Chrome already syncs
  bookmarks between them, so installing the extension on both is
  unnecessary. If you still want to do it, use **different slots**, so the
  server sees them as two independent sources.
- Keeping bookmarks of different profiles (for example, *work* and *home*)
  isolated from each other, so they do not mix in the merged tree.
- Testing: you want to see how each client behaves separately.

### Why two clients must not share one slot

A slot is designed for **one client**. If two clients use the same slot:

- every `/sync` overwrites the slot snapshot with that client's tree;
- the server sees the difference between the two trees as deletions;
- bookmarks that exist on one client but not on the other are **deleted**
  from both;
- the result is chaotic add/remove cycles and lost bookmarks.

If you are about to install the extension on a second computer with the
same Chrome account, ask yourself: **why?** Chrome already syncs
bookmarks. The extension only adds value when you need cross-browser sync,
a server-side backup, or version history.

---

## Root folders

The extension maps root folders by **role**, not by title:

| Role | Chrome | Edge |
|---|---|---|
| `bookmark_bar` | Bookmarks bar | Favorites bar |
| `other` | Other bookmarks | Other favorites |
| `mobile` | Mobile bookmarks | (usually absent) |

`mobile` is a special folder created by the browser for bookmarks synced
from a mobile device. It may be missing in one or both browsers. When it is
missing:

- The extension skips `add` and `remove` items whose role is `mobile`.
- Bookmarks from other slots that live in `mobile` do not appear locally.
- The server keeps them, so slots that do have `mobile` remain in sync.

There is no way to create a `mobile` root through the extension API. It
appears only when the browser itself creates it (typically after signing in
to the browser account on a mobile device).

---

## Conflicts and force sync

The server refuses to apply deletions that look like a mass removal
(more than 50 items **and** more than 30% of the snapshot, or a completely
empty tree against a non-empty snapshot).

When this happens:

- The sync returns `409 mass_delete_blocked`.
- The popup shows a red **Force sync** button.
- Clicking it resends the tree with `force: true`.

Use this only when the local bookmarks were intentionally cleared or the
profile was reset.

---

## Authentication errors

On `401 Unauthorized`:

- The extension stops automatic syncing (`autoPaused` becomes true).
- The popup shows `Status: error` and `Error: Invalid password`.
- Update the password in the popup and click **Sync now** to resume.

On `403 password_change_required`:

- The server still uses the initial `admin` password.
- Sign in to the web UI and change it there first.
- Then update the password in the extension.

---

## Maintenance

- **Reset snapshot** is available in the web UI (Maintenance section) as
  **Reset Slot 1** … **Reset Slot 8**.
- **Rollback** to a previous version is also done from the web UI.

---

## Files

```
bookmarks-sync-extension/
├── manifest.json
├── background.js
├── popup.html
├── popup.css
├── popup.js
├── lib/
│   ├── api.js
│   ├── sync.js
│   └── tree.js
└── icons/
    ├── icon16.png
    ├── icon32.png
    ├── icon48.png
    └── icon128.png
```

- **`background.js`** — service worker. Wires bookmark events, alarms, and
  popup messages to the sync core.
- **`popup.html` / `popup.css` / `popup.js`** — settings and status UI.
- **`lib/api.js`** — HTTP client. Timeouts, headers, error handling.
- **`lib/tree.js`** — converts between `chrome.bookmarks` format and the
  server format. Handles root roles.
- **`lib/sync.js`** — the sync loop. Reads config, calls the API, applies
  changes, updates state.

---

## Settings storage

All settings are kept in `chrome.storage.local`:

| Key | Type | Description |
|---|---|---|
| `server_url` | string | Server base URL, no trailing slash. |
| `password` | string | Bearer password. |
| `slot` | string | `slot1` … `slot8`. |
| `interval_minutes` | number | 5, 10, 15, 30, 60, or 120. |
| `auto_enabled` | boolean | Whether automatic sync is on. |
| `comment` | string | Browser account email, sent as the slot comment. May be empty. |
| `bm_state` | object | Runtime state: `lastSyncAt`, `lastStatus`, `lastError`, `autoPaused`, `pendingForce`. |

To reset everything (including the password) open the service worker console
and run:

```js
chrome.storage.local.clear().then(() => chrome.runtime.reload());
```

---

## Permissions

| Permission | Why |
|---|---|
| `bookmarks` | Read and modify the bookmark tree. |
| `storage` | Save settings and runtime state. |
| `alarms` | Run periodic syncs. |
| `identity` | Access the browser profile API. |
| `identity.email` | Read the account email to send as the slot comment. |
| `host_permissions: <all_urls>` | The server URL is user-configurable, so any host may be needed. Requests are sent only to the saved server URL. |

No external services are contacted. Only the configured server receives
network requests. The email is obtained locally from the browser profile
and is sent only to your own server.

---

## Troubleshooting

**The popup shows `Status: error` with a network message.**
Check that the server is reachable from the browser and that the Server URL
is correct (no trailing slash, correct protocol).

**`Invalid password` after it worked before.**
The password was changed on the server (possibly via the web UI). Update it
in the extension.

**The slot comment is empty in the web UI.**
The browser is not signed in, or the account is an on-premises account that
does not expose an email. The extension sends an empty comment. This does
not affect syncing.

**Bookmarks appear in one browser but not the other.**
Check whether they live under the `mobile` role. See the *Root folders*
section above.

**Sync does not start automatically.**
Make sure **Automatic sync** is enabled in the popup. Also check that the
last status is not `paused` (which happens after an authentication error).

**Changes made on the server side are slow to appear.**
The extension polls the server only on events and on the timer. To see
changes immediately, click **Sync now**.

**Nothing happens after clicking Sync now.**
Open the service worker console and check for errors:

1. `chrome://extensions` or `edge://extensions`.
2. Click **service worker** next to the extension.
3. Look at the **Console** tab.

---

## Uninstall

1. `chrome://extensions` or `edge://extensions`.
2. Find the extension and click **Remove**.
3. Confirm.

Uninstalling the extension does not change bookmarks or the server state.
The server's `snapshots` table still holds the last known snapshot for each
slot; to clear it, use **Reset Slot N** in the web UI or
`POST /reset/<slot>` directly.

## License

Copyright © 2boom, 2026.
