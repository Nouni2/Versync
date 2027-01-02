/* SPDX-License-Identifier: MIT */
'use strict';

const path = require('node:path');
const vscode = require('vscode');
const { createController } = require('./frontend/controller');

function provideCommand(context) {
    const cli = path.join(context.extensionPath, 'src', 'cli'), bin = path.join(cli, 'bin');
    const variables = { VERSYNC_NODE: process.execPath, VERSYNC_CLI: path.join(cli, 'index.js') };
    const terminals = context.environmentVariableCollection;
    // Login shells can rebuild PATH after the terminal starts. Shell integration is skipped on Windows,
    // where Git Bash would receive an unconverted Windows path in its colon-separated PATH.
    const options = { applyAtProcessCreation: true, applyAtShellIntegration: process.platform !== 'win32' };
    terminals.description = 'Adds the versync command';
    for (const [name, value] of Object.entries(variables)) terminals.replace(name, value, options);
    terminals.append('PATH', path.delimiter + bin, options);

    let shared = false;
    function updateSharing() {
        const enabled = vscode.workspace.getConfiguration('versync').get('shareWithExtensions', false);
        if (enabled === shared) return;
        shared = enabled;
        const folders = (process.env.PATH || '').split(path.delimiter).filter(folder => folder !== bin);
        process.env.PATH = (enabled ? [...folders, bin] : folders).join(path.delimiter);
        for (const [name, value] of Object.entries(variables)) {
            if (enabled) process.env[name] = value;
            else delete process.env[name];
        }
    }
    updateSharing();
    return updateSharing;
}

function activate(context) {
    const updateSharing = provideCommand(context);
    const controller = createController(context);
    context.subscriptions.push(controller);
    for (const [name, handler] of Object.entries(controller.commands)) {
        context.subscriptions.push(vscode.commands.registerCommand(name, handler));
    }
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(event => controller.changed(event.document.uri)),
        vscode.workspace.onDidSaveTextDocument(document => controller.changed(document.uri)),
        vscode.workspace.onDidCloseTextDocument(document => controller.changed(document.uri)),
        vscode.workspace.onDidRenameFiles(event => event.files.forEach(file => { controller.changed(file.oldUri); controller.changed(file.newUri); })),
        vscode.workspace.onDidCreateFiles(event => event.files.forEach(controller.changed)),
        vscode.workspace.onDidDeleteFiles(event => event.files.forEach(controller.changed)),
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('versync.statusBarPrefix')) controller.render();
            if (event.affectsConfiguration('versync.versionReminder')) controller.checkReminder();
            if (event.affectsConfiguration('versync.shareWithExtensions')) updateSharing();
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(controller.workspaceFoldersChanged),
        vscode.window.onDidChangeActiveTextEditor(controller.render)
    );
    controller.start();
}

module.exports = { activate };
