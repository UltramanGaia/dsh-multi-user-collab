# dsh-multiuser-collab

[中文](README.md) | **English**

> Turn one shared DSH instance into a small team workspace: every member has an account and avatar, and the account is also a second key into the instance while the DSH access token keeps working. Each Session shows who created it and who collaborates in it, and every user message carries its author.

![Two members collaborating in one Session](docs/images/en/collaboration.png)

*Two members in one Session: creator and participant avatars at the top, a different author above each user message, and the current identity in the composer.*

## Why

DSH is built around one instance and one owner, and the only way in is the access token printed at startup. When several people share it, four things go missing:

- One token is one key: whoever receives it gets full owner access, and taking it back means restarting the process.
- You cannot tell who is speaking.
- The Session list does not show who created or joined a Session.
- User messages in the transcript have no author.

This bundle adds the last three, plus a **team account with invites** as a second credential next to the token.

## Two ways in

| Credential | Who uses it | How | State |
| --- | --- | --- | --- |
| Access token | Operator, break-glass, API clients | Open the `/?token=…` URL from the startup log | Unchanged; `/connect` and QR pairing keep working |
| Account and password | Team members | Open `/` and register, then sign in | New; HttpOnly cookie, revocable per browser |

When a browser holds both, **the token wins**; the account only decides who you are. Signing out expires the account cookie and the launch-token cookies of that browser; the token itself stays valid until the Host restarts.

## Features

- **Two credentials**: accounts and the access token both admit a browser to the same instance.
- **Registration**: open by default (`registration: open`), so anyone who can reach the port can create an account and sign in; it can be switched to invite-only.
- **Account + avatar**: username, password, avatar and colour; the same account can sign in from several browsers.
- **Session ownership**: the creator is the author of the first user message; participants are the members with an attributed message in that Session.
- **Message authorship**: an avatar and username above every attributed user message.
- **Member panel**: click the avatar stack in the Session header to see creator, participants, online state, and who is typing.
- **Member directory**: the People entry at the sidebar foot lists everyone with their online state and how many Sessions they created or joined; expand a member to see Session titles and open one.
- **Filter the Session list by person**: pick “Only sessions they created / they joined” in the directory and the left list narrows to that person; the sidebar entry turns into their name with a dot, and reopening it clears the filter.
- **Identity chip**: the current identity sits at the left of the composer; click it to change avatar/colour, change the password, create an invite, or sign out.
- Online and typing state are presentation only and never make someone a participant.

## Screenshots

| Account entry (register tab) | Dark theme |
| --- | --- |
| ![Account entry](docs/images/en/account-page.png) | ![Dark theme](docs/images/zh/account-page-dark.png) |

| Member directory | Filtered sidebar |
| --- | --- |
| ![Member directory](docs/images/zh/member-directory.png) | ![Filtered sidebar](docs/images/zh/member-filter.png) |

| Token entry | Session members |
| --- | --- |
| ![Token entry](docs/images/zh/account-token.png) | ![Session members](docs/images/en/members.png) |

![Sign-in / register dialog and identity chip](docs/images/en/login.png)

*A browser without any credential lands on the account entry: sign-in and registration are two tabs of one card, and the token / QR entry sits in a disclosure below. A browser admitted by the token instead sees the in-app sign-in dialog that binds a collaboration account.*

The UI follows the DSH locale (Chinese / English). These screenshots use the English UI; the Chinese set lives in the [Chinese README](README.md).

## Install

Requirements: DSH 0.2.x and Node.js 24+ (the bundle uses the built-in `node:sqlite`). No extra npm dependencies.

1. Put this repository in any local directory.
2. Open DSH Web → **Plugins** → **Add plugin** and pick that directory.
3. Restart `dsh` so the Host half reloads.
4. Open the instance and pick the **Register** tab; a username and a password are enough.

Or insert it into the profile's `cordis.patch.yml` directly:

```yaml
- insert:
    - id: multiuser-collab
      name: '@local/dsh-multiuser-collab'
```

## Usage

