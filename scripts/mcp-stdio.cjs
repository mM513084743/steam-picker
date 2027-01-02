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
// Modern stdio clients (including DSH) probe in a disposable process.
// Do not consume a disconnect-sensitive grant until the real handshake.
let socket;
const fail = () => { socket?.destroy(); process.exit(1); };
const deadline = setTimeout(fail,6000);
let first = Buffer.alloc(0);
process.stdin.once('end',()=>{ if (!socket) process.exit(0); });
process.stdin.on('data',function inspect(chunk) {
  first = Buffer.concat([first,chunk]);
  const end = first.indexOf(10);
  if (end>16384 || (end<0 && first.length>16384)) return fail();
  if (end<0) return;
  process.stdin.pause();
  process.stdin.off('data',inspect);
  let request;
  try { request = JSON.parse(first.subarray(0,end).toString()); } catch { return fail(); }
  if (request?.method==='server/discover') {
    const error = {code:-32601,message:'Method not found'};
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:request.id,error})+'\n',()=>process.exit(0));
    return;
  }
  clearTimeout(deadline);
  socket = createConnection({path:endpoint});
  socket.on('error',fail);
  socket.setTimeout(6000,fail);
  socket.once('close',()=>process.exit(0));
  socket.on('data',challenge);
});
process.stdout.on('error',fail);
process.stdin.on('error',fail);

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
  socket.write(first);
  first = null;
  process.stdin.pipe(socket);
}
