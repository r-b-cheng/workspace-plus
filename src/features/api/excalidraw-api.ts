import { callCommand } from './tauri-client';

export function saveExcalidrawFile(json: string) {
  return callCommand<boolean>('save_excalidraw_file', { json });
}
