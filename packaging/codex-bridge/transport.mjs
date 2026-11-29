import { createConnection, createServer } from 'node:net';

const frameLimit = 64 * 1024;
const requestTimeout = 20_000;

function readFrame(socket, onFrame, onError) {
  let data = '';
  socket.setEncoding('utf8');
  socket.setTimeout(requestTimeout, () => {
    onError(new Error('Moono Editor request timed out.'));
    socket.destroy();
  });
  socket.once('error', onError);
  socket.on('data', (chunk) => {
    data += chunk;
    if (Buffer.byteLength(data) > frameLimit) {
      onError(new Error('Moono Editor message is too large.'));
      socket.destroy();
      return;
    }
    if (!data.endsWith('\n')) {
      return;
    }

    socket.removeAllListeners('data');
    let value;
    try {
      value = JSON.parse(data);
    } catch (error) {
      onError(error);
      socket.destroy();
      return;
    }
    onFrame(value);
  });
}

export function createBridgeServer(handleRequest) {
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    readFrame(socket, async (request) => {
      try {
        socket.end(JSON.stringify({ result: await handleRequest(request) }) + '\n');
      } catch (error) {
        socket.end(JSON.stringify({ error: error.message }) + '\n');
      }
    }, () => socket.destroy());
  });
  return {
    async listen(socketPath) {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(socketPath, resolve);
      });
    },
    close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

export async function requestWindow(socketPath, request) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    socket.once('close', () => reject(new Error('Moono Editor connection closed.')));
    socket.once('connect', () => socket.write(JSON.stringify(request) + '\n'));
    readFrame(socket, (response) => {
      socket.end();
      resolve(response);
    }, reject);
  });
}
