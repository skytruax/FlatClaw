# Working on FlatCode

Rules for agents and people who change something in this folder or in the Portal code that belongs to it. The rules of
the repository apply as well.

## Read first

1. [README.md](README.md): what it is and where things are.
2. [ARCHITECTURE.md](ARCHITECTURE.md): how it works and why.
3. [CONTRACT.md](CONTRACT.md): what the panel and the server say to each other.
4. [UPSTREAM.md](UPSTREAM.md): what we change of Kilo's, and why.

## Rules

1. **Change Kilo as little as possible.** Before touching something of Kilo's, try these in order: a setting Kilo already
   has, a value in the rules the server sends, a file of our own in `panel/`. Only then a change in `layer/`, with a
   line in the table in [UPSTREAM.md](UPSTREAM.md) that says what it is for.
2. **A change of the layer that no longer fits must stop the build.** Never make a replacement optional to get a build
   through, and never search loosely so that it "still works".
3. **What must hold is checked on the server.** The panel is a convenience for the user, not a guard.
4. **The key stays in the extension.** Not in the engine's environment, not in a file, not in a log, not in an address.
   The same goes for every token on the server's side: it never travels to the panel.
5. **No prompt, code or answer is stored or logged**, on either side, also not in an error message.
6. **The contract comes first.** Change CONTRACT.md, the stand-in (`prototypes/control-stub.mjs`), the server and the
   panel in the same pull request.
7. **Do not swallow errors.** Catch one only to add what is missing and pass it on, or to show it to the user.
8. **Write for the public.** This folder ships with FlatClaw. No names of customers or colleagues, no addresses of
   running servers, no keys. Plain American English, no em dashes.
9. **Upstream changes only through the upgrade procedure** in UPSTREAM.md: a new pin, the tests, and a person who has
   read the list of changes.
10. **Say what you did not test.** A package that was built on Linux has not been tried on a Mac.
11. **Raising `layer` in `upstream.json` makes a new version** that goes out to everyone. Raise it when the maintainer has
    said that the change goes out, and not to get a test to run.

## Before a commit

```bash
cd flatcode
npm test                                                        # our own files, about a second
./build/from-release.sh linux-x64                               # the layer still fits, under a minute
./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix          # a new user in a real VS Code, about two minutes
cd ../portal && npm run typecheck && npm test                   # when the Portal was changed
```

For a change in `panel/provider.js` or in the layer, also the other three panel tests (UPSTREAM.md section 6). The panel
tests take the files of `panel/` from the working copy, so a change there needs no new package.

Kilo's packages, any checkout of Kilo's source and everything that is built go to `flatcode/.work/`, which git ignores.
They are never committed.
