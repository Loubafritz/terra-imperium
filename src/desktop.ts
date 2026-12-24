// Passerelle vers l'application de bureau (Electron) : état des mises à jour et actions.
// Dans le navigateur, `window.terraDesktop` n'existe pas et ces fonctions ne sont pas utilisées.

export type UpdateStatus =
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }
  | { state: 'unsupported'; message: string };

export interface DesktopBridge {
  platform: string;
  getVersion(): Promise<string>;
  checkForUpdates(): Promise<void>;
  installUpdate(): void;
  quit(): void;
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void;
}

declare global {
  interface Window {
    terraDesktop?: DesktopBridge;
  }
}

export function getDesktop(): DesktopBridge | null {
  return window.terraDesktop ?? null;
}
