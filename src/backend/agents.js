/* SPDX-License-Identifier: MIT */
'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { property } = require('./json');

// The trailing exit keeps the hook successful where versync is absent; this form is valid in both POSIX shells and PowerShell.
const HOOK_COMMAND = 'versync status; exit 0';
const HOOK = { matcher: 'startup|clear|compact', hooks: [{ type: 'command', command: HOOK_COMMAND, timeout: 10 }] };
const BLOCK_START = '<!-- versync:start -->', BLOCK_END = '<!-- versync:end -->';
const BLOCK = [BLOCK_START,
    '## Versions',
    '',
    'Projects with a `.vscode/versync.json` file keep their version numbers in sync with Versync. The `versync` command is available in VS Code terminals.',
    '',
    '- Run `versync check` to find version numbers that differ from their source.',
    '- Run `versync --help` for every command and option.',
    '- Change a version only when the user asks for it, and use `versync` instead of editing the files by hand.',
    BLOCK_END];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isVersyncHook = hook => hook?.command === HOOK_COMMAND;
const lineEnding = text => text.includes('\r\n') ? '\r\n' : '\n';

function agentTargets(folder) {
    const home = os.homedir();
    const claude = process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
    const codex = process.env.CODEX_HOME || path.join(home, '.codex');
    return [
        ...(folder ? [{ agent: 'Claude Code', scope: 'This project only', project: true, kind: 'hook', path: path.join(folder, '.claude', 'settings.local.json') }] : []),
        { agent: 'Claude Code', scope: 'All your projects', project: false, kind: 'hook', path: path.join(claude, 'settings.json') },
        ...(folder ? [{ agent: 'Agents that read AGENTS.md', scope: 'This project only', project: true, kind: 'instructions', path: path.join(folder, 'AGENTS.md') }] : []),
        { agent: 'Codex', scope: 'All your projects', project: false, kind: 'instructions', path: path.join(codex, 'AGENTS.md') },
        { agent: 'Gemini CLI', scope: 'All your projects', project: false, kind: 'instructions', path: path.join(home, '.gemini', 'GEMINI.md') }
    ];
}

function parseSettings(text) {
    let settings;
    try { settings = JSON.parse(text); }
    catch (error) { throw new Error(`The file is not valid JSON: ${error.message}`); }
    const groups = settings?.hooks?.SessionStart;
    if (!isObject(settings) || settings.hooks !== undefined && !isObject(settings.hooks) ||
        groups !== undefined && !(Array.isArray(groups) && groups.every(group => isObject(group) && Array.isArray(group.hooks)))) {
        throw new Error('The file does not have the expected settings structure.');
    }
    return settings;
}

function insertValue(text, keys, name, value) {
    const container = property(text, keys);
    const close = text.slice(0, container.end).trimEnd().length - 1;
    const last = text.slice(0, close).trimEnd().length;
    const eol = lineEnding(text), unit = /^([ \t]+)"/m.exec(text)?.[1] || '  ';
    const item = (name === undefined ? '' : JSON.stringify(name) + ': ') + JSON.stringify(value, null, unit);
    const indent = eol + unit.repeat(keys.length + 1), tail = text.slice(last, close);
    return text.slice(0, last) + (last === container.start + 1 ? '' : ',') + indent + item.split('\n').join(indent) +
        (tail.includes('\n') ? tail : eol + unit.repeat(keys.length)) + text.slice(close);
}

function removeValue(text, keys) {
    const { itemStart, end } = property(text, keys);
    const skip = offset => offset + /^\s*/.exec(text.slice(offset))[0].length;
    const after = skip(end);
    if (text[after] === ',') return text.slice(0, itemStart) + text.slice(skip(after + 1));
    const before = text.slice(0, itemStart).trimEnd().length;
    if (text[before - 1] === ',') return text.slice(0, before - 1) + text.slice(end);
    return text.slice(0, before) + text.slice(after);
}

function addHook(text) {
    const base = text.trim() ? text : '{}\n', settings = parseSettings(base);
    if (settings.hooks === undefined) return insertValue(base, [], 'hooks', { SessionStart: [HOOK] });
    if (settings.hooks.SessionStart === undefined) return insertValue(base, ['hooks'], 'SessionStart', [HOOK]);
    return insertValue(base, ['hooks', 'SessionStart'], undefined, HOOK);
}

function hasHook(text) {
    return Boolean(text.trim()) && Boolean(parseSettings(text).hooks?.SessionStart?.some(group => group.hooks.some(isVersyncHook)));
}

function removeHook(text) {
    while (hasHook(text)) {
        const { hooks } = parseSettings(text), groups = hooks.SessionStart;
        const index = groups.findIndex(group => group.hooks.some(isVersyncHook));
        let keys = ['hooks'];
        if (groups[index].hooks.length > 1) keys = ['hooks', 'SessionStart', index, 'hooks', groups[index].hooks.findIndex(isVersyncHook)];
        else if (groups.length > 1) keys = ['hooks', 'SessionStart', index];
        else if (Object.keys(hooks).length > 1) keys = ['hooks', 'SessionStart'];
        text = removeValue(text, keys);
    }
    return text;
}

function addBlock(text) {
    const eol = lineEnding(text);
    return text + (text && !text.endsWith('\n') ? eol : '') + (text ? eol : '') + BLOCK.join(eol) + eol;
}

function hasBlock(text) {
    return text.includes(BLOCK_START);
}

function removeBlock(text) {
    const start = text.indexOf(BLOCK_START), end = text.indexOf(BLOCK_END, start);
    if (start < 0 || end < 0) throw new Error('The end of the Versync block is missing. Remove the block by hand.');
    const rest = text.slice(end + BLOCK_END.length).replace(/^\r?\n/, '');
    return text.slice(0, start).replace(/(\r?\n)\r?\n$/, '$1') + rest;
}

const EDITORS = {
    hook: { add: addHook, has: hasHook, remove: removeHook, snippet: JSON.stringify({ hooks: { SessionStart: [HOOK] } }, null, 2) },
    instructions: { add: addBlock, has: hasBlock, remove: removeBlock, snippet: BLOCK.join('\n') }
};

async function readText(file) {
    let bytes;
    try { bytes = await fs.readFile(file); }
    catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    const text = bytes.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error('The file is not UTF-8 text.');
    return text;
}

async function inspectTarget(target) {
    try {
        const text = await readText(target.path);
        return { exists: text !== null, installed: text !== null && EDITORS[target.kind].has(text) };
    } catch (error) { return { exists: true, installed: false, error: error.message }; }
}

async function prepareChange(target, install) {
    const editor = EDITORS[target.kind], before = await readText(target.path);
    if ((before !== null && editor.has(before)) === install) throw new Error('The file changed. Open AI Agents again.');
    const after = install ? editor.add(before ?? '') : editor.remove(before);
    if (editor.has(after) !== install) throw new Error('The file cannot be edited safely.');
    return { path: target.path, before, after };
}

async function commitChange(change) {
    if (await readText(change.path) !== change.before) throw new Error('The file changed while the confirmation was open. Nothing was written.');
    if (change.before === null) await fs.mkdir(path.dirname(change.path), { recursive: true });
    await fs.writeFile(change.path, change.after, { flag: change.before === null ? 'wx' : 'w' });
}

function snippet(target) {
    return EDITORS[target.kind].snippet;
}

module.exports = { agentTargets, inspectTarget, prepareChange, commitChange, snippet };
