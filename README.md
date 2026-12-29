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

- **Pick up where you left off.** The terminal next to where the session was, its plan, links, images, files and diffs. Comment on diff lines and send them to Claude.
- **All the plans at once.** The task list of every active session, with its status and context, without looking at its terminal.
- **The timeline of each project.** When every session worked or waited for you, with which model and effort, its subagents, background commands, tokens and commits.
- **Find what was said.** Search inside a session, in your prompts or in Claude’s answers. Copy a message, type it again or export the whole conversation to Markdown.
- **Saved prompts.** Keep the ones you repeat and type them into any session with a click.
- **Configure Claude without leaving.** For all projects or for one: CLAUDE.md, memory, permissions, skills, plugins, hooks, subagents and MCP servers. See how many tokens each plugin costs, and create a missing CLAUDE.md with /init.
- **Know where your usage goes.** Your plan limits always in sight, a notice at 80% with when they will run out, today’s share of the weekly limit, and tokens by project.
- **Make it yours.** Dark and light themes for the app and the terminal, ligatures and an optional chat view. English and Spanish.
- **Keyboard first.** Shortcuts for everything you do often, including one to bring Telar up from anywhere.
- **All your sessions.** Reopened on start, renamed, grouped by project, with favorites, archive and clean-up. Fork one to try another path without touching the original. Choose model, permissions, effort and worktree when creating one.
- **Status at a glance.** Working or waiting for you, context used, permission mode and Git branch, with notifications and a tray icon.
- **Answer without typing.** Reply to Claude’s questions with a button, ask a quick /btw, send a queued message now, rewind or change the effort. Compact or clear from the context meter.
- **Continue when the limit resets.** If the usage limit cuts a session, schedule it to carry on by itself when it renews.
- **Terminals and commands.** A system terminal in any project folder, the project’s commands on a button with their progress, and its development servers.
- **From your phone.** Remote Control to follow a session and approve permissions, and the computer stays awake while there is work.
- **Updates on its own.** Signed updates that can reopen the sessions that were working, and show what changed.

## Screenshots

### All the plans at once

The task list of every active session, with its status and context, without looking at its terminal.

![All the plans at once](docs/img/en-plans.png)

### The timeline of each project

When every session worked or waited for you, with which model and effort, its subagents, background commands, tokens and commits.

![The timeline of each project](docs/img/en-timeline.png)

### Find what was said

Search inside a session, in your prompts or in Claude’s answers. Copy a message, type it again or export the whole conversation to Markdown.

![Find what was said](docs/img/en-search.png)

### Saved prompts

Keep the ones you repeat and type them into any session with a click.

![Saved prompts](docs/img/en-prompts.png)

### Configure Claude without leaving

For all projects or for one: CLAUDE.md, memory, permissions, skills, plugins, hooks, subagents and MCP servers. See how many tokens each plugin costs, and create a missing CLAUDE.md with /init.

![Configure Claude without leaving](docs/img/en-config.png)

### Know where your usage goes

Your plan limits always in sight, a notice at 80% with when they will run out, today’s share of the weekly limit, and tokens by project.

![Know where your usage goes](docs/img/en-usage.png)

### Make it yours

Dark and light themes for the app and the terminal, ligatures and an optional chat view. English and Spanish.

![Make it yours](docs/img/en-settings.png)

### Keyboard first

Shortcuts for everything you do often, including one to bring Telar up from anywhere.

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
