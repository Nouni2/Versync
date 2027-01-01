/* SPDX-License-Identifier: MIT */
'use strict';

const { CONFIG_FILE } = require('./configuration');
const { validateDefinition, metadataComponent } = require('./definition');
const { property } = require('./json');
const { locate, checkOverlaps } = require('./locations');
const { validateVersion, parseVersion, formatVersion } = require('./version');

function readEntry(text, entry) {
    return entry.metadata ? property(text, ['metadata', 'version']) : locate(text, entry.pattern, entry.caption);
}

function changeFor(entry, changes) {
    return changes.find(change => change.componentId === entry.componentId && change.source === entry.source && change.index === entry.index);
}

// The host supplies open(file), the documents map it fills and, when the setup comes from a file, that file's snapshot.
async function inspectDefinition(definition, host) {
    validateDefinition(definition);
    const result = { definition, documents: host.documents, components: [], issues: [] };
    for (const component of definition.components) {
        const report = { component, version: undefined, entries: [], issues: [] };
        result.components.push(report);
        const locations = [{ ...component.source, source: true }, ...component.targets.map((target, index) => ({ ...target, source: false, index }))];
        for (const location of locations) {
            const caption = `${component.name} ${location.source ? 'source' : 'target ' + (location.index + 1)} (${location.file})`;
            try {
                const snapshot = await host.open(location.file);
                const capture = locate(snapshot.text, location.pattern, caption);
                report.entries.push({ ...location, ...capture, caption, componentId: component.id, snapshot });
            } catch (error) {
                const message = error.message.startsWith(caption + ':') ? error.message : `${caption}: ${error.message}`;
                report.issues.push({ severity: 'error', message, file: location.file });
            }
        }
        const source = report.entries.find(entry => entry.source);
        if (source) {
            try {
                validateVersion(source.value);
                if (component.rules) parseVersion(source.value);
                report.version = source.value;
            } catch (error) {
                report.issues.push({ severity: 'error', message: `${component.name}: ${error.message}`, file: source.file, entry: source });
            }
        }
        if (host.configuration && metadataComponent(definition)?.id === component.id) {
            const { start, end, value } = property(host.configuration.text, ['metadata', 'version']);
            report.entries.push({ file: CONFIG_FILE, metadata: true, source: false, index: 'metadata', format: 'plain',
                caption: `${component.name} metadata.version (${CONFIG_FILE})`, componentId: component.id,
                start, end, value, snapshot: host.configuration });
        }
        if (report.version) {
            for (const entry of report.entries.filter(item => !item.source)) {
                try {
                    entry.expected = formatVersion(report.version, entry.format);
                    if (entry.value !== entry.expected) report.issues.push({ severity: 'warning', message: `${entry.caption}: expected ${JSON.stringify(entry.expected)}, found ${JSON.stringify(entry.value)}.`, file: entry.file, entry });
                } catch (error) {
                    report.issues.push({ severity: 'error', message: `${entry.caption}: ${error.message}`, file: entry.file, entry });
                }
            }
        }
        result.issues.push(...report.issues);
    }
    const entries = result.components.flatMap(report => report.entries);
    for (const snapshot of result.documents.values()) {
        try { checkOverlaps(entries.filter(entry => entry.snapshot === snapshot), snapshot.file); }
        catch (error) { result.issues.push({ severity: 'error', message: error.message, file: snapshot.file, snapshot }); }
    }
    return result;
}

function validateProjectedChanges(inspection, changes) {
    const texts = new Map();
    for (const snapshot of inspection.documents.values()) {
        const edits = changes.filter(change => change.snapshot === snapshot).sort((a, b) => b.start - a.start);
        if (!edits.length) continue;
        let text = snapshot.text;
        for (const edit of edits) text = text.slice(0, edit.start) + edit.replacement + text.slice(edit.end);
        for (const entry of inspection.components.flatMap(report => report.entries).filter(entry => entry.snapshot === snapshot)) {
            const change = changeFor(entry, edits);
            const expected = change ? change.next : entry.value;
            const offset = edits.filter(edit => edit.end <= entry.start).reduce((sum, edit) => sum + edit.replacement.length - (edit.end - edit.start), 0);
            const projected = readEntry(text, entry);
            const length = entry.metadata ? JSON.stringify(expected).length : expected.length;
            if (projected.value !== expected || projected.start !== entry.start + offset || projected.end !== entry.start + offset + length) {
                throw new Error(`${entry.caption}: its pattern would no longer identify the same field after this update. Edit the pattern first.`);
            }
        }
        texts.set(snapshot, text);
    }
    return texts;
}

function planVersions(inspection, requests) {
    if (!Array.isArray(requests) || !requests.length) throw new Error('Choose at least one component.');
    const error = inspection.issues.find(issue => issue.severity === 'error');
    if (error) throw new Error(error.message);
    const changes = [], ids = new Set(), versions = [];
    for (const request of requests) {
        if (ids.has(request.id)) throw new Error('A component was selected more than once.');
        ids.add(request.id);
        const report = inspection.components.find(item => item.component.id === request.id);
        if (!report) throw new Error('The selected component no longer exists.');
        if (report.version !== request.previous) throw new Error(`${report.component.name}: the source version changed. Reopen the version action.`);
        validateVersion(request.next);
        if (report.component.rules) parseVersion(request.next);
        versions.push({ name: report.component.name, previous: report.version, next: request.next });
        for (const entry of report.entries) {
            const next = entry.source ? request.next : formatVersion(request.next, entry.format);
            if (entry.value !== next) changes.push({ ...entry, next, replacement: entry.metadata ? JSON.stringify(next) : next });
        }
    }
    validateProjectedChanges(inspection, changes);
    return { ...inspection, changes, versions };
}

function verifyEntries(text, entries, changes) {
    for (const entry of entries) {
        const change = changeFor(entry, changes);
        const expected = change ? change.next : entry.value;
        if (readEntry(text, entry).value !== expected) throw new Error(`${entry.caption}: the version changed during saving. Review the saved file.`);
    }
}

module.exports = { inspectDefinition, validateProjectedChanges, planVersions, verifyEntries };
