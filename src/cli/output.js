/* SPDX-License-Identifier: MIT */
'use strict';

const WEBSITE = 'https://github.com/Nouni2/Versync';
const LOGO = [
    '██╗   ██╗███████╗██████╗ ███████╗██╗   ██╗███╗   ██╗ ██████╗',
    '██║   ██║██╔════╝██╔══██╗██╔════╝╚██╗ ██╔╝████╗  ██║██╔════╝',
    '██║   ██║█████╗  ██████╔╝███████╗ ╚████╔╝ ██╔██╗ ██║██║     ',
    '╚██╗ ██╔╝██╔══╝  ██╔══██╗╚════██║  ╚██╔╝  ██║╚██╗██║██║     ',
    ' ╚████╔╝ ███████╗██║  ██║███████║   ██║   ██║ ╚████║╚██████╗',
    '  ╚═══╝  ╚══════╝╚═╝  ╚═╝╚══════╝   ╚═╝   ╚═╝  ╚═══╝ ╚═════╝'
];

const HELP = `versync - read, check and change the versions of a project set up with Versync

Usage: versync <command> [options]

Commands
  show                 Each component, its current version and its source file
  check                Every copy that differs from its source, with both values
  bump <part>          Raise the version with the component's versioning rules
  downgrade <part>     Lower the version with the same rules
  set <version>        Apply an exact version
  sync                 Repair the copies to match the source
  status               One-line summary of the project; always exits with 0

  <part> is major, minor, patch or prerelease. Components with manual versions
  accept only set and sync.

Options
  --project <folder>   Project to use. By default, the search starts in the current
                       folder and goes up, stopping at the first folder with .git
  --component <name>   Component to use. Required for bump, downgrade, set and sync
                       when the project has several
  --dry-run            Show the planned changes and write nothing
  --json               Print the result as JSON, errors included
  -h, --help           Show this help
  -v, --version        Show the version of Versync

Exit codes
  0  Success, or everything matches
  1  check found copies that do not match
  2  Wrong command or option
  3  Missing or invalid setup, version or field; nothing was written
  4  Writing failed; some files may have changed

Examples
  versync check
  versync bump minor --dry-run
  versync set 2.0.0 --component Interface

Notes
  A change updates the source, every target and metadata.version when it follows
  that component. All fields are checked before the first write.
  The project needs .vscode/versync.json. In VS Code, "Versync: Open Project
  Configuration" creates it.
  Unsaved changes in the VS Code editor are not visible to this command.
  AI agents: show, check, status and --dry-run are always safe. Change a version
  only when the user asks for it.
`;

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function table(rows) {
    const widths = rows[0].map((_, column) => Math.max(...rows.map(row => row[column].length)));
    return rows.map(row => '  ' + row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd());
}

function banner(result) {
    const color = process.env.NO_COLOR ? (_, text) => text : (code, text) => `\x1b[${code}m${text}\x1b[0m`;
    const subtitle = 'V S   C O D E   E X T E N S I O N', version = `v${result.version}`;
    const field = (name, value) => name.padEnd(10) + value;
    return ['',
        ...LOGO.map(line => color(36, line)),
        color(36, subtitle) + ' '.repeat(Math.max(1, LOGO[0].length - subtitle.length - version.length)) + color(33, version),
        '',
        'Version numbers kept in sync across project files.',
        'Show · Check · Bump · Downgrade · Set · Sync',
        '',
        color(90, field('Build', result.build)),
        field('Web', WEBSITE),
        field('Help', 'versync --help'),
        ''].map(line => line && ' ' + line);
}

function statusLine(result) {
    const parts = [`versync ${result.versyncVersion}`];
    if (result.setup === 'missing') {
        parts.push('no .vscode/versync.json here', 'create it in VS Code with "Versync: Open Project Configuration"');
        return parts.join(' · ');
    }
    if (result.setup === 'invalid') parts.push('the setup could not be read, run versync check');
    else if (!result.components.length) parts.push('the setup has no components');
    else {
        parts.push(result.components.map(component => `${component.name} ${component.version ?? 'unreadable'}`).join(', '));
        if (result.errorCount) parts.push(`${plural(result.errorCount, 'problem')}, run versync check`);
        else if (result.mismatchCount) parts.push(`${result.mismatchCount} ${result.mismatchCount === 1 ? 'copy differs' : 'copies differ'}, run versync check`);
        else parts.push('all copies match');
    }
    parts.push('usage: versync -h');
    return parts.join(' · ');
}

function errorLines(errors) {
    return errors.map(error => `  ${error.message}`);
}

const renderers = {
    help: () => [HELP.trimEnd()],
    version(result) {
        const wide = process.stdout.columns === undefined || process.stdout.columns > LOGO[0].length;
        return process.stdout.isTTY && wide ? banner(result) : [`versync ${result.version}`];
    },
    status: result => [statusLine(result)],
    show(result) {
        const lines = [`Project: ${result.project}`];
        if (!result.components.length) lines.push('The setup has no components.');
        else lines.push(...table(result.components.map(component => [component.name, component.version ?? 'unreadable', component.source, component.versioning])));
        if (result.errors.length) lines.push('', 'Problems:', ...errorLines(result.errors));
        return lines;
    },
    check(result) {
        const lines = [`Project: ${result.project}`];
        if (result.errors.length) lines.push(`${plural(result.errors.length, 'problem')} to fix in the setup or the files:`, ...errorLines(result.errors));
        if (result.mismatches.length) {
            lines.push(`${result.mismatches.length} ${result.mismatches.length === 1 ? 'copy differs' : 'copies differ'}:`,
                ...result.mismatches.map(item => `  ${item.file}:${item.line}  ${item.component} ${item.field}: expected ${JSON.stringify(item.expected)}, found ${JSON.stringify(item.found)}`),
                'Run versync sync to repair the copies.');
        }
        if (lines.length === 1) lines.push(result.components.length ? 'All tracked versions match their sources.' : 'The setup has no components.');
        return lines;
    },
    change(result) {
        const lines = [`Project: ${result.project}`];
        if (!result.changes.length) return [...lines, `${result.component} is already at ${result.next} and every copy matches. Nothing to change.`];
        const summary = result.previous !== result.next ? `${result.previous} → ${result.next}` :
            `copies ${result.dryRun ? 'would be ' : ''}repaired to ${result.next}`;
        lines.push(`${result.component}: ${summary}`,
            ...table(result.changes.map(change => [`${change.file}:${change.line}`, change.field, `${change.previous} → ${change.next}`])),
            result.dryRun ? `Dry run: ${plural(result.files.length, 'file')} would change. Nothing was written.` : `Changed ${plural(result.files.length, 'file')}: ${result.files.join(', ')}`);
        return lines;
    }
};

function render(result) {
    return renderers[renderers[result.command] ? result.command : 'change'](result).join('\n');
}

function renderError(error) {
    const lines = [`versync: ${error.message}`];
    if (error.files) {
        const list = names => names.join(', ') || 'none';
        lines.push(`Changed: ${list(error.files.changed)}.`, `Not confirmed: ${list(error.files.uncertain)}.`, `Not changed: ${list(error.files.unchanged)}.`,
            'Review these files before running the command again. No changes were rolled back.');
    }
    return lines.join('\n');
}

module.exports = { HELP, render, renderError };
