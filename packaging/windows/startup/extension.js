const vscode = require('vscode');

async function activate(context) {
    const layoutKey = 'openedInitialLayout';
    if (!vscode.workspace.isTrusted || context.workspaceState.get(layoutKey)) {
        return;
    }

    await vscode.commands.executeCommand('workbench.view.explorer');
    const terminal = vscode.window.activeTerminal
        ?? vscode.window.terminals[0]
        ?? vscode.window.createTerminal({ location: vscode.TerminalLocation.Panel });
    terminal.show(true);
    await context.workspaceState.update(layoutKey, true);
}

exports.activate = activate;
