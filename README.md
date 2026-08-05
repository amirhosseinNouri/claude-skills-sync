# claude-skills-sync

Sync skills from `~/.claude` into your other Claude Code config directories.

## The problem

If you run more than one Claude Code account — work, personal, a client — you probably keep them apart
with `CLAUDE_CONFIG_DIR`:

```sh
alias claude-personal='CLAUDE_CONFIG_DIR=$HOME/.claude-personal command claude'
alias claude-work='CLAUDE_CONFIG_DIR=$HOME/.claude-work command claude'
```

Each config directory is fully independent: its own settings, its own history, and its own `skills/` folder.

Skill installers don't know about that. `bunx skills add …`, plugins, and manual clones all write to
`~/.claude/skills`. So you install a skill, open `claude-personal`, and the skill isn't there — because
that session only reads `~/.claude-personal/skills`.

The fix is a symlink per config directory. This CLI does that for you.

## Install

```sh
git clone https://github.com/amirhosseinNouri/claude-skills-sync.git
cd claude-skills-sync
bun install
bun run build
bun link          # puts `claude-skills-sync` on your PATH
```

## Use

Run it right after installing a skill:

```sh
claude-skills-sync
```

1. Pick the skills to sync — the most recently installed one is preselected.
2. Pick the config directories — every `~/.claude-*` folder is found automatically and preselected.
3. Review the plan, confirm, done.

It creates `~/.claude-<name>/skills/<skill>` pointing at the real skill folder, creating `skills/` if it
doesn't exist yet.

Restart any running Claude session afterwards — skills are read at startup.

### Plan symbols

| Symbol | Meaning |
| --- | --- |
| `+` | new symlink will be created |
| `=` | already synced, left alone |
| `!` | something else is already there — replaced only after you confirm |

### Options

```
claude-skills-sync [skill...] [options]

  -a, --all       select every skill in ~/.claude/skills
  -y, --yes       overwrite conflicting entries without asking
  -n, --dry-run   show what would change, write nothing
  -h, --help      show this help
```

Pass skill names to skip the picker:

```sh
claude-skills-sync copywriting pdf
```

## Notes

- Symlinks point at the skill's *resolved* path. Skills added by `skills add` already live in
  `~/.agents/skills` and are symlinked into `~/.claude`, so the new link points straight at
  `~/.agents/skills/<name>` instead of chaining through `~/.claude`.
- Nothing is copied and nothing in `~/.claude` is modified — updating a skill updates it everywhere.
- Removing a synced skill is just `rm ~/.claude-<name>/skills/<skill>`.

## License

MIT
