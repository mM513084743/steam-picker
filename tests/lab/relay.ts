import assert from 'node:assert/strict';
import { fixtures } from './saveFixtures';
import { SaveWorkflow, type ArchiveRef } from '../../src/lab/saves/workflow';
import { decodeArchive, sha } from '../../src/lab/saves/archive';
import { resolveKey } from '../../src/lab/saves/paths';

// Only these three synthetic files may cross hosts. Transport is an opaque
// token rather than a path. All writes use a freshly generated sandbox.
function contents(replied: boolean) {
  return new Map([
    ['winDocuments/Garden/第 1 章.sav', Buffer.from(replied ? '第二章\r\n继续' : '第一章\n出发')],
    ['winDocuments/Garden/empty.sav', Buffer.alloc(0)],
    ['userdata/remote/二进制.bin', Buffer.from([0, 128, 255, 92, 0, 13, 10])],
  ]);
}
async function step(action: 'send' | 'reply' | 'finish', token?: string) {
  const { lab, game, source, dest } = fixtures();
  try {
    const plan = action === 'reply' ? dest : source;
    const flow = new SaveWorkflow(lab, () => 'stopped');
    const pathFor = (key: string) => resolveKey(plan, key);
    const first = 'winDocuments/Garden/第 1 章.sav';
    const original = Buffer.from('原进度');
    const identity = { appid: plan.appid, account: plan.device.account };
    const exportCurrent = async () => {
      const [row] = await flow.exportBatch([{ game, device: plan.device }], 'all');
      assert.equal(row.status, 'saved', row.reason);
      assert.equal(row.count, 3);
      const ref = row.archive!;
      return ref.sha256 + '.' + lab.read(ref.relative)!.toString('base64url');
    };
    if (action === 'send') {
      for (const [key, bytes] of contents(false)) lab.write(pathFor(key), bytes);
      return await exportCurrent();
    }
    if (!token || !/^[0-9a-f]{64}\.[A-Za-z0-9_-]{1,4096}$/.test(token)) throw Error('需要模拟存档校验串');
    const [digest, payload] = token.split('.');
    const incoming = Buffer.from(payload, 'base64url');
    if (sha(incoming) !== digest || incoming.toString('base64url') !== payload)
      throw Error('模拟存档传输校验不通过');
    const unpacked = await decodeArchive(incoming, identity, 'save');
    const example = contents(action === 'finish');
    assert.deepEqual(new Map(unpacked.files.map(({ key, bytes }) => [key, bytes])), example);
    const ref: ArchiveRef = { relative: 'archives/1000/901/save/relay.zip', kind: 'save', sha256: digest };
    lab.write(ref.relative, incoming);
    lab.write(pathFor(first), original);
    const preview = await flow.preview(plan, ref);
    assert.deepEqual(preview.overwrite, [first]);
    assert.equal(preview.create.length, 2);
    const result = await flow.restore(plan, ref, { token: preview.token, confirmed: true });
    assert.equal(result.changed, 3);
    for (const [key, bytes] of example) assert.deepEqual(lab.read(pathFor(key)), bytes);
    let reply = '';
    if (action === 'reply') {
      lab.write(pathFor(first), contents(true).get(first)!, true);
      reply = await exportCurrent();
    }
    const back = await flow.preview(plan, result.rollback);
    assert.equal(back.remove.length, 2);
    await flow.restore(plan, result.rollback, { confirmed: true, token: back.token });
    assert.deepEqual(lab.read(pathFor(first)), original);
    for (const key of example.keys()) if (key !== first) assert.equal(lab.read(pathFor(key)), null);
    assert.equal(flow.pendingRecovery(plan), null);
    return action === 'reply'
      ? reply
      : JSON.stringify({ host: process.platform, received: digest, restored: 3, rollback: true });
  } finally {
    lab.dispose();
  }
}

async function run() {
  const [action, token] = process.argv.slice(2);
  if (!action) {
    const start = await step('send');
    const changed = start.slice(0, -1) + (start.endsWith('A') ? 'B' : 'A');
    await assert.rejects(step('reply', changed), /校验不通过/);
    const reply = await step('reply', start);
    await assert.rejects(step('finish', start));
    console.log(await step('finish', reply));
    return;
  }
  if (action !== 'send' && action !== 'reply' && action !== 'finish') throw Error('未知演练阶段');
  console.log(await step(action, token));
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
