/* SPDX-License-Identifier: MIT */
'use strict';

const vscode = require('vscode');
const { identity, openProjectFile } = require('../backend/project');
const { locate } = require('../backend/locations');

function changedFiles(folder, state) {
    // untrackedChanges is missing from the Git API of older VS Code releases.
    const changes = [...state.indexChanges, ...state.workingTreeChanges, ...(state.untrackedChanges || [])];
    return new Set(changes.map(change => change.uri).filter(uri => {
        const owner = vscode.workspace.getWorkspaceFolder(uri);
        return owner && identity(owner.uri) === identity(folder.uri);
    }).map(identity));
}

function createReminder(context, readDefinition) {
    const observed = new Map(), repositories = new Map(), subscriptions = [];
    let api, connected = false, disposed = false;
    const remindedKey = folder => 'reminded:' + identity(folder.uri);

    async function committedVersions(folder, repository, commit, components) {
        const versions = [];
        for (const { name, source } of components) {
            const snapshot = await openProjectFile(folder, source.file);
            const current = locate(snapshot.text, source.pattern, name).value;
            const file = vscode.Uri.joinPath(folder.uri, ...source.file.split('/')).fsPath;
            if (locate(await repository.show(commit, file), source.pattern, name).value !== current) return [];
            versions.push(current);
        }
        return versions;
    }

    async function remind(folder, repository, commit) {
        let components, versions;
        try {
            ({ components } = await readDefinition(folder));
            versions = await committedVersions(folder, repository, commit, components);
        } catch { return; /* A version that cannot be read now or in the commit leaves nothing to compare. */ }
        // Git can report several changes while the versions are being read.
        if (disposed || !versions.length || observed.get(identity(folder.uri))?.commit !== commit ||
            context.workspaceState.get(remindedKey(folder)) === commit) return;
        void context.workspaceState.update(remindedKey(folder), commit);
        const action = components.every(component => component.rules) ? { title: 'Bump', command: 'versync.bumpVersion' } :
            { title: 'Enter Version', command: 'versync.setVersion' };
        const message = versions.length === 1 ? `Version ${versions[0]} is already committed. Bump the version for these new changes?` :
            'The current versions are already committed. Bump a version for these new changes?';
        const choice = await vscode.window.showWarningMessage(`${folder.name}: ${message}`, action);
        if (choice) await vscode.commands.executeCommand(choice.command, { folder });
    }

    function checkFolder(folder) {
        const key = identity(folder.uri);
        if (!vscode.workspace.getConfiguration('versync', folder.uri).get('versionReminder', false)) { observed.delete(key); return; }
        const repository = api.getRepository(folder.uri), commit = repository?.state.HEAD?.commit;
        if (!commit) return;
        const files = changedFiles(folder, repository.state), previous = observed.get(key);
        // Files left out of a commit, or carried to another branch, are not new changes.
        const leftover = !previous ? new Set() : previous.commit !== commit ? files :
            new Set([...previous.leftover].filter(file => files.has(file)));
        observed.set(key, { commit, leftover });
        if ([...files].every(file => leftover.has(file)) || context.workspaceState.get(remindedKey(folder)) === commit) return;
        void remind(folder, repository, commit);
    }

    function check() {
        if (!api || disposed) return;
        for (const folder of vscode.workspace.workspaceFolders || []) checkFolder(folder);
    }

    function release() {
        for (const subscription of repositories.values()) subscription.dispose();
        repositories.clear();
    }

    function watch(repository) {
        const key = identity(repository.rootUri);
        repositories.get(key)?.dispose();
        repositories.set(key, repository.state.onDidChange(check));
        check();
    }

    function unwatch(repository) {
        const key = identity(repository.rootUri);
        repositories.get(key)?.dispose();
        repositories.delete(key);
    }

    async function connect() {
        const extension = vscode.extensions.getExtension('vscode.git');
        if (!extension || connected) return;
        connected = true;
        let git;
        try { git = await extension.activate(); }
        catch { connected = false; return; }
        if (disposed) return;
        let listeners = [];
        const detach = () => { listeners.forEach(item => item.dispose()); listeners = []; release(); api = undefined; };
        const attach = enabled => {
            detach();
            if (!enabled) return;
            api = git.getAPI(1);
            listeners = [api.onDidOpenRepository(watch), api.onDidCloseRepository(unwatch)];
            api.repositories.forEach(watch);
        };
        // The Git extension fires this event just before its API becomes available.
        subscriptions.push(git.onDidChangeEnablement(() => queueMicrotask(() => { if (!disposed) attach(git.enabled); })), { dispose: detach });
        attach(git.enabled);
    }

    return {
        check,
        start() {
            // VS Code enables its Git extension only once the workspace is trusted.
            subscriptions.push(vscode.extensions.onDidChange(connect));
            void connect();
        },
        dispose() {
            disposed = true;
            subscriptions.forEach(item => item.dispose());
        }
    };
}

module.exports = { createReminder };
