import { flushCanvasBeforeClose } from '@/features/canvas/store/canvas-store';

// Native close (including Cmd-Q) and update/relaunch must not race one another.
let exiting = false;

export function beginExit() {
  if (exiting) return false;
  exiting = true;
  return true;
}

export function cancelExit() {
  exiting = false;
}

export function isExiting() {
  return exiting;
}

export async function saveBeforeExit() {
  // Commit the in-place drawing editor before reading the store.
  try {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    return await flushCanvasBeforeClose();
  } catch (error) {
    console.error('Could not save before exit', error);
    return false;
  }
}
