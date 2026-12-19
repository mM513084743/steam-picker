import { describe, expect, it } from 'vitest';
import {
  boolField,
  bytesToBase64,
  decodeMessage,
  encodeVarint,
  fieldTag,
  firstString,
  firstVarint,
  fixed64Field,
  messageField,
  repeatedIds,
  repeatedStrings,
  stringField,
  varintField,
} from '../src/core/protobuf';

function bytes(...parts: number[][]): Uint8Array {
  return new Uint8Array(parts.flat());
}

describe('encodeVarint / fieldTag', () => {
  it('编码 0、127、128、300 与 64 位大数', () => {
    expect(encodeVarint(0)).toEqual([0]);
    expect(encodeVarint(127)).toEqual([127]);
    expect(encodeVarint(128)).toEqual([0x80, 0x01]);
    expect(encodeVarint(300)).toEqual([0xac, 0x02]);
    expect(encodeVarint('76561190000000001')).toEqual([0x81, 0xf8, 0x9f, 0xac, 0xf2, 0xff, 0xff, 0x87, 0x01]);
  });

  it('拒绝负数', () => {
    expect(() => encodeVarint(-1)).toThrow();
  });

  it('字段 tag 由 field << 3 | wire 组成', () => {
    expect(fieldTag(1, 0)).toEqual([0x08]);
    expect(fieldTag(2, 1)).toEqual([0x11]);
    expect(fieldTag(10, 2)).toEqual([0x52]);
    expect(fieldTag(16, 0)).toEqual([0x80, 0x01]);
  });
});

describe('decodeMessage / 字段读取', () => {
  it('往返 varint、bool、string、message 与 fixed64', () => {
    const payload = bytes(
      varintField(1, 42),
      boolField(2, true),
      boolField(3, false),
      stringField(4, '半衰期 2'),
      messageField(5, varintField(1, 7)),
      fixed64Field(6, '76561190000000001'),
    );
    const fields = decodeMessage(payload);
    expect(firstVarint(fields, 1)?.toString()).toBe('42');
    expect(firstVarint(fields, 2)).toBe(1n);
    expect(firstVarint(fields, 3)).toBe(0n);
    expect(firstString(fields, 4)).toBe('半衰期 2');
    const nested = fields.get(5)?.[0];
    expect(nested?.wire).toBe(2);
    expect(firstVarint(decodeMessage(nested!.bytes!), 1)).toBe(7n);
    expect(firstVarint(fields, 6)?.toString()).toBe('76561190000000001');
  });

  it('重复字段与默认值', () => {
    const payload = bytes(stringField(1, 'a'), stringField(1, 'b'));
    const fields = decodeMessage(payload);
    expect(repeatedStrings(fields, 1)).toEqual(['a', 'b']);
    expect(firstString(fields, 99, 'fallback')).toBe('fallback');
    expect(firstVarint(fields, 99)).toBeNull();
  });

  it('firstVarint 同时接受 fixed64 wire 与 varint wire', () => {
    const payload = bytes(fixed64Field(1, 5), varintField(2, 6));
    const fields = decodeMessage(payload);
    expect(firstVarint(fields, 1)).toBe(5n);
    expect(firstVarint(fields, 2)).toBe(6n);
  });

  it('repeatedIds 支持单个 varint / fixed64 与 packed 编码', () => {
    const id1 = '76561190000000001';
    const id2 = '76561190000000002';
    const singleVarint = decodeMessage(bytes(varintField(1, id1)));
    expect(repeatedIds(singleVarint, 1)).toEqual([id1]);

    const singleFixed = decodeMessage(bytes(fixed64Field(1, id2)));
    expect(repeatedIds(singleFixed, 1)).toEqual([id2]);

    const packedFixed = new Uint8Array(16);
    const writeFixed = (offset: number, value: bigint) => {
      let v = value;
      for (let i = 0; i < 8; i++) {
        packedFixed[offset + i] = Number(v & 0xffn);
        v >>= 8n;
      }
    };
    writeFixed(0, BigInt(id1));
    writeFixed(8, BigInt(id2));
    const packedFixedMsg = decodeMessage(bytes(messageField(1, [...packedFixed])));
    expect(repeatedIds(packedFixedMsg, 1)).toEqual([id1, id2]);

    const packedVarint = decodeMessage(bytes(messageField(1, [...encodeVarint(id1), ...encodeVarint(id2)])));
    expect(repeatedIds(packedVarint, 1)).toEqual([id1, id2]);
  });

  it('截断或非法数据会抛错', () => {
    expect(() => decodeMessage(new Uint8Array([0x08]))).toThrow(/varint/);
    expect(() => decodeMessage(new Uint8Array([0x09, 1, 2, 3]))).toThrow(/fixed64/);
    expect(() => decodeMessage(new Uint8Array([0x0a, 5, 1, 2]))).toThrow(/长度字段/);
    expect(() => decodeMessage(new Uint8Array([0x0b]))).toThrow(/wire type/);
    expect(() => decodeMessage(new Uint8Array([0x0d, 1, 2]))).toThrow(/fixed32/);
  });

  it('bytesToBase64 对二进制安全', () => {
    expect(bytesToBase64(new Uint8Array([0, 1, 2, 250, 255]))).toBe('AAEC+v8=');
    expect(bytesToBase64(new Uint8Array(0))).toBe('');
  });
});
