/* SPDX-License-Identifier: MIT */
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { version: VERSYNC_VERSION } = require('../../package.json');
const { CONFIG_FILE } = require('../backend/configuration');
const { planVersions } = require('../backend/planning');
const { bumpVersion, downgradeVersion } = require('../backend/version');
const { hasSetup, findProject, readProject, writeChanges } = require('./files');
const { HELP, render, renderError } = require('./output');

const EXIT = { success: 0, mismatch: 1, usage: 2, invalid: 3, writing: 4 };
const PARTS = ['major', 'minor', 'patch', 'prerelease'];
const COMMANDS = {
    show: {}, check: {}, status: {},
    bump: { argument: 'part', change: true }, downgrade: { argument: 'part', change: true },
    set: { argument: 'version', change: true }, sync: { change: true }
};
const OPTIONS = {
    project: { type: 'string' }, component: { type: 'string' }, 'dry-run': { type: 'boolean' }, json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }
};

function failure(exitCode, message, details = {}) {
    return Object.assign(new Error(message), { exitCode }, details);
}

function parse(args) {
    let parsed;
    try { parsed = parseArgs({ args, options: OPTIONS, allowPositionals: true }); }
    catch (error) { throw failure(EXIT.usage, `${error.message} Run versync --help for usage.`); }
    const { values, positionals: [command, ...rest] } = parsed;
    if (values.help || command === undefined && !values.version) return { command: 'help' };
    if (values.version) return { command: 'version' };
    if (!Object.hasOwn(COMMANDS, command)) throw failure(EXIT.usage, `Unknown command: ${command}. Run versync --help for usage.`);
    const { argument, change } = COMMANDS[command];
    if (rest.length !== (argument ? 1 : 0)) throw failure(EXIT.usage, `Usage: versync ${command}${argument ? ` <${argument}>` : ''} [options]. Run versync --help for details.`);
    if (argument === 'part' && !PARTS.includes(rest[0])) throw failure(EXIT.usage, `Unknown part: ${rest[0]}. Use ${PARTS.join(', ')}.`);
    if (values['dry-run'] && !change) throw failure(EXIT.usage, `--dry-run does not apply to ${command}, which never writes.`);
    return { command, argument: rest[0], change, project: values.project, component: values.component, dryRun: Boolean(values['dry-run']) };
}

function missingSetup(folder, searched) {
    let message = `No ${CONFIG_FILE} found ${searched ? 'from' : 'in'} ${folder}. In VS Code, run "Versync: Open Project Configuration" to create it. A setup stored privately inside VS Code is not available to this command.`;
    // cmd.exe cannot start in a network path and falls back to the Windows folder.
    if (searched && process.platform === 'win32' && folder.toLowerCase() === (process.env.SystemRoot || '').toLowerCase()) {
        message += ' If the terminal is in a network path, use --project with the full path.';
    }
    return failure(EXIT.invalid, message);
}

async function selectProject(option) {
    if (option === undefined) {
        const start = process.cwd(), folder = await findProject(start);
        if (!folder) throw missingSetup(start, true);
        return folder;
    }
    const folder = path.resolve(option), stat = await fs.stat(folder).catch(() => undefined);
    if (!stat?.isDirectory()) throw failure(EXIT.usage, `--project: ${folder} is not an accessible folder.`);
    if (!await hasSetup(folder)) throw missingSetup(folder, false);
    return folder;
}

function selectReports(inspection, name) {
    if (name === undefined) return inspection.components;
    const report = inspection.components.find(item => item.component.name.toLowerCase() === name.toLowerCase());
    if (!report) throw failure(EXIT.usage, `Unknown component: ${name}. Available: ${componentNames(inspection)}.`);
    return [report];
}

function componentNames(inspection) {
    return inspection.components.map(report => report.component.name).join(', ') || 'none';
}

function position(entry) {
    return { file: entry.file, line: entry.snapshot.text.slice(0, entry.start).split('\n').length,
        field: entry.metadata ? 'metadata.version' : entry.source ? 'source' : `target ${entry.index + 1}` };
}

function findIssues(inspection, reports) {
    const owned = new Set(inspection.components.flatMap(report => report.issues));
    const issues = [...reports.flatMap(report => report.issues.map(issue => ({ component: report.component.name, issue }))),
        ...inspection.issues.filter(issue => !owned.has(issue)).map(issue => ({ component: null, issue }))];
    return {
        errors: issues.filter(({ issue }) => issue.severity === 'error').map(({ component, issue }) => ({ component, file: issue.file, message: issue.message })),
        mismatches: issues.filter(({ issue }) => issue.severity === 'warning').map(({ component, issue }) => ({
            component, ...position(issue.entry), expected: issue.entry.expected, found: issue.entry.value }))
    };
}

