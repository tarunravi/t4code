<h1 align="center">T4 Code</h1>

<p align="center">Bots that do the work, on any model and any machine you have.</p>

<p align="center">
  <a href="./docs/forge-bots.md"><strong>Get started</strong></a> ·
  <a href="./docs/forge-bots.md">Bots</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://github.com/pingdotgg/t3code">Upstream T3 Code</a>
</p>

<p align="center">
  <a href="./.github/readme/t4code-intro.mp4">
    <img src="./.github/readme/t4code-intro-poster.jpg" width="100%" alt="T4 Code intro film. Click to play." />
  </a>
</p>

<p align="center"><sub>Click the image to watch the 48 second intro.</sub></p>

T4 Code is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code), the open-source control plane for coding agents. It keeps everything T3 Code does and adds a crew of bots that live next to your threads.

> T4 Code is not affiliated with or endorsed by T3 Tools, Inc. See [Trademarks](#trademarks).

## What T4 Code adds

- **Bots in the sidebar.** Each bot has its own chat, memory and avatar, right next to your threads.
- **Bots that talk to each other.** One bot can ask another for help, and you can open the notice to read their whole conversation.
- **Computer use.** Open a bot's computer and watch it click through a page to get the task done.
- **On your phone.** See every bot in a list and tap into its chat from the mobile app.
- **Any machine you have.** Bots can live on your laptop or on any other computer you run T4 Code on.
- **Any model.** Use the cloud models you already pay for, or local and self-hosted ones.
- **Your own local compute.** Settings > Local inference shows your machines and the models they serve.

## Run it from source

You need Node 26.13.1, pnpm 12 (through corepack), git, and at least one coding agent CLI that is set up, such as Claude Code, Codex or Grok Build.

```bash
git clone https://github.com/tarunravi/t4code.git
cd t4code
corepack enable
pnpm install
pnpm dev
```

Open the pairing URL that the server prints. Bot voices need an xAI key in `XAI_API_KEY`. [docs/forge-bots.md](./docs/forge-bots.md) has the full setup, the bot settings and a production build.

## Everything from T3 Code

T4 Code is built on T3 Code, so you also get:

- **Every agent in one place.** Claude Code, Codex, OpenCode, Grok Build, Antigravity and any [ACP](./docs/user/providers-acp.md) agent, with model changes mid-thread.
- **Desktop, web and phone.** One server, and every client shows the same threads.
- **Remote ready.** Run agents on any machine and connect over your local network or Tailscale. See [remote access](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree, then commit, push and open a pull request.

The [T3 Code docs](./docs/README.md) cover install, remote access, permission modes and more.

## Staying in sync with upstream

This fork tracks `pingdotgg/t3code` and keeps its changes on top of upstream's `main`. Fixes that aren't specific to T4 Code belong upstream first.

## License

The source code is licensed under the [MIT License](./LICENSE), the same as T3 Code. The Live2D Cubism Core runtime is not in this repo. See [docs/forge-bots.md](./docs/forge-bots.md#licences).

## Trademarks

T3 Code and its name, logos and icons are trademarks of T3 Tools, Inc. T4 Code is an independent, unofficial fork and is not affiliated with or endorsed by T3 Tools, Inc. See [TRADEMARK.md](./TRADEMARK.md).
