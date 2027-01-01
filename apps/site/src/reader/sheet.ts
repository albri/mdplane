// A sheet that comes up from the bottom of a phone's screen, with what the sidebar has on a wider one.
// It goes when it's pulled down, when what's behind it is pressed and when something in it is picked.
import { html, type TemplateResult } from 'lit-html'
import { $$ } from '../dom.ts'

// Far enough to let it go, in pixels, or fast enough, in pixels a millisecond.
const FAR = 90
const FAST = 0.5

export class Sheet {
  private readonly root: HTMLElement
  // Where a finger that may pull it came down, and when.
  private pull: { y: number; at: number; far: number } | null = null

  constructor(root: HTMLElement) {
    this.root = root
  }

  private get dialog(): HTMLDialogElement | null {
    return this.root.querySelector<HTMLDialogElement>('dialog.rd-sheet')
  }

  template(label: string, content: unknown, closed: () => void): TemplateResult {
    return html`<dialog
      class="rd-sheet"
      tabindex="-1"
      autofocus
      aria-label=${label}
      @close=${closed}
      @click=${this.press}
      @touchstart=${this.start}
      @touchmove=${this.move}
      @touchend=${this.end}
      @touchcancel=${this.end}
    >
      <div class="sheet-in">
        <button type="button" class="sheet-grab" aria-label="Close" @click=${() => this.close()}>
          <i></i>
        </button>
        <div class="sheet-body">${content}</div>
      </div>
    </dialog>`
  }

  readonly open = ({ currentTarget }: Event): void => {
    // Closing gives the focus back to what had it, and Safari doesn't focus a button it's clicked on.
    if (currentTarget instanceof HTMLElement) currentTarget.focus({ preventScroll: true })
    this.dialog?.showModal()
  }

  close(): void {
    this.dialog?.close()
  }

  private readonly press = ({ target }: Event): void => {
    if (!(target instanceof Element)) return
    // What's behind the sheet counts as the dialog itself. A folder opens to its files, so it stays.
    if (target.matches('dialog') || target.closest('.side-row:not([aria-expanded])')) this.close()
  }

  private readonly start = ({ target, touches, timeStamp }: TouchEvent): void => {
    const [touch, second] = touches
    if (!touch || second || !(target instanceof Element)) return
    // Scrolled down, a pull scrolls it back up first.
    const scrolled = $$('.sheet-body', this.root).some(({ scrollTop }) => scrollTop > 0)
    if (scrolled && !target.closest('.sheet-grab')) return
    this.pull = { y: touch.clientY, at: timeStamp, far: 0 }
  }

  private readonly move = (event: TouchEvent): void => {
    const { dialog, pull } = this
    const [touch] = event.touches
    if (!dialog || !pull || !touch) return
    const far = touch.clientY - pull.y
    if (far <= 0 && pull.far === 0) {
      this.pull = null
      return
    }
    // The browser would scroll what's in it instead.
    if (event.cancelable) event.preventDefault()
    pull.far = Math.max(1, far)
    dialog.dataset.pulled = ''
    dialog.style.translate = `0 ${pull.far}px`
  }

  private readonly end = ({ type, timeStamp }: TouchEvent): void => {
    const { dialog, pull } = this
    this.pull = null
    if (!dialog || !pull || pull.far === 0) return
    delete dialog.dataset.pulled
    // From where it is, since that's where the next change to its place starts.
    dialog.getBoundingClientRect()
    dialog.style.translate = ''
    const fast = pull.far / Math.max(1, timeStamp - pull.at) > FAST
    if (type === 'touchend' && (pull.far > FAR || fast)) dialog.close()
  }
}
