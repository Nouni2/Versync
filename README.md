# Versync v1.4.0

<p align="center">
  <img src="docs/images/versync-version.png" alt="The versync command showing its name and version in a terminal" width="640">
</p>

<p align="center">
  <a href="LICENCE"><img src="https://img.shields.io/badge/licence-MIT-94e2d5?labelColor=1e1e2e" alt="Licence: MIT"></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.85%2B-94e2d5?labelColor=1e1e2e" alt="VS Code 1.85 or later">
  <img src="https://img.shields.io/badge/third--party%20dependencies-none-94e2d5?labelColor=1e1e2e" alt="Third-party dependencies: none">
</p>

**Versync keeps the version numbers in your project files in sync.** Choose the file that holds the real version, register the places that repeat it, and every version change updates them together. It works from the VS Code interface and from a `versync` command in the VS Code terminal.

| | |
| --- | --- |
| **One source, many copies** | Each copy has its own format: `1.2.3`, `v1.2.3`, a badge, a Windows four-part number or a template |
| **Bump with rules** | Semantic versioning with optional prerelease labels, or manual versions |
| **Review before writing** | The extension shows every change and its diff before you apply it |
| **Several components** | Each component keeps its own version, rules and files |
| **Command line** | Check and change versions from VS Code terminals, scripts and AI agents |

