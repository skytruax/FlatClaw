# FlatCode

The coding agent of [FlatClaw](https://flatclaw.org), the open-source Private AI Platform. It reads and changes the
files of your project, runs commands, and shows you every step. You decide whether it asks before each one.

FlatCode is open source. It has no account and no cloud of its own.

![FlatCode in VS Code: at the left the agent explains what it did and shows the passing tests, at the right the changed files as a comparison](https://flatclaw.org/flatcode/work.webp)

**This is a preview**, for Windows, Macs with Apple chips, and Linux.

## With a model provider of your own

1. Open FlatCode from the bar at the left and press "Use my own provider". The settings open on the list of providers.
2. Connect a provider with your key. For any other server with an OpenAI-compatible address, one on your own computer
   included, choose "Custom provider".
3. Pick the model under the message field and ask for something, for example "Explain how this project is built" or "The
   test for one item fails. Find out why and fix it."

FlatCode asks how you want to work: "Review first" asks before every edit and every command, "High autonomy" works inside
the project without asking. You can change it at any time.

## With your company's FlatClaw

Choose FlatClaw as the provider and enter the address of your company's server and the key your administrator gave you.
From then on, FlatClaw manages FlatCode for you: the models, the connections to your company's systems, and the rules.
When you disconnect, your own settings are back as they were.

This needs a FlatClaw server with FlatCode switched on. That part of FlatClaw is in development and comes with one of
its next releases.

## What data goes where

- Your messages, the files and command results the agent reads, and its answers go to the provider you chose. With
  FlatClaw, that is your company's server, and from there the models and connections your administrator chose. This is
  how the agent works.
- FlatCode sends nothing to its makers. It has no usage reporting.
- Web pages the agent opens are fetched by your own computer. When your provider cannot be reached, FlatCode opens
  example.com or cloudflare.com to find out whether you are online.
- The FlatClaw key is kept in the secret storage of VS Code. Keys for other providers are kept in a file in your home
  folder, and your sessions on your computer.

## Problems and wishes

Please write them down at [github.com/skytruax/FlatClaw/issues](https://github.com/skytruax/FlatClaw/issues). More about
FlatCode is at [flatclaw.org/flatcode](https://flatclaw.org/flatcode/).

## Credits

FlatCode is made by the FlatClaw project. It is built from [Kilo Code](https://github.com/Kilo-Org/kilocode) (MIT),
which is built from [opencode](https://github.com/anomalyco/opencode) (MIT). It is not made or supported by either of
them. The licenses are in the package: `LICENSE.txt`, `NOTICE.md` and `THIRD_PARTY_NOTICES.txt`.
