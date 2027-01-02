import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GuardedDirectory } from '../../main/saves/directory';

export { PublicationPending } from '../../main/saves/directory';

// No caller-supplied roots in the lab, including recovery rehearsals.
export class SaveSandbox extends GuardedDirectory {
  constructor() {
    super(fs.mkdtempSync(path.join(os.tmpdir(), 'picker-saves-')));
  }
  dispose() {
    fs.rmSync(this.root, { recursive: true, force: true });
  }
}
