// "Try it with your agent": a prompt to copy. The agent does the rest, from the instructions it gets
// at the address in the prompt: it makes a workspace, runs the job and hands back a link to watch.
import { $, $as, $$, copyText } from './dom.ts'

export function initTryIt(): void {
  const dialog = $as(HTMLDialogElement, '#try')
  const prompt = $('#try-prompt')
  const button = $('#try-copy')
  const status = $('#try-status')
  const label = button.textContent

  for (const opener of $$('[data-open-try]')) {
    opener.addEventListener('click', () => dialog.showModal())
  }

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
