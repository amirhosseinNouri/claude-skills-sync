import {
  cancel,
  confirm,
  intro,
  isCancel,
  log,
  multiselect,
  note,
  outro,
} from "@clack/prompts";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import color from "picocolors";

const HOME = homedir();
const PRIMARY_ROOT = join(HOME, ".claude");
const PRIMARY_SKILLS = join(PRIMARY_ROOT, "skills");

interface Skill {
  name: string;
  /** Fully resolved path the symlink should point at. */
  target: string;
  mtimeMs: number;
}

interface ConfigDir {
  name: string;
  root: string;
}

type LinkState = "new" | "already-synced" | "conflict";

interface Plan {
  skill: Skill;
  config: ConfigDir;
  linkPath: string;
  state: LinkState;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listSkills(): Skill[] {
  if (!existsSync(PRIMARY_SKILLS)) return [];

  return readdirSync(PRIMARY_SKILLS)
    .filter((name) => !name.startsWith("."))
    .map((name) => {
      const path = join(PRIMARY_SKILLS, name);
      let mtimeMs = 0;
      try {
        mtimeMs = lstatSync(path).mtimeMs;
      } catch {
        // unreadable entry; sorts last
      }
      return { name, path, mtimeMs };
    })
    .filter((entry) => isDirectory(entry.path))
    .map(({ name, path, mtimeMs }) => ({
      name,
      target: realpathSync(path),
      mtimeMs,
    }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function listConfigDirs(): ConfigDir[] {
  return readdirSync(HOME)
    .filter((name) => name.startsWith(".claude-"))
    .filter((name) => isDirectory(join(HOME, name)))
    .sort()
    .map((name) => ({ name, root: join(HOME, name) }));
}

function linkState(linkPath: string, target: string): LinkState {
  let stat;
  try {
    stat = lstatSync(linkPath);
  } catch {
    return "new";
  }

  if (stat.isSymbolicLink()) {
    const current = resolve(join(linkPath, ".."), readlinkSync(linkPath));
    let currentReal = current;
    try {
      currentReal = realpathSync(current);
    } catch {
      // dangling symlink: treat raw path as the comparison
    }
    return currentReal === target ? "already-synced" : "conflict";
  }

  return "conflict";
}

function relativeToHome(path: string): string {
  return path.startsWith(HOME) ? `~${path.slice(HOME.length)}` : path;
}

function bail(message: string): never {
  cancel(message);
  process.exit(1);
}

function unwrap<T>(value: T | symbol): T {
  if (isCancel(value)) bail("Cancelled.");
  return value as T;
}

async function main() {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((arg) => arg.startsWith("-")));
  const named = argv.filter((arg) => !arg.startsWith("-"));
  const dryRun = flags.has("--dry-run") || flags.has("-n");
  const assumeYes = flags.has("--yes") || flags.has("-y");
  const allSkills = flags.has("--all") || flags.has("-a");

  if (flags.has("--help") || flags.has("-h")) {
    console.log(`claude-skills-sync — mirror ~/.claude/skills into your other Claude config dirs

Usage:
  claude-skills-sync [skill...] [options]

Options:
  -a, --all       select every skill in ~/.claude/skills
  -y, --yes       overwrite conflicting entries without asking
  -n, --dry-run   show what would change, write nothing
  -h, --help      show this help
`);
    return;
  }

  intro(color.bgCyan(color.black(" claude-skills-sync ")));

  const skills = listSkills();
  if (skills.length === 0) {
    bail(`No skills found in ${relativeToHome(PRIMARY_SKILLS)}`);
  }

  const configs = listConfigDirs();
  if (configs.length === 0) {
    bail(`No other Claude config dirs found (looked for ~/.claude-* in ${relativeToHome(HOME)})`);
  }

  let selectedSkills: Skill[];
  if (named.length > 0) {
    const missing = named.filter((name) => !skills.some((s) => s.name === name));
    if (missing.length > 0) {
      bail(`Not installed in ~/.claude/skills: ${missing.join(", ")}`);
    }
    selectedSkills = skills.filter((s) => named.includes(s.name));
  } else if (allSkills) {
    selectedSkills = skills;
  } else {
    const newest = skills[0]!;
    selectedSkills = unwrap(
      await multiselect<Skill>({
        message: "Which skills do you want to sync?",
        options: skills.map((skill) => ({
          value: skill,
          label: skill.name,
          hint: skill === newest ? "most recent" : undefined,
        })),
        initialValues: [newest],
        required: true,
      }),
    );
  }

  const selectedConfigs = unwrap(
    await multiselect<ConfigDir>({
      message: "Sync into which Claude config dirs?",
      options: configs.map((config) => ({
        value: config,
        label: `~/${config.name}`,
        hint: existsSync(join(config.root, "skills")) ? undefined : "skills/ will be created",
      })),
      initialValues: configs,
      required: true,
    }),
  );

  const plans: Plan[] = [];
  for (const skill of selectedSkills) {
    for (const config of selectedConfigs) {
      const linkPath = join(config.root, "skills", skill.name);
      plans.push({
        skill,
        config,
        linkPath,
        state: linkState(linkPath, skill.target),
      });
    }
  }

  const conflicts = plans.filter((plan) => plan.state === "conflict");
  const fresh = plans.filter((plan) => plan.state === "new");
  const synced = plans.filter((plan) => plan.state === "already-synced");

  note(
    plans
      .map((plan) => {
        const label = `~/${plan.config.name}/skills/${plan.skill.name}`;
        if (plan.state === "already-synced") return `${color.dim("=")} ${color.dim(label)}`;
        if (plan.state === "conflict") return `${color.yellow("!")} ${label} ${color.dim("(exists, differs)")}`;
        return `${color.green("+")} ${label}`;
      })
      .join("\n"),
    `${fresh.length} to link · ${conflicts.length} conflict · ${synced.length} already synced`,
  );

  let overwrite = assumeYes;
  if (conflicts.length > 0 && !assumeYes && !dryRun) {
    overwrite = unwrap(
      await confirm({
        message: `Replace ${conflicts.length} existing entr${conflicts.length === 1 ? "y" : "ies"}?`,
        initialValue: false,
      }),
    );
  }

  if (dryRun) {
    outro("Dry run — nothing written.");
    return;
  }

  const todo = overwrite ? [...fresh, ...conflicts] : fresh;
  if (todo.length === 0) {
    outro("Nothing to do.");
    return;
  }

  let linked = 0;
  for (const plan of todo) {
    try {
      mkdirSync(join(plan.config.root, "skills"), { recursive: true });
      if (plan.state === "conflict") {
        rmSync(plan.linkPath, { recursive: true, force: true });
      }
      symlinkSync(plan.skill.target, plan.linkPath);
      linked++;
    } catch (error) {
      log.error(
        `~/${plan.config.name}/skills/${plan.skill.name}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  const skipped = conflicts.length - (overwrite ? conflicts.length : 0);
  outro(
    `Linked ${linked} skill${linked === 1 ? "" : "s"}${
      skipped > 0 ? ` · skipped ${skipped} conflict${skipped === 1 ? "" : "s"}` : ""
    }. Restart running Claude sessions to pick them up.`,
  );
}

main().catch((error) => {
  bail(error instanceof Error ? error.message : String(error));
});