**Contents:** [Quick start](#quick-start) · [Changing versions](#changing-versions) · [Command line](#command-line) · [AI agents](#ai-agents) · [Project configuration](#project-configuration) · [Project metadata](#project-metadata) · [Version display](#version-display) · [Package and install](#package-and-install)

## Quick start

Open a project folder in VS Code and select Versync in the Activity Bar.

1. **Add Component.** Choose the version source from the detected fields, or use a version selected in the editor. Versync looks in `package.json`, `Directory.Build.props`, `pyproject.toml` and `VERSION` files by default.
2. **Name it and choose its rules:** **Manual versions** or semantic versioning.
3. **Find Version Copies.** Select the fields to track and their formats. Nothing is registered until you select it.
4. **Change the version.** Click the Versync status bar item or a component, then choose **Bump**, **Check**, **Downgrade** or **Enter Version**.

To add a field later, select its complete version string and run **Versync: Track Selected Version**. For unusual file syntax, **Add Target Using Pattern** accepts a JavaScript regular expression with a named `(?<version>...)` capture. The pattern must identify one field in that file.

## Changing versions

### Review and apply

Every version change opens **Versync: Review Changes** with the version transition, the files and the number of changes. Click a change to see its diff.

| Button | Effect |
| --- | --- |
| **Apply Selected** | Applies the checked changes |
| **Apply All** | Applies every proposed change, including unchecked ones |
| **Check All / Uncheck All** | Changes the selection |
| **Discard** | Closes the preview without changing anything |

Apply every change to keep the source, targets and metadata version synchronized. Applying saves the affected files.

- **Unsaved changes:** if an affected file, the version source or the project configuration has unsaved changes, Versync applies nothing and lists the files to save first.
- **Failed saves:** if saving fails after edits are applied, Versync reports which files are confirmed saved and which are not. Files already saved are not rolled back. Review them and save any remaining changes before opening a new preview.

**Synchronize Current Version**, in the Command Palette, repairs copies that differ from the source.

### Bump and downgrade

Both use the component's semantic versioning rules and show the resulting versions before you choose.

Downgrading a core number resets the numbers after it to zero and removes prerelease and build suffixes: `2.3.4` can become `2.3.3`, `2.2.0` or `1.0.0`. A prerelease counter can be decreased while it is above zero. Downgrade calculates a lower version; it does not restore previous file contents. Use **Enter Version** for a specific version.

### Version reminder

Versync can remind you to change the version when you start new work on a version that is already committed. The reminder appears at the first new change after a commit, offers **Bump** or **Enter Version**, and never blocks a commit or push. Ignoring it keeps it quiet until the next commit.

It is off by default. Turn on **Versync: Version Reminder** (`versync.versionReminder`) in VS Code Settings:

| Settings tab | Applies to |
| --- | --- |
| **User** | All your projects |
| **Workspace** | The open project only, overriding the User choice |

With several components, changing the version of any one of them is enough. The reminder uses the Git extension included with VS Code, and the project folder must be in a Git repository.

## Command line

Installing the extension adds a `versync` command to the VS Code integrated terminals opened afterwards. In SSH, WSL and dev container windows it runs on the machine that holds the project. It uses the Node.js runtime included with VS Code, so nothing else needs to be installed. The command is available only inside VS Code.

<p align="center">
  <img src="docs/images/versync-commands.png" alt="versync check finding a wrong copy, versync sync repairing it, and a dry run of versync bump minor" width="720">
</p>

It works on projects that have `.vscode/versync.json` and follows the same rules as the extension. A setup stored privately in VS Code is not available to it; run **Versync: Open Project Configuration** to create the file.

### Commands

| Command | Result |
| --- | --- |
| `versync show` | Each component, its current version and its source file |
| `versync check` | Every copy that differs from its source, with the expected and found values |
| `versync bump <part>` | Raises the version using the component's versioning rules |
| `versync downgrade <part>` | Lowers the version using the same rules |
| `versync set <version>` | Applies an exact version |
| `versync sync` | Repairs the copies to match the source |
| `versync status` | One-line summary of the project; always exits with 0 |
| `versync --help`, `-h` | Usage |
| `versync --version`, `-v` | The version and build of Versync |

`<part>` is `major`, `minor`, `patch` or `prerelease`. Components with manual versions accept only `set` and `sync`.

### Options

| Option | Effect |
| --- | --- |
| `--project <folder>` | Selects the project. By default, the search starts in the current folder and goes up, stopping at the first folder that contains `.git` |
| `--component <name>` | Selects the component. Required for `bump`, `downgrade`, `set` and `sync` when there are several |
| `--dry-run` | Shows every planned change and writes nothing |
| `--json` | Prints the result as JSON, errors included |

### What a change does

A change updates the source, every target and, when it follows that component, `metadata.version`. Every field in the project is checked before the first write, and one invalid field stops the operation. Files are written without a review step, so use `--dry-run` to see the changes first. Only the version text changes; line endings, owner and permissions are kept. Files must be UTF-8. Unsaved changes in the VS Code editor are not visible to the command, so save the affected files first.

### Exit codes

| Exit code | Meaning |
| --- | --- |
| 0 | Success, or everything matches |
| 1 | `check` found copies that do not match |
| 2 | Wrong command or option |
| 3 | Missing or invalid setup, version or field; nothing was written |
| 4 | Writing failed; some files may have changed |

### JSON output

Every result contains `command`, `exitCode` and `project`, the project folder or `null`. The other fields depend on the command:

| Command | Fields |
| --- | --- |
| `show` | `components`, `errors` |
| `check` | `components`, `mismatches`, `errors` |
| `bump`, `downgrade`, `set`, `sync` | `component`, `previous`, `next`, `dryRun`, `files`, `changes` |
| `status` | `versyncVersion`, `setup` (`valid`, `invalid` or `missing`), `components`, `mismatchCount`, `errorCount` |
| `--version` | `version`, `build` |
| `--help` | `usage` |

- `components`: `name`, `version` (`null` when unreadable), `source` and `versioning` (`manual`, `semver` or `prerelease`).
- `mismatches`: `component`, `file`, `line`, `field`, `expected` and `found`.
- `changes`: `file`, `line`, `field`, `previous` and `next`.
- `errors`: `component`, `file` and `message`.

A command that fails returns `error` instead of these fields. It contains `message`, `errors` when fields are invalid, and `files` when writing failed. `files` lists the `changed`, `uncertain` and `unchanged` files.

## AI agents

**Manage Project → AI agents** tells agents that `versync` is available. Each choice shows the full path of the file and the exact text, and nothing is written before you confirm. An installed entry can be opened, have its path copied, or be removed; removal deletes only the text Versync added.

| Agent | This project only | All your projects |
| --- | --- | --- |
| Claude Code | `.claude/settings.local.json` | `~/.claude/settings.json` |
| Agents that read `AGENTS.md` | `AGENTS.md` | |
| Codex | | `~/.codex/AGENTS.md` |
| Gemini CLI | | `~/.gemini/GEMINI.md` |

Claude Code receives a hook that runs `versync status` when a session starts. The other agents receive short instructions. When Claude Code is in use, Versync proposes the hook once; the menu stays available afterwards.

Agents running in extension panels do not inherit the terminal command. **Extension panels** in the same menu, or the `versync.shareWithExtensions` setting, makes it available to them for the VS Code session. It is off by default.

Remove the entries from the menu before uninstalling Versync. A remaining hook does nothing when `versync` is unavailable.

## Project configuration

By default, Versync stores component definitions in VS Code. To control the setup from a file, run **Versync: Open Project Configuration**. It creates `.vscode/versync.json` from the existing setup if the file is absent.

While this file exists, it is the only source of setup. UI changes update the file, and edits to the file refresh the extension. An empty component list stays empty; invalid configuration reports an error instead of loading private settings. Current versions remain in the source files you name.

```json
{
  "metadata": {
    "name": "Interface",
    "component": "Interface",
    "version": "1.2.3"
  },
  "components": {
    "Interface": {
      "source": "package.json",
      "versioning": "semver",
      "targets": [
        { "file": "README.md", "match": "Version: {version}" },
        { "file": "app.json", "key": "version" }
      ]
    },
    "CLI": {
      "source": "cli/package.json",
      "versioning": { "label": "beta", "separator": "." },
      "targets": []
    }
  }
}
```

The configuration uses JSON without comments. Removing it returns the project to private storage. `.vscode/` is ignored in this repository; sharing the configuration through Git is a separate choice.

### Version fields

A filename alone selects the usual version field in `package.json`, `Directory.Build.props`, `pyproject.toml` or `VERSION`. Other locations use one selector:

| Selector | Identifies |
| --- | --- |
| `key` | A JSON property name, such as `"version"` |
| `match` | Literal text containing `{version}` once; Versync replaces that part |
| `pattern` | An advanced regex containing `(?<version>...)` |

Each selector must match once. To track several fields in the same file, add a target entry for each.

### Target formats

| `format` | Result for `1.2.3-beta.1` |
| --- | --- |
| `"plain"` (default) | `1.2.3-beta.1` |
| `"prefixed"` | `v1.2.3-beta.1` |
| `"shields"` | `v1.2.3--beta.1` |
| `"numeric4"` | `1.2.3.0` |
| `{ "template": "release-{version}" }` | `release-1.2.3-beta.1` |

Templates support `{version}`, `{tag}`, `{major}`, `{minor}`, `{patch}`, `{prerelease}`, `{build}`, `{numeric4}` and `{shields}`. The component fields `{major}`, `{minor}`, `{patch}`, `{prerelease}` and `{build}` require a semantic version. Windows four-part numbers must fit the range 0–65535.

### Versioning rules

Omit `versioning` for manual versions, use `"semver"` for semantic bumps, or supply a prerelease object with a `label`. Its defaults are `separator: ""`, `initial: 1` and `onCoreBump: "reset"`; choose `"remove"` to produce stable core bumps. `tagPrefix` defaults to `"v"`.

### Moving a setup

Use **Export Setup** to open a setup snapshot, then save it with **Save As**. Use **Import Setup** to load that snapshot on another machine or in another clone. After moving a project, **Manage Project → Use a saved setup…** can reuse its stored definition. Edit a project's setup from one VS Code window at a time.

## Project metadata

Use **Manage Project → Configure project metadata** to set a project name and select the component whose version your build tools should read. This creates `.vscode/versync.json` if needed. Its optional `metadata` object contains `name`, `component` and `version`. The project row shows the metadata version; the status bar tooltip includes it, and `{project}` uses the metadata name.

`metadata.version` is an informative, plain version copy. The selected component's source file remains authoritative. Version changes include the metadata field in the same review as other targets. **Check Versions** reports a mismatch when it differs from its source; **Synchronize Current Version** proposes repairing it. Unchecking that edit leaves the metadata unchanged, just as with any other target.

Build tools can read `.vscode/versync.json` at `metadata.version` and use it to select output folders such as `build/publish/v1.0.0/` and `build/publish/v1.0.1/`. Applying version changes saves the affected files, including selected metadata changes, before completing. Resolve any reported save failure before building.

New configuration files populate metadata from the source automatically when there is one component with a readable, valid version. With multiple components, use **Configure project metadata** to select one explicitly. A name-only metadata object is allowed without enabling version tracking. When `version` is supplied, `component` can be omitted only for a single-component project; setting it explicitly keeps the association clear if more components are added. Renaming the selected component updates the reference, and removing it removes the metadata version and reference while keeping the project name.

Existing configurations without metadata and earlier setup import formats remain supported. Metadata is preserved when editing, importing and exporting setups. Importing metadata creates the configuration file if the project previously used private storage. Earlier extension releases reject the new metadata field; use 1.1.0 or later for configurations that contain it.

## Version display

Open **Manage Project → Change version prefix** from the Versync gear button. Choose no prefix, `v`, `V`, the project name, the project name followed by `v` or `V`, or **Custom text…**. The choices preview the current version. Custom text keeps the spaces you enter.

The default is `"v"`. The prefix changes only the status bar display; it does not alter versions in files. No spaces or punctuation are added automatically. The choice is saved in `.vscode/versync.json` when that file controls the project, otherwise in the project's private setup, and updates the status bar immediately.

| Prefix | Display for version `1.2.3` in project `Versync` |
| --- | --- |
| `"v"` | `v1.2.3` |
| `"V"` | `V1.2.3` |
| `""` | `1.2.3` |
| `"Release "` | `Release 1.2.3` |
| `"{project} "` | `Versync 1.2.3` |
| `"{project} v"` | `Versync v1.2.3` |
| `"{project} V"` | `Versync V1.2.3` |

`{project}` uses `metadata.name` when configured, otherwise the workspace folder name; `{component}` uses the selected component's name. The prefix is retained when exporting or editing the setup through Versync. You can also edit the top-level `statusBarPrefix` in `.vscode/versync.json` beside `components`.

For projects without a saved prefix, **Versync: Status Bar Prefix** in VS Code Settings (`versync.statusBarPrefix`) supplies the default.

## Package and install

From the repository folder, run:

```powershell
npm run package
```

The package is written to `build/publish/v<version>/<name>-<version>.vsix`, using the name and version in `package.json`.

In VS Code, run **Extensions: Install from VSIX...** and select the generated `.vsix` file. The extension requires VS Code 1.85 or later. The package script uses Node.js without third-party dependencies. It reads the current commit from Git for the build shown by `versync --version`, with `-dirty` added when packaged files have uncommitted changes.

## Licence

The project is licenced under MIT. See the [LICENCE](LICENCE) file for details.
