import { realpath } from 'node:fs/promises';
import * as vscode from 'vscode';
import { connectSession } from './session.mjs';
import { createEditorWorkspace } from './workspace.mjs';

let cleanup;

export function activate(context) {
  if (process.platform !== 'linux') {
    context.subscriptions.push(vscode.commands.registerCommand('moono.connectCodex', () => {
      void vscode.window.showErrorMessage('Open your project in a WSL window and install Moono Codex Bridge in WSL.');
    }));
    return;
  }

  let workspace;
  let session;
  let terminal;
  let connecting = false;
  let stopped = false;
  let generation = 0;

  async function closeSession() {
    const previous = session;
    session = undefined;
    terminal = undefined;
    await previous?.close();
  }

  async function setupWorkspace() {
    generation += 1;
    const current = generation;
    workspace?.editor.dispose();
    workspace = undefined;
    await closeSession();
    const folders = vscode.workspace.workspaceFolders;
    if (folders?.length === 1 && folders[0].uri.scheme === 'file') {
      const root = await realpath(folders[0].uri.fsPath);
      if (generation === current && !stopped) {
        workspace = { root, editor: createEditorWorkspace(root) };
      }
    }
  }

  const refresh = () => setupWorkspace().catch((error) => {
    console.warn('Moono workspace setup failed', error.message);
  });
  let ready = refresh();
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      ready = refresh();
    }),
    vscode.window.onDidCloseTerminal((closed) => {
      if (closed === terminal) {
        void closeSession().catch((error) => console.warn('Moono session cleanup failed', error.message));
      }
    }),
    vscode.commands.registerCommand('moono.connectCodex', async () => {
      await ready;
      if (terminal) {
        terminal.show();
        return;
      }
      if (connecting) {
        return;
      }
      if (!workspace) {
        void vscode.window.showErrorMessage('Open one Linux workspace folder in this Moono window.');
        return;
      }
      connecting = true;
      const target = workspace;
      const isCurrent = () => target === workspace && !stopped;
      try {
        const container = vscode.workspace.getConfiguration('moono.codex').get('container', 'ai-agent');
        session = await connectSession({
          container,
          root: target.root,
          bundledMcp: context.asAbsolutePath('editor-mcp.cjs'),
          handleAction: target.editor.handle,
          isCurrent,
        });
        if (!isCurrent()) {
          throw new Error('The open workspace changed. Run Moono: Connect Codex again.');
        }
        terminal = vscode.window.createTerminal({
          name: 'Codex',
          shellPath: 'docker',
          shellArgs: session.terminalArgs,
          cwd: target.root,
          isTransient: true,
        });
        terminal.show();
      } catch (error) {
        await closeSession().catch((cleanupError) => console.warn('Moono session cleanup failed', cleanupError.message));
        void vscode.window.showErrorMessage(error.message);
      } finally {
        connecting = false;
      }
    }),
  );

  cleanup = async () => {
    stopped = true;
    workspace?.editor.dispose();
    await closeSession();
  };
}

export function deactivate() {
  return cleanup?.();
}
