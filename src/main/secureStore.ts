import type { SafeStorage } from 'electron';

// Electron's basic_text fallback is not a per-user secret store. Only allow
// the OS keyring backends supported by our Electron version on Linux.
export function canPersistSecrets(storage:Pick<SafeStorage,'isEncryptionAvailable'|'getSelectedStorageBackend'>,
  platform:NodeJS.Platform = process.platform) {
  try {
    if (!storage.isEncryptionAvailable()) return false;
    return platform !== 'linux' ||
      ['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(storage.getSelectedStorageBackend());
  } catch { return false; }
}
