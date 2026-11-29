import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { actions } from './actions.mjs';

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function createCommentStore(root) {
  const xdgHome = process.env.XDG_DATA_HOME;
  const dataHome = xdgHome && path.isAbsolute(xdgHome) ? xdgHome : path.join(os.homedir(), '.local', 'share');
  const directory = path.join(dataHome, 'moono-editor', 'comments', sha256(root));

  async function read(operationId) {
    try {
      const contents = await readFile(path.join(directory, `${operationId}.json`), 'utf8');
      return actions.add_comment.schema.required({ operation_id: true }).parse(JSON.parse(contents));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }

  function check(existing, record) {
    if (!isDeepStrictEqual(existing, record)) {
      throw new Error('This operation_id already belongs to another Codex comment.');
    }
  }

  return {
    async exists(record) {
      const existing = await read(record.operation_id);
      if (existing) {
        check(existing, record);
      }
      return Boolean(existing);
    },

    async save(record) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const finalPath = path.join(directory, `${record.operation_id}.json`);
      const temporaryPath = path.join(directory, `.${randomUUID()}.tmp`);
      try {
        await writeFile(temporaryPath, JSON.stringify(record) + '\n', { flag: 'wx', mode: 0o600 });
        await link(temporaryPath, finalPath);
      } catch (error) {
        if (error.code !== 'EEXIST' || !(await this.exists(record))) {
          throw error;
        }
      } finally {
        await unlink(temporaryPath).catch(() => {});
      }
    },

    async forFile(relativePath) {
      const entries = await readdir(directory).catch((error) => {
        if (error.code === 'ENOENT') {
          return [];
        }
        throw error;
      });
      const records = [];
      for (const entry of entries) {
        const id = entry.endsWith('.json') && entry.slice(0, -5);
        if (id && actions.add_comment.schema.shape.operation_id.safeParse(id).success) {
          const record = await read(id).catch((error) => {
            console.warn('Moono could not read comment', id, error.message);
          });
          if (record?.path === relativePath) {
            records.push(record);
          }
        }
      }
      return records;
    },
  };
}