function describeComponent({ component, version }) {
    return { name: component.name, version: version ?? null, source: component.source.file,
        versioning: !component.rules ? 'manual' : component.rules.prerelease ? 'prerelease' : 'semver' };
}

function show(inspection, options) {
    const reports = selectReports(inspection, options.component), { errors } = findIssues(inspection, reports);
    return { exitCode: reports.every(report => report.version) ? EXIT.success : EXIT.invalid, components: reports.map(describeComponent), errors };
}

function check(inspection, options) {
    const reports = selectReports(inspection, options.component), { errors, mismatches } = findIssues(inspection, reports);
    return { exitCode: errors.length ? EXIT.invalid : mismatches.length ? EXIT.mismatch : EXIT.success,
        components: reports.map(describeComponent), mismatches, errors };
}

function nextVersion({ component, version }, { command, argument }) {
    if (command === 'sync') return version;
    if (command === 'set') return argument;
    if (!component.rules) throw failure(EXIT.invalid, `${component.name} uses manual versions, so ${command} is unavailable. Use versync set <version>, or choose versioning rules in VS Code.`);
    return (command === 'bump' ? bumpVersion : downgradeVersion)(version, argument, component.rules);
}

async function change(folder, inspection, options) {
    const reports = selectReports(inspection, options.component);
    if (!reports.length) throw failure(EXIT.invalid, 'The setup has no components. Add one in VS Code with "Versync: Add Component".');
    if (reports.length > 1) throw failure(EXIT.usage, `This project has several components. Choose one with --component: ${componentNames(inspection)}.`);
    const { errors } = findIssues(inspection, inspection.components);
    if (errors.length) throw failure(EXIT.invalid, `Nothing was written. Fix these problems first:\n${errors.map(error => `  ${error.message}`).join('\n')}`, { errors });
    const [report] = reports, next = nextVersion(report, options);
    const plan = planVersions(inspection, [{ id: report.component.id, previous: report.version, next }]);
    if (!options.dryRun && plan.changes.length) await writeChanges(folder, plan);
    return { exitCode: EXIT.success, component: report.component.name, previous: report.version, next, dryRun: options.dryRun,
        files: [...new Set(plan.changes.map(item => item.file))],
        changes: plan.changes.map(item => ({ ...position(item), previous: item.value, next: item.next })) };
}

async function status(options) {
    const result = { exitCode: EXIT.success, versyncVersion: VERSYNC_VERSION, setup: 'invalid', project: null, components: [], mismatchCount: 0, errorCount: 0 };
    try {
        const start = options.project === undefined ? process.cwd() : path.resolve(options.project);
        const folder = options.project === undefined ? await findProject(start) : await hasSetup(start) ? start : undefined;
        if (!folder) return { ...result, setup: 'missing' };
        result.project = folder;
        const inspection = await readProject(folder), { errors, mismatches } = findIssues(inspection, inspection.components);
        return { ...result, setup: 'valid', components: inspection.components.map(describeComponent), mismatchCount: mismatches.length, errorCount: errors.length };
    } catch { return result; }
}

async function build() {
    try { return JSON.parse(await fs.readFile(path.join(__dirname, 'build.json'), 'utf8')).commit; }
    catch { return 'development'; }
}

async function run(options, context) {
    if (options.command === 'help') return { exitCode: EXIT.success, usage: HELP };
    if (options.command === 'version') return { exitCode: EXIT.success, version: VERSYNC_VERSION, build: await build() };
    if (options.command === 'status') return status(options);
    context.project = await selectProject(options.project);
    const inspection = await readProject(context.project);
    if (options.change) return change(context.project, inspection, options);
    return (options.command === 'show' ? show : check)(inspection, options);
}

async function main(args) {
    const json = args.includes('--json'), context = { command: null, project: null };
    try {
        const options = parse(args);
        context.command = options.command;
        const { exitCode, ...data } = await run(options, context);
        const result = { command: options.command, exitCode, project: context.project, ...data };
        process.exitCode = exitCode;
        console.log(json ? JSON.stringify(result, null, 2) : render(result));
    } catch (error) {
        process.exitCode = error.exitCode ?? (error.files ? EXIT.writing : EXIT.invalid);
        if (json) {
            console.log(JSON.stringify({ command: context.command, exitCode: process.exitCode, project: context.project,
                error: { message: error.message, ...(error.errors ? { errors: error.errors } : {}), ...(error.files ? { files: error.files } : {}) } }, null, 2));
        } else console.error(renderError(error));
    }
}

void main(process.argv.slice(2));
