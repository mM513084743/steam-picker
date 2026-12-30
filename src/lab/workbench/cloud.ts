import { useState } from 'react';
import { platform } from '../../../tests/lab/catalog';
import type { Cloud } from '../saves/manifest';
import { verifiedSupport } from '../compatibility';

const source = platform();
export function useSupport() {
  const [marks, setMarks] = useState<Record<number, Cloud>>({});
  const list = source.map((row) => ({ ...row, ...verifiedSupport(row, marks[row.appid]) }));
  return {
    list,
    set: (appid: number, cloud: Cloud) => setMarks((old) => ({ ...old, [appid]: cloud })),
    count: list.filter((r) => r.manual).length,
    reset: () => setMarks({}),
  };
}
export type CloudProps = { support: ReturnType<typeof useSupport> };
