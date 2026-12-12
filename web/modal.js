// Opening a dialog without an initial focus (the owner, 12 December 2026): showModal() puts the focus on the first button
// or field inside, which is outlined (and, on a phone, a field opens the keyboard) before the player has done anything.
// The dialog itself takes the focus instead: the keys still reach it (Escape closes it, Tab goes to its first control), and
// nothing shows. No imports: saves.js, which the server also loads, uses it.
export function openModal(dialog) {
  if (dialog.open) return;
  dialog.showModal();
  dialog.tabIndex = -1;
  dialog.focus({ preventScroll: true });
}
