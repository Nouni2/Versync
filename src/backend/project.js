/* SPDX-License-Identifier: MIT */
'use strict';

const vscode = require('vscode');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { metadataComponent } = require('./definition');
const { validatePath, resolveProjectFile, validateFile, validateText, locate, selectionPattern, defaultLocation } = require('./locations');
const { inspectDefinition, validateProjectedChanges, planVersions, verifyEntries } = require('./planning');
const { FORMATS, validateVersion, formatVersion } = require('./version');
const { CONFIG_FILE } = require('./configuration');

function identity(uri) {
    const value = uri.toString();
    return uri.scheme === 'file' && process.platform === 'win32' ? value.toLowerCase() : value;
}

function relativeFile(folder, uri) {
    if (uri.scheme !== folder.uri.scheme || uri.authority !== folder.uri.authority || uri.query !== folder.uri.query || uri.fragment !== folder.uri.fragment) throw new Error('Choose a file in this project folder.');
    const base = folder.uri.path.replace(/\/$/, '') + '/';
    const insensitive = uri.scheme === 'file' && process.platform === 'win32';
    if (!(insensitive ? uri.path.toLowerCase().startsWith(base.toLowerCase()) : uri.path.startsWith(base))) {
        throw new Error('Choose a file in this project folder.');
    }
    return validatePath(uri.path.slice(base.length));
}

async function openProjectFile(folder, file, documents = new Map()) {
    validatePath(file);
    let uri = vscode.Uri.joinPath(folder.uri, ...file.split('/'));
    if (uri.scheme === 'file') {
        uri = vscode.Uri.file(await resolveProjectFile(folder.uri.fsPath, file));
    } else {
        let parent = folder.uri;
        for (const segment of file.split('/')) {
            parent = vscode.Uri.joinPath(parent, segment);
            const stat = await vscode.workspace.fs.stat(parent);
            if (stat.type & vscode.FileType.SymbolicLink) throw new Error(`${file}: symbolic links are unsupported.`);
        }
    }
    const key = identity(uri);
    if (documents.has(key)) return documents.get(key);
    const stat = await vscode.workspace.fs.stat(uri);
    validateFile(file, stat.type & vscode.FileType.File, stat.size);
    const document = await vscode.workspace.openTextDocument(uri);
    const text = document.getText();
    validateText(file, text);
    const snapshot = { folder, uri: document.uri, file, document, text, version: document.version, stat };
    documents.set(key, snapshot);
    return snapshot;
}

function assertUnchanged(documents) {
    for (const snapshot of documents.values()) {
        if (snapshot.document.isClosed || snapshot.document.version !== snapshot.version || snapshot.document.getText() !== snapshot.text) {
            throw new Error(`${snapshot.file}: the document changed. Review a new preview before applying.`);
        }
    }
}

function range(snapshot, start = 0, end = start) {
    return new vscode.Range(snapshot.document.positionAt(start), snapshot.document.positionAt(end));
}

async function inspectProject(folder, definition) {
    const documents = new Map();
    let configuration;
    if (definition.fileConfiguration) {
        const file = definition.fileConfiguration;
        configuration = { ...file, folder, file: CONFIG_FILE };
        documents.set(identity(file.uri), configuration);
    }
    const inspection = await inspectDefinition(definition, { documents, configuration, open: file => openProjectFile(folder, file, documents) });
    for (const entry of inspection.components.flatMap(report => report.entries)) entry.range = range(entry.snapshot, entry.start, entry.end);
    for (const issue of inspection.issues) {
        const snapshot = issue.entry?.snapshot || issue.snapshot;
        issue.uri = snapshot ? snapshot.uri : vscode.Uri.joinPath(folder.uri, ...issue.file.split('/'));
        issue.range = issue.entry ? issue.entry.range : new vscode.Range(0, 0, 0, 0);
    }
    assertUnchanged(documents);
    return { folder, ...inspection };
}

