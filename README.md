# opencode-office

Real-time **isometric pixel-art** office visualization and session controller for **OpenCode v2** (`opencode2`): every repository is a **project/office**, every active session is a **floor**, and your entire agent roster is always present — working at desks or relaxing in the lounge — with live conversation history, past invocation switching, direct prompting, and inline permission approvals.

## Stack

- **Plugin API:** `@opencode/plugin/tui` (OpenCode v2)
- **TUI / UI:** `@opentui/solid` + `solid-js` (universal JSX)
- **Isometric Pixel-Art Renderer:** `576×240` panoramic floors + `36×44` animated role sprites (`assets/`), composited in pure RGBA8 and rendered via Kitty Unicode Placeholders (`t=f` inside `tmux` with `allow-passthrough on`) or native `<image>` (`blocks` fallback behind modals and non-Kitty terminals)
- **Office Environments:** `/office theme` or `/office <startup-loft | executive-suite | cyber-ops>` (persisted in `office-settings`)

> **Kitty + tmux tip:** Add `set -g allow-passthrough on` to your `~/.tmux.conf` so Kitty Graphics pass through tmux at full pixel resolution.

## Features

- **`/office` command & `Ctrl+X` `O` shortcut (like `/stats`):** opens or toggles the full-screen isometric office view (also in `Ctrl+P`).
- **Custom HQ name in the native sidebar:** renders your chosen company/office name (e.g. `Ur Corp.`) in OpenCode's right-hand sidebar alongside `Context` and `MCP`, grouped by repository and session.
- **Status badges:** `[*]` running, `[+]` needs permission/input, `[·]` idle.
- **Fixed agent roster + grouped invocations:** all configured non-hidden agents always appear in the office (at desks when active, in the lounge when idle). Repeated subagent calls are grouped under each agent (`[` / `]` to browse past runs).
- **Collapsible conversation inspector & direct prompting:** view the selected agent/invocation's conversation history, prompt directly (`i` / `p` inline or modal when collapsed, `I` for root session), and manage sessions (`x` close/archive, `s` interrupt, `D` delete).
- **Inline permission approvals:** resolve pending permissions right from `/office` (`a` once, `A` always, `r` reject).

## Vim Keybindings inside `/office`

| Key | Action |
| :--- | :--- |
| `j` / `k` or `↓` / `↑` | Switch session |
| `h` / `l` or `←` / `→` | Select agent in the office |
| `[` / `]` | Switch past invocations of the selected agent |
| `Ctrl+d` / `Ctrl+u` | Scroll conversation history down / up |
| `c` | Toggle (collapse/expand) bottom chat & prompt panel |
| `i` / `p` | Prompt selected agent/invocation (inline or modal if collapsed) |
| `I` (`Shift+I`) | Prompt root session |
| `a` / `A` / `r` | Allow permission once / always / reject |
| `x` | Close (archive) selected session (with confirmation) |
| `s` | Interrupt (stop) running session (with confirmation) |
| `D` (`Shift+D`) | Permanently delete session (with confirmation) |
| `Enter` | Jump straight to the selected session |
| `Esc` / `q` | Return to the previous view |

## Installation

### Option 1: from this local repository (recommended)

```bash
npm install
npm run build
npm run install:local
```

When run interactively, `npm run install:local` asks for your custom office/company name (for example `Ur Corp.`) and writes it to `~/.config/opencode/cli.json` under `"plugins"`.

You can also pass it non-interactively or preview changes first:

```bash
node scripts/install.mjs --name "Ur Corp."
node scripts/install.mjs --name "Ur Corp." --dry-run
```

> Note: `opencode2 plugin add` only accepts npm packages or Git specifiers (not local directory paths). For local development, use `npm run install:local`.

### Option 2: from Git or npm with OpenCode

```bash
opencode2 plugin add github:<your-user>/opencode-office
```

## Uninstallation

```bash
npm run uninstall:local
# or if installed via Git/npm:
opencode2 plugin remove github:<your-user>/opencode-office
```

## Development with Nix

```bash
nix develop
npm test
npm run typecheck
npm run build
```
