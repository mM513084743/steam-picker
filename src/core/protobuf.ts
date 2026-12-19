/**
 * 最小 protobuf wire-format 编解码器。
 * 只用于 Steam 商店网关的少量消息，不依赖 .proto 代码生成。
 */

export interface ProtoFieldEntry {
  wire: number;
  value?: bigint;
  bytes?: Uint8Array;
}

export type ProtoFields = Map<number, ProtoFieldEntry[]>;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

export function encodeVarint(value: bigint | number | string): number[] {
  let v = BigInt(value);
  if (v < 0n) throw new Error('varint 不支持负数');
  const bytes: number[] = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    bytes.push(b);
  } while (v);
  return bytes;
}

export function fieldTag(field: number, wire: number): number[] {
  return encodeVarint((BigInt(field) << 3n) | BigInt(wire));
}

export function varintField(field: number, value: bigint | number | string): number[] {
  return [...fieldTag(field, 0), ...encodeVarint(value)];
}

export function boolField(field: number, value: boolean): number[] {
  return varintField(field, value ? 1 : 0);
}

export function fixed64Field(field: number, value: bigint | number | string): number[] {
  let v = BigInt(value);
  const bytes = [...fieldTag(field, 1)];
  for (let i = 0; i < 8; i++) {
    bytes.push(Number(v & 0xffn));
    v >>= 8n;
  }
  return bytes;
}

export function stringField(field: number, value: string): number[] {
  const data = textEncoder.encode(value);
  return [...fieldTag(field, 2), ...encodeVarint(data.length), ...data];
}

export function messageField(field: number, payload: Uint8Array | number[]): number[] {
  return [...fieldTag(field, 2), ...encodeVarint(payload.length), ...payload];
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function decodeMessage(bytes: Uint8Array): ProtoFields {
  const fields: ProtoFields = new Map();
  let pos = 0;

  function readVarint(): bigint {
    let result = 0n;
    let shift = 0n;
    while (pos < bytes.length) {
      const b = bytes[pos++];
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return result;
      shift += 7n;
      if (shift > 70n) throw new Error('protobuf varint 过长');
    }
    throw new Error('protobuf varint 被截断');
  }

  while (pos < bytes.length) {
    const tag = readVarint();
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    let entry: ProtoFieldEntry;
    if (wire === 0) {
      entry = { wire, value: readVarint() };
    } else if (wire === 1) {
      if (pos + 8 > bytes.length) throw new Error('protobuf fixed64 被截断');
      const raw = bytes.subarray(pos, pos + 8);
      pos += 8;
      let value = 0n;
      for (let i = 7; i >= 0; i--) value = (value << 8n) | BigInt(raw[i]);
      entry = { wire, value, bytes: raw };
    } else if (wire === 2) {
      const len = Number(readVarint());
      if (!Number.isFinite(len) || len < 0 || pos + len > bytes.length) {
        throw new Error('protobuf 长度字段被截断');
      }
      entry = { wire, bytes: bytes.subarray(pos, pos + len) };
      pos += len;
    } else if (wire === 5) {
      if (pos + 4 > bytes.length) throw new Error('protobuf fixed32 被截断');
      entry = { wire, bytes: bytes.subarray(pos, pos + 4) };
      pos += 4;
    } else {
      throw new Error(`不支持的 protobuf wire type ${wire}`);
    }
    const list = fields.get(field);
    if (list) list.push(entry);
    else fields.set(field, [entry]);
  }
  return fields;
}

export function firstVarint(fields: ProtoFields, field: number, fallback: bigint | null = null): bigint | null {
  for (const entry of fields.get(field) ?? []) {
    if ((entry.wire === 0 || entry.wire === 1) && entry.value !== undefined) return entry.value;
  }
  return fallback;
}

export function firstString(fields: ProtoFields, field: number, fallback = ''): string {
  for (const entry of fields.get(field) ?? []) {
    if (entry.wire === 2 && entry.bytes) return textDecoder.decode(entry.bytes);
  }
  return fallback;
}

export function repeatedStrings(fields: ProtoFields, field: number): string[] {
  const out: string[] = [];
  for (const entry of fields.get(field) ?? []) {
    if (entry.wire === 2 && entry.bytes) out.push(textDecoder.decode(entry.bytes));
  }
  return out;
}

/**
 * 解析 repeated (fixed64/varint) SteamID 列表；同时兼容 packed 编码。
 * 返回十进制字符串，避免 64 位整数精度丢失。
 */
export function repeatedIds(fields: ProtoFields, field: number): string[] {
  const ids: string[] = [];
  for (const entry of fields.get(field) ?? []) {
    if (entry.wire === 0 || entry.wire === 1) {
      if (entry.value !== undefined) ids.push(entry.value.toString());
    } else if (entry.wire === 2 && entry.bytes) {
      const raw = entry.bytes;
      let parsedFixed: string[] = [];
      if (raw.length > 0 && raw.length % 8 === 0) {
        for (let i = 0; i < raw.length; i += 8) {
          let v = 0n;
          for (let j = 7; j >= 0; j--) v = (v << 8n) | BigInt(raw[i + j]);
          parsedFixed.push(v.toString());
        }
      }
      const looksLikeSteamIds = parsedFixed.length > 0 && parsedFixed.every((id) => /^7656\d{13}$/.test(id));
      if (looksLikeSteamIds) {
        ids.push(...parsedFixed);
      } else {
        // 可能是 packed varint；也兼容单个 varint 外层用 length-delimited 包裹的情况。
        let pos = 0;
        while (pos < raw.length) {
          let result = 0n;
          let shift = 0n;
          let complete = false;
          while (pos < raw.length) {
            const b = raw[pos++];
            result |= BigInt(b & 0x7f) << shift;
            if (!(b & 0x80)) {
              complete = true;
              break;
            }
            shift += 7n;
          }
          if (!complete) break;
          ids.push(result.toString());
        }
      }
    }
  }
  return ids;
}
