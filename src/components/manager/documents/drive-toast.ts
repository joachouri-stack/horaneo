/** Message court en bas de l'écran du Drive (affiché par DriveDragDrop). */
export const DRIVE_TOAST_EVENT = "drive-toast";

export function driveToast(text: string, error = false) {
  window.dispatchEvent(new CustomEvent(DRIVE_TOAST_EVENT, { detail: { text, error } }));
}
