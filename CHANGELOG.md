# Changelog

## 1.17.0

- The new session dialog has a checkbox to create the session as the project coordinator.

## 1.16.0

- Coordinator session: mark a session of a project with the network icon; worktree sessions opened afterwards commit without merging and end with a report, which Telar hands to the coordinator, with the branch, when it is free.

## 1.15.0

- Clicking the branch (in the status bar, the plan cards or a session’s worktree icon) copies its name.

## 1.14.0

- The conversation reader renders Markdown: lists, task lists, quotes, tables, rules, italics, strikethrough and `markdown` code blocks, which still copy their source.

## 1.13.2

- The conversation reader uses the colors of the terminal theme.

## 1.13.1

- The reader no longer distorts images with different aspect ratios: several together are laid out in columns.

## 1.13.0

- The reader also shows questions, plans and, compactly, what Claude is doing, and groups consecutive messages from the same side in one bubble.

## 1.12.0

- The reader no longer has the column with your messages.
- The conversation reader looks like a WhatsApp chat: filled bubbles with a tail, the time or date below, a field to keep chatting and images next to their message. Documents named in it open on click; right-click copies the path.

## 1.11.1

- The conversation reader uses the “Telar chat” bubbles: your messages on the right and Claude’s on the left.

## 1.11.0

- Conversation reader: the “Reader” button shows each session as a smoothly scrolling page with search, your messages as an index and copy buttons. Links open, and inline code and file names are copied on click. The conversation map jumps within it too.

## 1.10.2

- Folding a project and the collapse/expand buttons work again in the archived sessions view.

## 1.10.1

- With battery saver or reduced motion, the working indicator is now a full ring instead of a still “U”.

## 1.10.0

- Settings → Features: turn each feature on or off, with Minimal, Normal, Full and Custom profiles.

## 1.9.2

- The details panel has a close button, and the conversation map button now sits left of the status bar one.
- Session toolbar icons reordered: alerts, writing, history and settings.

## 1.9.1

- Timeline: dragging over the sessions scrolls again; pick a range by dragging over the tokens and dates strip.

## 1.9.0

- Timeline: click and drag to zoom into a date range; Shift + drag now scrolls.

## 1.8.1

- Modern Standby computers no longer sleep while sessions are running: the screen stays on for as long as it lasts, also when plugged in.

## 1.8.0

- “Shut down when done” in the sidebar: turns the computer off once every terminal has nothing running, asked or pending, after a countdown you can cancel. It applies only that time.

## 1.7.1

- Conversation map: it now scrolls to the chosen point in full screen too, looks like tiny lines of text, is more translucent and has its own button.

## 1.7.0

- Conversation map next to the terminal with your prompts and Claude’s questions; in full screen it opens the conversation there.
- Lighter when idle: Telar is told when a conversation changes and redraws only when something did.
- The “Send now” button now appears only when a message really is waiting, and goes away as soon as it is delivered.
- Battery saver (auto, on or off): checks less often and removes animations.
- Smooth scrolling in terminals, and Claude Code is asked to redraw all at once, to avoid flicker.

## 1.6.3

- On Modern Standby computers plugged in, the screen can now turn off without the computer sleeping.
- A background command that saves its output to a file now shows its contents and percentage too.

## 1.6.2

- Chat: the copy code and copy table buttons are set apart from the text and drawn in yellow.
- The “Send now” button has its icon aligned and spaced from the text.
- Favorite projects always show, even when all their sessions are archived.
- Keeping the computer awake now works on Modern Standby machines: the screen stays on meanwhile.
- A session waiting for your answer has a yellow dot with a black center, also when it ended with a question; green means it finished.

## 1.6.1

- In narrow windows the session bar buttons wrap to another line instead of overlapping the side panel.

## 1.6.0

- Fork a session: continue in a copy, leaving the original conversation as it is.
- Click the context meter to compact or clear the conversation.
- Weekly usage shows how much you can spend today and how much you have.
- Configure Claude: a button to create CLAUDE.md with /init when the project has none.

## 1.5.0

- Continue on reset: a session cut by the usage limit can be told to carry on when it renews.
- A notification at 80% of a limit, and when it will run out at the current pace.
- Saved prompts.
- Search results can be copied, typed into the session or saved as prompts; the conversation can be exported to Markdown.
- Configure Claude shows how many tokens each plugin adds to every session.

## 1.4.2

- “Send now” button at the bottom right while a message of yours is queued.

## 1.4.1

- Timeline: a thin line follows the pointer and shows the date and time.

## 1.4.0

- Search inside a session (magnifier in its top bar): your prompts, Claude's answers or both.

## 1.3.3

- Timeline: model and effort on two lines of their own under each session bar, no longer covering it.

## 1.3.2

- The bar under the session shows its model and effort, and a long path no longer squeezes them out.
- No macOS installers for now.
- Timeline: each session bar shows the model and effort it was using, and marks every change.

## 1.3.1

- Configure Claude: the sidebar button shows what applies to all projects, and each project button only what belongs to it.
- Select or deselect all skills and plugins at once.
- Turning skills and plugins off in a project only affects that project.

## 1.3.0

- Configure Claude: a panel per project for CLAUDE.md, memory, permissions, skills and plugins, how long conversations are kept, hooks and subagents, and MCP servers.
- MCP servers of every project are listed, not only those of the open session.
- Timeline: loading spinner and placeholders.
- Command progress in system terminals moves to the top bar, with its percentage.

## 1.2.1

- Timeline: chevrons on the sections below the chart.
- Timeline: sessions start collapsed.
- The text in the background commands and server buttons is vertically centred.

## 1.2.0

- Updating can reopen the sessions that were working and ask them to continue.
- Timeline: arrows show when there is more on either side, zoom controls sit next to the chart and also work from the keyboard (+, −, 0, arrows).
- Timeline: token bars keep their height while scrolling.
- Text can no longer be selected outside terminals and text fields.
- Timeline: the colour key is right under the chart.
- Timeline: chevron icon, and collapsed sessions still show their subagents and background commands on one line.
- After an update, a window lists the changes since the version you had.

- Thin, discreet scrollbar in terminals.
- Progress of commands in system terminals: a bar over the terminal, the percentage in the sidebar and the taskbar.
- Project commands: detects the engine (Node.js, Deno, PHP, Rust, Go, Python, .NET, Dart/Flutter, Make, just) and runs its commands from a button, each in its own terminal.
- Full screen button moved after Details.
- Timeline: each session can be collapsed on its own.
- Timeline: the project list has the same scrollbar as the rest of the app.

## 1.1.1

- Settings redesigned: full width, grouped sections and aligned controls.
- Sidebar header in one line: new session, search and plans.
- White text on accent buttons in light themes.
- Effort level can be chosen when creating a session.
- Ultracode on and off from the effort button.
- The update button also shows in Settings, and looks like a button.

## 1.1.0

- Project timeline: sessions, subagents, background commands, tokens (thinking included, by effort level) and commits over time.
- The timeline opens from each project, already filtered; its sessions can be collapsed.
- System terminal in any project folder (PowerShell on Windows, configurable), shown like a session.
- Full screen for a session (F11).
- Quick button to change the effort level.

## 1.0.0

First public release.

- English and Spanish interface.
- Windows x64 and ARM64; experimental builds for Linux and macOS.
- Automatic updates from GitHub Releases, signed.
- Session list, plans, details, quick answers, usage, MCP management, themes and chat view.