async function ensureWritable(snapshot) {
    if (vscode.workspace.fs.isWritableFileSystem(snapshot.uri.scheme) !== true) throw new Error(`${snapshot.file}: the file system does not confirm write access.`);
    const current = await openProjectFile(snapshot.folder, snapshot.file);
    if (identity(current.uri) !== identity(snapshot.uri)) throw new Error(`${snapshot.file}: the file location changed. Review a new preview.`);
    const stat = current.stat;
    if (stat.permissions & vscode.FilePermission.Readonly) throw new Error(`${snapshot.file}: the file is read-only.`);
    if (snapshot.uri.scheme === 'file') await fs.access(snapshot.uri.fsPath, constants.W_OK);
    if (stat.mtime !== snapshot.stat.mtime || stat.size !== snapshot.stat.size) throw new Error(`${snapshot.file}: the file changed on disk. Review a new preview.`);
}

async function planChanges(folder, definition, requests) {
    if (metadataComponent(definition) && !definition.fileConfiguration) throw new Error('Open Project Configuration to track metadata.version in the project JSON file.');
    const inspection = await inspectProject(folder, definition);
    const plan = planVersions(inspection, requests);
    assertUnchanged(inspection.documents);
    return plan;
}

async function applyChanges(plan, selected = plan.changes) {
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before changing versions.');
    if (!selected.length) return false;
    if (new Set(selected).size !== selected.length || selected.some(change => !plan.changes.includes(change))) throw new Error('Choose changes from the current preview.');
    const affected = new Set(selected.map(change => change.snapshot));
    const inputs = new Set(affected), componentIds = new Set(selected.map(change => change.componentId));
    for (const report of plan.components.filter(report => componentIds.has(report.component.id))) {
        inputs.add(report.entries.find(entry => entry.source).snapshot);
    }
    if (plan.definition.fileConfiguration) inputs.add(plan.documents.get(identity(plan.definition.fileConfiguration.uri)));
    function requireSavedInputs() {
        const dirty = [...inputs].filter(snapshot => snapshot.document.isDirty);
        if (dirty.length) throw new Error(`Save these files first, then review and apply again:\n${dirty.map(snapshot => snapshot.file).join('\n')}`);
    }
    requireSavedInputs();
    for (const snapshot of affected) await ensureWritable(snapshot);
    requireSavedInputs();
    assertUnchanged(plan.documents);
    const texts = validateProjectedChanges(plan, selected);
    const edit = new vscode.WorkspaceEdit();
    for (const change of selected) edit.replace(change.snapshot.uri, change.range, change.replacement);
    if (!await vscode.workspace.applyEdit(edit)) throw new Error('Could not apply the selected changes. Review a new preview.');
    const saved = new Set();
    try {
        for (const snapshot of affected) {
            const document = snapshot.document;
            if (document.isClosed || document.getText() !== texts.get(snapshot)) throw new Error(`${snapshot.file}: the document changed after applying. It was not saved by this operation.`);
            if (document.isDirty && !await document.save()) throw new Error(`${snapshot.file}: could not save the file.`);
            if (document.isClosed || document.isDirty) throw new Error(`${snapshot.file}: saving did not leave a saved document.`);
            saved.add(snapshot);
        }
        const entries = plan.components.flatMap(report => report.entries);
        for (const snapshot of affected) {
            if (snapshot.document.isClosed || snapshot.document.isDirty) throw new Error(`${snapshot.file}: the document changed or closed during saving.`);
            verifyEntries(snapshot.document.getText(), entries.filter(entry => entry.snapshot === snapshot), selected);
        }
    } catch (error) {
        const confirmed = [...saved].filter(snapshot => !snapshot.document.isClosed && !snapshot.document.isDirty);
        const remaining = [...affected].filter(snapshot => !confirmed.includes(snapshot));
        const failure = new Error(`Version edits were applied, but the operation could not be completed.\n${error.message}\nConfirmed saved: ${confirmed.map(snapshot => snapshot.file).join(', ') || 'none'}.\nNot confirmed saved: ${remaining.map(snapshot => snapshot.file).join(', ') || 'none'}.\nReview the files and save any remaining changes before opening a new preview. No changes were rolled back.`);
        failure.changesApplied = true;
        throw failure;
    }
    return true;
}

