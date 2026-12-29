# Telar

**English** · [Español](README.es.md)

**[Website](https://manuelllorens.github.io/Telar/)** · [Download](https://github.com/ManuelLlorens/Telar/releases/latest) · [Report a bug](https://github.com/ManuelLlorens/Telar/issues)

A desktop session manager for [Claude Code](https://code.claude.com): every session in the sidebar, each one in its own terminal.

> **This is a project *vibe coded* with Claude.** The code, the tests and the documentation were written by
> Claude (through Claude Code) following its author's instructions, without a line-by-line code review.
> Keep that in mind before using it. Telar is not an Anthropic product and is not affiliated with Anthropic.

![A session in Telar, with its plan and files](docs/img/en-session.png)

## Install

You need [Claude Code](https://code.claude.com/docs/en/setup) installed and signed in (`claude` on your `PATH`), and Git.
Download Telar from [Releases](https://github.com/ManuelLlorens/Telar/releases/latest):

| System | File | Status |
|---|---|---|
| Windows 10/11, x64 or ARM64 | `…-setup.exe` | Tested on Windows 11 ARM64 |
| Linux, x64 | `.AppImage` or `.deb` | Experimental |
| macOS | — | No installers for now ([build it yourself](CONTRIBUTING.md)) |

The builds are **not code signed**:

- **Windows** shows a SmartScreen warning: *More info* → *Run anyway*.

Telar checks GitHub for new versions and offers to install them; updates are signed and verified before
installing. You can turn the check off in *Settings* → *System*.

## What it does

- **Sessions**: reopened on start, renamed, searched by what was said in them (all at once, or inside one: your prompts or Claude's answers); when you create one you pick the
  model, the permissions and, in repositories, a *worktree* of its own. Favorite projects, archive and clean-up.
- **Terminals and timeline**: a system terminal in any project folder, next to your sessions, and a timeline
  of when each project's sessions worked and what they spent.
- **Plans**: the task list of every active session, without looking at the terminal.
- **Details**: where each session was, its images, files, links and diffs; comment on diff lines and send them to Claude.
- **Quick answers** to Claude's questions, **quick questions** with `/btw`, rewind, and Remote Control for your phone.
- **Status** of each session: working or waiting for you, context used, permission mode, Git branch, background
  commands and development servers, with notifications and a tray icon.
- **Usage** of your plan and by project.
- **Timeline** of each project: when every session worked or waited for you, its subagents and background
  commands, the model and effort it was using, tokens and commits.
- **Configure Claude**, for all projects or for one: `CLAUDE.md`, memory, permissions, skills and plugins, hooks,
  subagents, and MCP servers and connectors.
- **Looks**: dark and light themes for the app and the terminal, following the system if you want; an optional
  chat view of the conversation. Interface in English and Spanish.
- **System**: keep running in the tray, open at login, don't sleep while there is work.

## Screenshots

**All the plans at once.** The task list of every active session, without looking at its terminal.

![All the plans at once](docs/img/en-plans.png)

**Know where your usage goes.** Tokens by project over the last 7 or 30 days.

![Know where your usage goes](docs/img/en-usage.png)

**Make it yours.** Dark and light themes for the app and the terminal. English and Spanish.

![Make it yours](docs/img/en-settings.png)

**Keyboard first.** Shortcuts for everything you do often.

![Keyboard first](docs/img/en-home.png)

## Privacy

Telar reads what Claude Code keeps on your computer (`~/.claude`) and sends none of it anywhere. It does not read
your credentials. Its only network connections are:

- the update check against GitHub;
- a connection test to `api.anthropic.com` (no data sent) to warn you when you are offline;
- the optional third-party mods (pets, `claude-skins`), downloaded from their GitHub repositories at a pinned,
  reviewed commit only when you choose them. They run inside Claude Code with your permissions.

The sessions themselves are Claude Code, with its own network use and terms.

## Build from source

Requirements: Node 22+, Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```sh
npm install
npm run tauri dev      # development
npm run prueba         # development, alongside an installed Telar
npm run tauri build    # installers in src-tauri/target/release/bundle
```

Telar reads Claude Code's files in `~/.claude`, an internal format that can change between versions.
See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Third-party software: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). "Claude" and "Claude Code"
are trademarks of Anthropic.
