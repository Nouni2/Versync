/* SPDX-License-Identifier: MIT */
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { constants } = require('node:fs');
const { CONFIG_FILE, readConfiguration } = require('../backend/configuration');
const { resolveProjectFile, validateFile, validateText } = require('../backend/locations');
const { inspectDefinition, validateProjectedChanges, verifyEntries } = require('../backend/planning');

const BOM = '\uFEFF';

async function exists(file) {
    try { await fs.lstat(file); return true; }
    catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
        throw error;
    }
}

function hasSetup(folder) {
    return exists(path.join(folder, ...CONFIG_FILE.split('/')));
}

async function findProject(start) {
    let folder = path.resolve(start);
    while (true) {
        if (await hasSetup(folder)) return folder;
        // A repository root ends the search, so an enclosing project is never selected by accident.
        if (await exists(path.join(folder, '.git'))) return undefined;
        const parent = path.dirname(folder);
        if (parent === folder) return undefined;
        folder = parent;
    }
}

async function openFile(folder, file, documents = new Map()) {
    let actual;
    try { actual = await resolveProjectFile(folder, file); }
    catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new Error(`${file}: the file does not exist.`);
        throw error;
    }
    const key = process.platform === 'win32' ? actual.toLowerCase() : actual;
    if (documents.has(key)) return documents.get(key);
    const stat = await fs.stat(actual);
    validateFile(file, stat.isFile(), stat.size);
    const bytes = await fs.readFile(actual);
    const decoded = bytes.toString('utf8');
    if (!Buffer.from(decoded, 'utf8').equals(bytes)) throw new Error(`${file}: only UTF-8 text files are supported.`);
    const prefix = decoded.startsWith(BOM) ? BOM : '';
    const text = decoded.slice(prefix.length);
    validateText(file, text);
    const snapshot = { file, path: actual, bytes, prefix, text };
    documents.set(key, snapshot);
    return snapshot;
}

async function readProject(folder) {
    const documents = new Map();
    const configuration = await openFile(folder, CONFIG_FILE, documents);
    const { definition } = readConfiguration(configuration.text);
    return inspectDefinition(definition, { documents, configuration, open: file => openFile(folder, file, documents) });
}

async function requireUnchanged(folder, snapshot) {
    const current = await openFile(folder, snapshot.file);
    if (current.path !== snapshot.path || !current.bytes.equals(snapshot.bytes)) throw new Error(`${snapshot.file}: the file changed on disk. Run the command again.`);
}

// Writing into the existing file keeps its owner, permissions and hard links, which replacing it would lose.
async function overwrite(snapshot, bytes, onStart) {
    const handle = await fs.open(snapshot.path, 'r+');
    try {
        if (!(await handle.readFile()).equals(snapshot.bytes)) throw new Error(`${snapshot.file}: the file changed on disk. Run the command again.`);
        onStart();
        let offset = 0;
        while (offset < bytes.length) offset += (await handle.write(bytes, offset, bytes.length - offset, offset)).bytesWritten;
        await handle.truncate(bytes.length);
    } finally { await handle.close(); }
}

async function writeChanges(folder, plan) {
    const contents = new Map([...validateProjectedChanges(plan, plan.changes)]
        .map(([snapshot, text]) => [snapshot, Buffer.from(snapshot.prefix + text, 'utf8')]));
    const affected = [...contents.keys()];
    for (const snapshot of plan.documents.values()) await requireUnchanged(folder, snapshot);
    for (const snapshot of affected) {
        try { await fs.access(snapshot.path, constants.W_OK); }
        catch { throw new Error(`${snapshot.file}: the file is not writable by this account.`); }
    }
    const started = new Set(), written = new Set();
    try {
        for (const snapshot of affected) {
            await overwrite(snapshot, contents.get(snapshot), () => started.add(snapshot));
            written.add(snapshot);
        }
        const entries = plan.components.flatMap(report => report.entries);
        for (const snapshot of affected) {
            written.delete(snapshot);
            const saved = await openFile(folder, snapshot.file);
            if (!saved.bytes.equals(contents.get(snapshot))) throw new Error(`${snapshot.file}: the saved file differs from the planned contents.`);
            verifyEntries(saved.text, entries.filter(entry => entry.snapshot === snapshot), plan.changes);
            written.add(snapshot);
        }
    } catch (error) {
        if (!started.size) throw error;
        const names = snapshots => snapshots.map(snapshot => snapshot.file);
        error.files = {
            changed: names([...written]),
            uncertain: names([...started].filter(snapshot => !written.has(snapshot))),
            unchanged: names(affected.filter(snapshot => !started.has(snapshot)))
        };
        throw error;
    }
    return affected.map(snapshot => snapshot.file);
}

module.exports = { hasSetup, findProject, readProject, writeChanges };
