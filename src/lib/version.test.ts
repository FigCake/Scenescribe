import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import conf from '../../src-tauri/tauri.conf.json';
import cargoToml from '../../src-tauri/Cargo.toml?raw';
import { isNewer } from './version';

describe('Version comparison', () => {
  it('Compares number by number', () => {
    expect(isNewer('0.2.0', '0.1.9')).toBe(true);
    expect(isNewer('0.10.0', '0.9.0')).toBe(true);
    expect(isNewer('v1.0', '0.9.9')).toBe(true);
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('0.1.0', '0.2.0')).toBe(false);
    expect(isNewer('garbage', '0.1.0')).toBe(false);
  });

  it('The app version is set once in package.json, and Rust matches it', () => {
    const cargo = /^version = "(.*)"/m.exec(cargoToml)?.[1];
    expect(conf.version).toBe('../package.json');
    expect(cargo).toBe(pkg.version);
  });
});
