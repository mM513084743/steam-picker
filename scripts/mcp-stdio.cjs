'use strict';
// This file is executed in Node mode by the selected MCP client. It cannot
// load the desktop database or start Steam. stdout is reserved for stdio MCP.
const { createConnection } = require('node:net');
const { createHmac } = require('node:crypto');
const endpoint = process.env.STEAM_PICKER_PIPE;
const secret = process.env.STEAM_PICKER_GRANT;
delete process.env.STEAM_PICKER_PIPE;
delete process.env.STEAM_PICKER_GRANT;

const local = process.platform === 'win32'
  ? /^\\\\\.\\pipe\\steam-picker-[a-f0-9]{32}$/
  : /^\/tmp\/steam-picker-[a-zA-Z0-9]{6}\/query\.sock$/;
if (process.argv.length !== 2 || !endpoint || !local.test(endpoint) || !secret || !/^[a-f0-9]{64}$/.test(secret)) {
  console.error('请从抽选器取得本次客户端配置。');
  process.exit(2);
}
const socket = createConnection({path:endpoint});
const fail = () => { socket.destroy(); process.exit(1); };
socket.on('error',fail);
process.stdout.on('error',fail);
process.stdin.on('error',fail);
socket.setTimeout(6000,fail);
socket.once('close',()=>process.exit(0));
let pending = '';
function challenge(chunk) {
  pending += chunk.toString('ascii');
  if (pending.length<65) return;
  if (!/^[a-f0-9]{64}\n$/.test(pending) || pending.length!==65) return fail();
  socket.off('data',challenge);
  const proof = createHmac('sha256',Buffer.from(secret,'hex')).update(pending.trim()).digest('hex');
  socket.write(proof+'\n');
  socket.setTimeout(0);
  socket.pipe(process.stdout);
  process.stdin.pipe(socket);
}
socket.on('data',challenge);
