// "Get started": a prompt to copy, in the dialog and at the end of the page. It names no job, so the
// agent asks for one. The rest is in the instructions it gets at the address in the prompt.
import { $, $as, $$, copyText } from './dom.ts'

export function initGetStarted(): void {
  const dialog = $as(HTMLDialogElement, '#get-started')
  $('#get-started-open').addEventListener('click', () => dialog.showModal())
  for (const button of $$('[data-copy]')) initCopy(button)
}

function initCopy(button: HTMLElement): void {
  const prompt = $(`#${button.dataset.copy}`)
  const status = $(`#${button.dataset.copy}-status`)
  const label = button.textContent

  button.addEventListener('click', async () => {
    // As it reads on the page, without the line breaks in the markup.
    if (await copyText(prompt.innerText.trim())) {
      button.textContent = 'Copied'
      status.textContent = 'Prompt copied.'
    } else {
      // Selected, so that it's one keypress or a long press away.
      getSelection()?.selectAllChildren(prompt)
      button.textContent = 'Copy the selected text'
      status.textContent =
        'Your browser blocked copying. The prompt is selected, so you can copy it.'
    }
    window.setTimeout(() => {
      button.textContent = label
      status.textContent = ''
    }, 4000)
  })
}
