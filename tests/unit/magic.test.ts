import { describe, expect, it } from 'vitest';
import { hasPdfMagic, hasRarMagic, hasZipMagic } from '../../src/lib/magic';

const bytes = (...values: number[]) => new Uint8Array(values);

describe('detecção por assinatura binária', () => {
  it('reconhece PDF no início e também após até 1024 bytes de lixo', () => {
    expect(hasPdfMagic(bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31))).toBe(true);
    const withJunk = new Uint8Array(1100).fill(0x20);
    withJunk.set([0x25, 0x50, 0x44, 0x46, 0x2d], 900);
    expect(hasPdfMagic(withJunk)).toBe(true);
    const tooFar = new Uint8Array(1100).fill(0x20);
    tooFar.set([0x25, 0x50, 0x44, 0x46, 0x2d], 1030);
    expect(hasPdfMagic(tooFar)).toBe(false);
    expect(hasPdfMagic(bytes(0x25, 0x50, 0x44))).toBe(false);
  });

  it('reconhece ZIP local, vazio e com marcador de divisão', () => {
    expect(hasZipMagic(bytes(0x50, 0x4b, 0x03, 0x04))).toBe(true);
    expect(hasZipMagic(bytes(0x50, 0x4b, 0x05, 0x06))).toBe(true);
    expect(hasZipMagic(bytes(0x50, 0x4b, 0x07, 0x08))).toBe(true);
    expect(hasZipMagic(bytes(0x50, 0x4b, 0x03))).toBe(false);
    expect(hasZipMagic(bytes(0x50, 0x4b, 0x01, 0x02))).toBe(false);
  });

  it('diferencia RAR 1.5–4.x de RAR5 e rejeita assinaturas incompletas', () => {
    expect(hasRarMagic(bytes(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00))).toBe(true);
    expect(hasRarMagic(bytes(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00))).toBe(true);
    expect(hasRarMagic(bytes(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01))).toBe(false);
    expect(hasRarMagic(bytes(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x02, 0x00))).toBe(false);
    expect(hasRarMagic(bytes(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07))).toBe(false);
    expect(hasRarMagic(bytes(0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00))).toBe(false);
  });
});
