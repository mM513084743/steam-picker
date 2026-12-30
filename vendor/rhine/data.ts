import type { ShelfGroup } from '../../src/renderer/shelf/bridge';

export const musicLibrary = true;
export let slotStride = 32;
export let archiveColumns: string[] = [];
export type ArchiveRecord = {
  id: string;
  title: string;
  groupId: number;
  positionInGroup: number;
  album: ShelfGroup['games'][number] & {id: string};
};
export let records: ArchiveRecord[] = [];
let columns: number[][] = [];
let positions: {lane: number; row: number; slot: number}[] = [];

// A game can occur in multiple columns. Its case identity includes the group,
// but the print atlas can still share the same cover URL.
export function setGroups(groups: ShelfGroup[]) {
  records = [];
  positions = [];
  archiveColumns = groups.map(g => g.name);
  slotStride = groups.reduce((n, g) => Math.max(n, 12 + g.games.length), 32);
  columns = groups.map((group, lane) => group.games.map((game, i) => {
    const id = group.id + '/' + game.appid;
    const row = i + 12;
    positions.push({ lane, row, slot: lane * slotStride + row });
    return records.push({ id, groupId: group.id, positionInGroup: i + 1, title: game.title, album: {...game, id} }) - 1;
  }));
}

export function columnFiles(lane: number) { return columns[lane] ?? []; }
export function fileLocation(index: number) { return positions[index] ?? {lane: 0, row: 12, slot: 12}; }
export function fileAtSlot(slot: number) {
  const files = columnFiles(Math.floor(slot / slotStride));
  return files[Math.max(0, Math.min(files.length - 1, slot % slotStride - 12))] ?? -1;
}
