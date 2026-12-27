/**
 * Opens a page with a full load instead of a quick switch. Used when the person or their
 * organisation changes, so that nothing loaded before stays in the browser's memory.
 */
export function openFresh(path: string) {
  window.location.assign(path)
}
