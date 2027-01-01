/* SPDX-License-Identifier: MIT */
'use strict';

const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const { agentTargets, inspectTarget, prepareChange, commitChange, snippet } = require('../backend/agents');

const PROPOSED = 'agents.proposed';
const SHARING = 'shareWithExtensions';

const itemName = target => target.kind === 'hook' ? 'hook' : 'instructions';

function describeState(target, state) {
    if (state.error) return 'cannot be read';
    if (state.installed) return `${itemName(target)} added`;
    return state.exists ? `exists, ${itemName(target)} will be added` : 'will be created';
}

async function openFile(file) {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)), { preview: false });
}

function requireSaved(file) {
    const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
    if (vscode.workspace.textDocuments.some(document => document.isDirty && document.uri.scheme === 'file' && normalize(document.uri.fsPath) === normalize(file))) {
        throw new Error(`Save ${file} first.`);
    }
}

function createAgents(context) {
    let proposalChecked = false;

    async function add(target) {
        if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before setting up agents.');
        const name = itemName(target);
        let change;
        try {
            requireSaved(target.path);
            change = await prepareChange(target, true);
        } catch (error) {
            const choice = await vscode.window.showWarningMessage(`Versync: ${target.path} was not changed. ${error.message}`, 'Copy Text to Paste', 'Copy Path');
            if (choice) await vscode.env.clipboard.writeText(choice === 'Copy Path' ? target.path : snippet(target));
            return;
        }
        const created = change.before === null;
        const detail = [`${created ? 'Creates' : 'Adds to'}: ${target.path}`,
            ...(target.project ? [target.kind === 'hook' ? 'Git may list this file. Versync does not change .gitignore.' : 'This file is usually shared through Git.'] : []),
            '', 'Text to add:', snippet(target), '', 'Everything else in the file stays the same. Remove it at any time from Manage Project → AI agents.'].join('\n');
        const confirm = name === 'hook' ? 'Add Hook' : 'Add Instructions';
        while (true) {
            const choice = await vscode.window.showInformationMessage(`Add the Versync ${name} for ${target.agent}?`, { modal: true, detail },
                confirm, ...(created ? [] : ['Open File']), 'Copy Path');
            if (choice === 'Copy Path') { await vscode.env.clipboard.writeText(target.path); continue; }
            if (choice === 'Open File') {
                await openFile(target.path);
                void vscode.window.showInformationMessage('Nothing was written. To continue, use Manage Project → AI agents.');
                return;
            }
            if (choice !== confirm) return;
            requireSaved(target.path);
            await commitChange(change);
            const next = await vscode.window.showInformationMessage(`Versync ${name} added to ${target.path}`, 'Open File');
            if (next) await openFile(target.path);
            return;
        }
    }

    async function manageInstalled(target) {
        const name = itemName(target);
        const picked = await vscode.window.showQuickPick([
            { label: '$(go-to-file) Open file', action: 'open' }, { label: '$(copy) Copy path', action: 'copy' },
            { label: `$(trash) Remove ${name}`, detail: `Deletes only the Versync ${name} from ${target.path}`, action: 'remove' }
        ], { title: `${target.agent} · ${target.scope}`, placeHolder: target.path });
        if (picked?.action === 'open') await openFile(target.path);
        else if (picked?.action === 'copy') await vscode.env.clipboard.writeText(target.path);
        else if (picked?.action === 'remove') {
            if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before changing agent files.');
            requireSaved(target.path);
            await commitChange(await prepareChange(target, false));
            void vscode.window.showInformationMessage(`Versync ${name} removed from ${target.path}`);
        }
    }

    async function toggleSharing() {
        const configuration = vscode.workspace.getConfiguration('versync'), enabled = configuration.get(SHARING, false);
        const confirm = enabled ? 'Turn Off' : 'Turn On';
        const detail = enabled ? 'Agents in extension panels will no longer inherit the versync command. VS Code terminals keep it.' :
            'Adds the Versync command folder to the PATH shared by the extensions in this VS Code session, so agents in extension panels can run versync. No agent file is changed. It ends when VS Code closes and applies to agent sessions started afterwards.';
        if (await vscode.window.showInformationMessage(`${confirm} versync for extension panels?`, { modal: true, detail }, confirm) !== confirm) return;
        await configuration.update(SHARING, !enabled, vscode.ConfigurationTarget.Global);
    }

    async function choices(targets) {
        return Promise.all(targets.map(async target => {
            const state = await inspectTarget(target);
            return { target, state, description: describeState(target, state),
                detail: `${state.installed ? 'File' : 'Writes to'}: ${target.path}${state.error ? ` (${state.error})` : ''}` };
        }));
    }

    async function manage(folder) {
        const rows = await choices(agentTargets(folder?.uri.scheme === 'file' ? folder.uri.fsPath : undefined));
        const sharing = vscode.workspace.getConfiguration('versync').get(SHARING, false);
        const picked = await vscode.window.showQuickPick([
            ...rows.map(row => ({ label: `$(${row.state.installed ? 'check' : 'circle-large-outline'}) ${row.target.agent} · ${row.target.scope}`, description: row.description, detail: row.detail, row })),
            { label: `$(${sharing ? 'check' : 'circle-large-outline'}) Extension panels · This VS Code session`, detail: 'Writes to: no agent file. Lets agents running in extension panels use versync.', sharing: true }
        ], { title: 'AI agents', placeHolder: 'Choose an agent to add, open or remove. Nothing is written before you confirm.' });
        if (!picked) return;
        if (picked.sharing) return toggleSharing();
        return picked.row.state.installed ? manageInstalled(picked.row.target) : add(picked.row.target);
    }

    async function propose(folder) {
        if (proposalChecked || folder.uri.scheme !== 'file' || !vscode.workspace.isTrusted) return;
        proposalChecked = true;
        if (context.globalState.get(PROPOSED)) return;
        const targets = agentTargets(folder.uri.fsPath).filter(target => target.kind === 'hook');
        const userSettings = targets.find(target => !target.project).path;
        const usesClaude = await fs.stat(path.dirname(userSettings)).then(stat => stat.isDirectory(), () => false);
        const rows = await choices(targets);
        if (!usesClaude || rows.some(row => row.state.installed)) return;
        await context.globalState.update(PROPOSED, true);
        const choice = await vscode.window.showInformationMessage('Versync can add a startup hook to Claude Code\'s settings so it knows the versync command is available. Nothing is written unless you confirm.', 'See Options', 'No Thanks');
        if (choice !== 'See Options') return;
        const picked = await vscode.window.showQuickPick([...rows.map(row => ({ label: row.target.scope, description: row.description, detail: row.detail, row })), { label: 'No thanks', detail: 'Writes nothing' }],
            { title: 'Claude Code startup hook', placeHolder: 'Choose where to add it. The exact text is shown before anything is written.', ignoreFocusOut: true });
        if (picked?.row) await add(picked.row.target);
    }

    return { manage, propose };
}

module.exports = { createAgents };