1. **Register**: open the instance → **Register**, then choose a username (2–32 characters, also the display name) and a password (at least 8 characters). No invite code is needed by default, and registering signs you in.
2. **Switch to invite-only (optional)**: set `registration: invite` to require the setup code printed at startup for the first account and a single-use invite (valid for 7 days, created from the identity chip) for later ones.
3. **Enter with the token**: the `/?token=…` URL from the startup log still works. That browser needs no account, but the bundle invites it to sign in so its messages carry an author.
4. Create or open a Session. Once you send your first message there, you become a participant of that Session.
5. The avatar stack in the Session header opens the member panel; user messages show their author.
6. Signing out expires the account cookie and the token cookie of that browser and returns to the account entry.

Participation rules:

- Opening or browsing a Session **does not** make you a participant; it only affects online and typing state.
- The creator is the author of the Session's first user message.
- Attribution is heuristic: the draft text is matched against the durable message when it is sent. If two members send identical text in one Session at almost the same moment, attribution may be wrong or missing. Messages recorded before the plugin was enabled have no author.

## Accounts and data

- Passwords are hashed with Node's built-in `scrypt` (N=16384, r=8, p=1, random 16-byte salt) and never returned by the API. Failed sign-ins are throttled per username (5 failures lock it for 60 seconds) and per source address.
- The browser only receives an `HttpOnly; SameSite=Lax` `dsh-collab-session` cookie; the Host stores just its SHA-256, valid for 30 days by default (`config.sessionMaxAgeDays`), with `Secure` added under TLS.
- Invite codes exist only under `registration: invite`: single-use, valid for 7 days, pruned once used or expired, at most 200 kept.
- Data lives in SQLite at `$DSH_HOME/multiuser-collab/state.sqlite` (WAL mode, file mode `0600`), in the `users`, `logins`, `invites`, `sessions`, `participants`, and `messages` tables. Override it with `config.databaseFile`.
- **Registration is open by default**: anyone who can reach the port can create an account and receive owner access. That trade-off is deliberate — accounts here are admission and recognition, not a permission tier, so the real boundary is the network surface (bind address, firewall, authenticating proxy). Set `registration: invite` to tighten it.
- An account is **admission plus recognition, not access control**: every signed-in browser is still the owner Peer, and account roles do not exist.
- Passwords travel over the network in clear text; put DSH Web behind HTTPS before relying on them.

## Configuration

```yaml
- id: multiuser-collab
  name: '@local/dsh-multiuser-collab'
  config:
    databaseFile: /path/to/state.sqlite   # optional; defaults to $DSH_HOME/multiuser-collab/state.sqlite
    sessionMaxAgeDays: 30                 # optional; account cookie lifetime
    registration: open                    # open (default) | invite
    setupCode: 'ABCD-EFGH'                # optional; fixed setup code in invite mode
```

## Development

- `index.js` — Host half: account provider and gate, invites, Session participants, message attribution, the `/multiuser-collab/rpc` route.
- `login-page.js` — anonymous account page: sign in, register, token entry; self-contained HTML/CSS/JS, bilingual.
- `store.js` — SQLite schema, loading, and transactional sync.
- `client.js` — browser half: sign-in/register dialog, identity chip, member panel, author lines, typing state.
- `locale/{zh,en}.json` — Plugin Manager title and description.
- `cordis.patch.yml` — bundle patch that inserts the plugin row.

After changing the Host half, re-enable the row in Plugins or restart `dsh`. The Client half usually arrives through HMR; refresh the page if needed.

## Known limitations

- There is no UI for account deletion, renaming, or password reset; a forgotten password must be handled by editing the state database manually.
- Open registration means whoever can reach the port can get in; accounts grant no different permissions.
- The access token cannot be revoked while the Host process lives; signing out only clears browser cookies, and a leaked token is contained only by restarting.
- With both credentials present the token wins, so “sign out of the account” is not the same as losing the token entry; the sign-out button expires the token cookie as well.
- An account is not a permission: every signed-in member is still the owner.
- Browsers share cookies per hostname across ports, so several DSH instances on one hostname see each other's cookie names; each Host only accepts its own sessions, but stale cookies may need clearing.
- Upgrading from v0.4 drops the old device tokens, so every browser signs in once more (accounts, passwords, and attribution are kept).
- The person filter covers only **attributed** Sessions: a Session with no attributed message (including a Session someone just created and has not written in) is hidden while a filter is active.
- Filtering is a client-side view: it hides list rows; it changes neither the Session nor any permission.
- Attribution can be wrong when two members send identical text in one Session at the same moment.
- SQLite is owned by one Host process; do not edit the database file while the plugin is running.