async function discoverSources(folder) {
    const found = [];
    let skipped = 0;
    const files = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/{package.json,Directory.Build.props,pyproject.toml,VERSION}'), '**/{node_modules,.git,bin,obj,out,dist,build,.venv,venv}/**', 201);
    const truncated = files.length > 200;
    for (const uri of files.slice(0, 200)) {
        try {
            const file = relativeFile(folder, uri);
            const { pattern } = defaultLocation(file);
            const snapshot = await openProjectFile(folder, file);
            const capture = locate(snapshot.text, pattern, file);
            validateVersion(capture.value);
            found.push({ file, pattern, value: capture.value });
        } catch {
            skipped++;
        }
    }
    return { found, truncated, skipped };
}

async function discoverTargets(folder, definition, componentId) {
    const inspection = await inspectProject(folder, definition);
    const report = inspection.components.find(item => item.component.id === componentId);
    if (!report?.version || report.issues.some(issue => issue.severity === 'error')) throw new Error(report?.issues[0]?.message || 'Choose a valid component source.');
    const variants = new Set();
    for (const format of FORMATS) {
        try {
            variants.add(formatVersion(report.version, format));
        } catch { /* Numeric representations are available only for compatible versions. */ }
    }
    const files = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*'), '**/{node_modules,.git,bin,obj,out,dist,build,.venv,venv,coverage}/**', 501);
    const found = [], seen = new Set();
    let skippedFiles = 0, skippedFields = 0;
    for (const uri of files.slice(0, 500)) {
        if (/(?:^|\/)changelog(?:[.-]|$)|(?:^|\/)licen[cs]e(?:[.-]|$)|\.versync\.json$|\.(?:vsix|lock|png|jpg|gif|ico|pdf|zip|exe|dll)$/i.test(uri.path)) continue;
        let file, snapshot;
        try {
            file = relativeFile(folder, uri);
            if (file.toLowerCase() === CONFIG_FILE) continue;
            snapshot = await openProjectFile(folder, file, new Map(inspection.documents));
        } catch { skippedFiles++; continue; }
        const candidates = [];
        for (const value of variants) {
            let cursor = 0;
            while (cursor < snapshot.text.length) {
                const start = snapshot.text.indexOf(value, cursor);
                if (start < 0) break;
                const end = start + value.length;
                cursor = end;
                const badge = /https:\/\/(?:img\.)?shields\.io\/badge\/[^\s)]*$/.test(snapshot.text.slice(Math.max(0, start - 512), start));
                if (/[\w.+-]/.test(snapshot.text[start - 1] || '') || /[\w.+]/.test(snapshot.text[end] || '') ||
                    snapshot.text[end] === '-' && !badge) continue;
                candidates.push({ start, end, value });
            }
        }
        candidates.sort((a, b) => b.value.length - a.value.length);
        const claimed = [];
        for (const candidate of candidates) {
            if (claimed.some(span => candidate.start < span.end && span.start < candidate.end)) continue;
            claimed.push(candidate);
            if (inspection.components.some(item => item.entries.some(entry => identity(entry.snapshot.uri) === identity(snapshot.uri) && candidate.start < entry.end && entry.start < candidate.end))) continue;
            try {
                const pattern = selectionPattern(snapshot.text, candidate.start, candidate.end);
                const key = file + '\n' + pattern;
                if (seen.has(key)) continue;
                seen.add(key);
                const position = snapshot.document.positionAt(candidate.start);
                found.push({ file, pattern, value: candidate.value, line: position.line + 1,
                    context: snapshot.document.lineAt(position.line).text.trim(), snapshot });
            } catch { skippedFields++; }
            if (found.length >= 200) {
                assertUnchanged(inspection.documents);
                return { found, skippedFiles, skippedFields, limit: 'fields', inspection };
            }
        }
    }
    assertUnchanged(inspection.documents);
    return { found, skippedFiles, skippedFields, limit: files.length > 500 ? 'files' : null, inspection };
}

module.exports = { identity, relativeFile, openProjectFile, assertUnchanged, inspectProject, planChanges, applyChanges, discoverSources, discoverTargets, validateProjectedChanges };
