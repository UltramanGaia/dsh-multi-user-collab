# dsh-multiuser-collab

[中文](README.md) | **English**

> Turn one shared DSH instance into a small team workspace: every member has an account and avatar, each Session shows who created it and who collaborates in it, and every user message carries its author.

![Two members collaborating in one Session](docs/images/en/collaboration.png)

*Two members in one Session: creator and participant avatars at the top, a different author above each user message, and the current identity in the composer.*

## Why

DSH is built around one instance and one owner. When several people share it, three things go missing:

- You cannot tell who is speaking.
- The Session list does not show who created or joined a Session.
- User messages in the transcript have no author.

This bundle adds those three things without changing how DSH grants access.

## Features

- **Account + avatar**: username, password, avatar and colour; the same account can sign in from several browsers.
- **Session ownership**: the creator is the author of the first user message; participants are the members with an attributed message in that Session.
- **Message authorship**: an avatar and username above every attributed user message.
- **Member panel**: click the avatar stack in the Session header to see creator, participants, online state, and who is typing.
- **Identity chip**: the current identity sits at the left of the composer; click it to change avatar/colour, change the password, or sign out.
- Online and typing state are presentation only and never make someone a participant.

## Screenshots

| Sign in / register | Session members |
| --- | --- |
| ![Sign in / register](docs/images/en/login.png) | ![Session members](docs/images/en/members.png) |

![Composer and identity chip](docs/images/en/composer.png)

The UI follows the DSH locale (Chinese / English). These screenshots use the English UI; the Chinese set lives in the [Chinese README](README.md).

## Install

Requirements: DSH 0.2.x and Node.js 24+ (the bundle uses the built-in `node:sqlite`). No extra npm dependencies.

1. Put this repository in any local directory.
2. Open DSH Web → **Plugins** → **Add plugin** and pick that directory.
3. After the plugin is enabled, refresh the page; the first visit shows the sign-in / register dialog.

Or insert it into the profile's `cordis.patch.yml` directly:

```yaml
- insert:
    - id: multiuser-collab
      name: '@local/dsh-multiuser-collab'
```

## Usage

1. Register on first use: username (unique, also the display name), password (at least 8 characters), avatar and colour.
2. Create or open a Session. Once you send your first message there, you become a participant of that Session.
3. The avatar stack in the Session header opens the member panel; user messages show their author.
4. The identity chip on the left of the composer edits avatar/colour, changes the password, and signs out.
5. Sign in with the same account from another browser to keep the same identity.

Participation rules:

- Opening or browsing a Session **does not** make you a participant; it only affects online and typing state.
- The creator is the author of the Session's first user message.
- Attribution is heuristic: the draft text is matched against the durable message when it is sent. If two members send identical text in one Session at almost the same moment, attribution may be wrong or missing. Messages recorded before the plugin was enabled have no author.

## Accounts and data

- Passwords are hashed with Node's built-in `scrypt` (N=16384, r=8, p=1, random 16-byte salt) and never returned by the API. Failed sign-ins are throttled per username (5 failures lock it for 60 seconds).
- A successful sign-in issues a random device token stored in the browser's `localStorage`. Signing out revokes only the current device; other devices stay signed in.
- Data lives in SQLite at `$DSH_HOME/multiuser-collab/state.sqlite` (WAL mode, file mode `0600`). Override it with `config.databaseFile`.
- Registration is open: there is no administrator or invite code. Usernames are unique, case-insensitively.
- An account is a **recognition layer, not access control**: every signed-in browser is still the owner Peer, and what it may do is still decided by the DSH access token.
- Passwords travel over the network in clear text; put DSH Web behind HTTPS before relying on them.

## Configuration

```yaml
- id: multiuser-collab
  name: '@local/dsh-multiuser-collab'
  config:
    databaseFile: /path/to/state.sqlite   # optional; defaults to $DSH_HOME/multiuser-collab/state.sqlite
```

## Development

- `index.js` — Host half: accounts and sign-in, Session participants, message attribution, the `/multiuser-collab/rpc` route.
- `store.js` — SQLite schema, loading, and transactional sync.
- `client.js` — browser half: sign-in/register, identity chip, member panel, author lines, typing state.
- `locale/{zh,en}.json` — Plugin Manager title and description.
- `cordis.patch.yml` — bundle patch that inserts the plugin row.

After changing the Host half, re-enable the row in Plugins or restart `dsh`. The Client half usually arrives through HMR; refresh the page if needed.

## Known limitations

- Attribution can be wrong when two members send identical text in one Session at the same moment.
- Messages recorded before the bundle was enabled have no author.
- There is no administrator, invite code, account deletion, or password reset; a forgotten password must be handled by editing the state database manually.
- SQLite is owned by one Host process; do not edit the database file while the plugin is running.
