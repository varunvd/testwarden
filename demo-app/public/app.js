// Progressive enhancement only: every flow works without this script.
// v2's "Account" button opens the sign-in dialog; "Cancel" closes it.
document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const opener = target.closest('[data-open-dialog]');
  if (opener) {
    const dialog = document.getElementById(opener.getAttribute('data-open-dialog') ?? '');
    if (dialog instanceof HTMLDialogElement && !dialog.open) dialog.showModal();
    return;
  }

  const closer = target.closest('[data-close-dialog]');
  if (closer) closer.closest('dialog')?.close();
});
