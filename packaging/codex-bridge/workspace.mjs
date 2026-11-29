import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { actions } from './actions.mjs';
import { createCommentStore, sha256 } from './comment-store.mjs';

const versionConflict = 'The file differs from the version used for this comment. Save outstanding edits and reread the file before choosing its line.';

function isWithin(root, file) {
  const relative = path.relative(root, file);
  return relative && relative !== '..' && !relative.startsWith('../') && !path.isAbsolute(relative);
}

function lines(document, start, end = start) {
  if (!start || end < start || end > document.lineCount) {
    throw new Error(`Select a valid line range in this ${document.lineCount}-line file.`);
  }
  return new vscode.Range(start - 1, 0, end - 1, document.lineAt(end - 1).text.length);
}

async function savedSnapshot(document, file) {
  const version = document.version;
  if (document.isDirty) {
    throw new Error(versionConflict);
  }
  const bytes = await readFile(file);
  const decoded = await vscode.workspace.decode(bytes, { encoding: document.encoding });
  const normalize = (text) => text.replace(/\r\n?/g, '\n');
  if (document.isDirty || document.version !== version || normalize(decoded) !== normalize(document.getText())) {
    throw new Error(versionConflict);
  }
  return { hash: sha256(bytes), version };
}

export function createEditorWorkspace(root) {
  const store = createCommentStore(root);
  const controller = vscode.comments.createCommentController('moono-codex', 'Codex');
  const threads = new Map();
  let disposed = false;

  async function resolveFile(relative) {
    if (path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.includes('\0')) {
      throw new Error('Enter a file path relative to the open workspace.');
    }
    const candidate = path.resolve(root, relative);
    if (!isWithin(root, candidate)) {
      throw new Error('The requested file is outside the open workspace.');
    }
    const file = await realpath(candidate).catch(() => undefined);
    if (!file || !isWithin(root, file) || !(await stat(file)).isFile()) {
      throw new Error('Choose an existing file inside the open workspace. Symlinks outside the workspace are rejected.');
    }
    return file;
  }

  async function openDocument(file) {
    // Prefer the existing buffer when Explorer reached the file through a symlink.
    const documents = await Promise.all(vscode.workspace.textDocuments
      .filter((document) => document.uri.scheme === 'file' && !document.isClosed)
      .map(async (document) => (await realpath(document.uri.fsPath).catch(() => undefined)) === file
        ? document : undefined));
    return documents.find((document) => document?.isDirty)
      ?? documents.find(Boolean)
      ?? vscode.workspace.openTextDocument(vscode.Uri.file(file));
  }

  async function reveal(document, range) {
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    if (range) {
      editor.selection = new vscode.Selection(range.start, range.end);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
  }

  function display(document, record) {
    const previous = threads.get(record.operation_id);
    if (previous?.document === document) {
      return;
    }
    previous?.thread.dispose();
    const thread = controller.createCommentThread(document.uri, lines(document, record.line), [{
      body: record.text,
      mode: vscode.CommentMode.Preview,
      author: { name: 'Codex' },
    }]);
    thread.canReply = false;
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    threads.set(record.operation_id, { document, thread });
  }

  function hide(document) {
    for (const [id, entry] of threads) {
      if (entry.document === document) {
        entry.thread.dispose();
        threads.delete(id);
      }
    }
  }

  async function restore(document) {
    if (document.uri.scheme !== 'file' || document.isDirty || document.isClosed) {
      return;
    }
    const file = await realpath(document.uri.fsPath).catch(() => undefined);
    if (!file || !isWithin(root, file)) {
      return;
    }
    const records = await store.forFile(path.relative(root, file));
    if (!records.length) {
      return;
    }
    const snapshot = await savedSnapshot(document, file).catch(() => undefined);
    if (disposed || document.isClosed || snapshot?.version !== document.version) {
      return;
    }
    for (const record of records) {
      if (record.expected_sha256 === snapshot.hash && record.line <= document.lineCount) {
        display(document, record);
      }
    }
  }

  const update = (document) => void restore(document).catch((error) => {
    console.warn('Moono could not restore Codex comments', error.message);
  });
  const listeners = [
    vscode.workspace.onDidOpenTextDocument(update),
    vscode.workspace.onDidCloseTextDocument(hide),
    vscode.workspace.onDidSaveTextDocument(update),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length || event.document.isDirty) {
        hide(event.document);
        update(event.document);
      }
    }),
  ];
  vscode.workspace.textDocuments.forEach(update);

  return {
    async handle(action, data) {
      if (disposed) {
        throw new Error('The Moono workspace closed. Reconnect to the target window.');
      }
      if (action !== 'show_file' && action !== 'add_comment') {
        throw new Error('Unknown Moono Editor action.');
      }
      const args = actions[action].schema.parse(data);
      const file = await resolveFile(args.path);
      const document = await openDocument(file);
      if (action === 'show_file') {
        const start = args.start_line ?? args.end_line;
        const range = start ? lines(document, start, args.end_line) : undefined;
        await reveal(document, range);
        return { path: args.path, start_line: start, end_line: args.end_line ?? start };
      }

      if (!args.operation_id) {
        throw new Error('An operation_id is required.');
      }
      const record = { ...args, path: path.relative(root, file) };
      const recorded = await store.exists(record);
      if (!recorded) {
        const before = await savedSnapshot(document, file);
        if (before.hash !== args.expected_sha256) {
          throw new Error(versionConflict);
        }
        lines(document, args.line);
        if (disposed) {
          throw new Error('The Moono workspace closed. Reconnect to the target window.');
        }
        await store.save(record);
      }

      let after;
      try {
        await reveal(document);
        after = await savedSnapshot(document, file);
      } catch (error) {
        return { operation_id: record.operation_id, status: 'saved', message: error.message };
      }
      if (disposed || after.version !== document.version || after.hash !== record.expected_sha256) {
        return { operation_id: record.operation_id, status: 'saved', message: 'Comment saved for the original version of this file.' };
      }
      const range = lines(document, args.line);
      const editor = vscode.window.visibleTextEditors.find((item) => item.document === document);
      if (editor) {
        editor.selection = new vscode.Selection(range.start, range.end);
        editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      }
      display(document, record);
      return { operation_id: record.operation_id, status: 'shown', path: record.path, line: record.line };
    },
    dispose() {
      disposed = true;
      for (const listener of listeners) {
        listener.dispose();
      }
      controller.dispose();
      threads.clear();
    },
  };
}
