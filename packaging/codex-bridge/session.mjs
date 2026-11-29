import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { createBridgeServer } from './transport.mjs';

const docker = promisify(execFile);
const socketEnvironment = 'MOONO_EDITOR_SOCKET';

async function runDocker(args) {
  try {
    const { stdout } = await docker('docker', args, { timeout: 10_000 });
    return stdout.trim();
  } catch (error) {
    throw new Error(error.stderr?.trim() || error.message);
  }
}

function relativeWithin(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('../') && !path.isAbsolute(relative)
    ? relative
    : undefined;
}

async function inGitCheckout(directory) {
  for (let current = directory; ; current = path.dirname(current)) {
    try {
      const git = path.join(current, '.git');
      const marker = await stat(git);
      // A linked worktree uses a file. An empty .git directory is not a checkout.
      if (marker.isFile() || (marker.isDirectory() && (await stat(path.join(git, 'HEAD'))).isFile())) {
        return true;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    if (current === path.dirname(current)) {
      return false;
    }
  }
}

async function locateMount(container, root) {
  const output = await runDocker(['inspect', '--type', 'container', '--format', '{{json .Mounts}}', container]);
  const mounts = JSON.parse(output);
  const candidates = [];
  for (const mount of mounts) {
    if (mount.Type !== 'bind' || !mount.RW || !path.isAbsolute(mount.Source)) {
      continue;
    }
    const source = await realpath(mount.Source).catch(() => undefined);
    const relative = source && relativeWithin(source, root);
    if (relative === undefined || !source) {
      continue;
    }
    const containerRoot = path.join(mount.Destination, relative);
    const shadowed = mounts.some((other) => other !== mount
      && relativeWithin(mount.Destination, other.Destination)
      && relativeWithin(other.Destination, containerRoot) !== undefined);
    if (!shadowed) {
      candidates.push({ source, relative, containerRoot, destination: mount.Destination });
    }
  }
  candidates.sort((left, right) => right.source.length - left.source.length);
  for (const mount of candidates) {
    if (mount.relative && !(await inGitCheckout(mount.source))) {
      return mount;
    }
  }
  throw new Error(`Bind-mount a writable parent of ${root} into ${container}. Moono needs a shared directory outside the Git checkout for its socket.`);
}

function mcpConfig(mcpPath, containerRoot) {
  return 'mcp_servers.moono_editor={command="node",args=['
    + JSON.stringify(mcpPath) + '],cwd=' + JSON.stringify(containerRoot)
    + ',env_vars=["MOONO_EDITOR_SOCKET"],required=true,tool_timeout_sec=30}';
}

export async function connectSession({ container, root, bundledMcp, handleAction, isCurrent }) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(container)) {
    throw new Error('Set Moono Codex: Container to a valid Docker container name.');
  }
  const mount = await locateMount(container, root);
  if (!isCurrent()) {
    throw new Error('The open workspace changed. Run Moono: Connect Codex again.');
  }
  const directory = await mkdtemp(path.join(mount.source, '.moono-'));
  const hostSocket = path.join(directory, 'editor.sock');
  const containerDirectory = path.join(mount.destination, path.basename(directory));
  const containerSocket = path.join(containerDirectory, 'editor.sock');
  const mcpPath = path.join(containerDirectory, 'editor-mcp.cjs');
  const server = createBridgeServer(async (request) => {
    if (!isCurrent() || request?.root !== mount.containerRoot) {
      throw new Error('The Codex working directory differs from this Moono window. Run Moono: Connect Codex again.');
    }
    if (request.action === 'check') {
      return { connected: true };
    }
    return handleAction(request.action, request.args);
  });
  const close = async () => {
    await server.close();
    await rm(directory, { recursive: true, force: true });
  };

  const execArgs = ['--user', 'codex', '--workdir', mount.containerRoot,
    '-e', `${socketEnvironment}=${containerSocket}`, container];
  try {
    if ([hostSocket, containerSocket].some((socket) => Buffer.byteLength(socket) > 107)) {
      throw new Error('The shared mount path is too long for a Unix socket. Use a shorter mount path.');
    }
    await copyFile(bundledMcp, path.join(directory, 'editor-mcp.cjs'));
    await server.listen(hostSocket);
    await chmod(hostSocket, 0o600);
    await runDocker(['exec', ...execArgs, 'node', mcpPath, '--check']);
    return {
      close,
      terminalArgs: ['exec', '-it', ...execArgs, 'codex', '-c', mcpConfig(mcpPath, mount.containerRoot)],
    };
  } catch (error) {
    await close();
    throw new Error(`Cannot connect ${root} to ${container}. Check Docker Desktop WSL integration, the running container, and access as user codex. ${error.message}`);
  }
}
