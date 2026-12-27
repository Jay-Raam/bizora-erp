/**
 * For forms that write to the books. Enter in a text box usually sends a form, and what is in the
 * books cannot be edited any more. So these are sent only with their button.
 */
export function onlyByButton(event: React.KeyboardEvent<HTMLFormElement>) {
  if (event.key === "Enter" && event.target instanceof HTMLInputElement)
    event.preventDefault()
}
