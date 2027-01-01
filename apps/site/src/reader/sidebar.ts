// The files in a workspace and who is working in it. Picking either narrows what the reader shows.
import { html, nothing, type TemplateResult } from 'lit-html'
import { repeat } from 'lit-html/directives/repeat.js'
import { heading } from '../dom.ts'
import { type Agent, folderOf, type Model, titleOf } from '../model.ts'
import { cube } from './blocks.ts'
import { ago, count } from './format.ts'
import { ICONS, menu, searchField } from './parts.ts'
import { doingOf } from './stack.ts'
import { headline } from './words.ts'

// With more files or agents than this, there's a box to find one.
const MANY = 12
// Agents listed until someone asks for the rest, and the most a search lists.
const AGENTS = 8
const FOUND = 40

export type Pick = { scope: string } | { agent: string | null }

type Showing = { scope: string; agent: string | null; pick: (pick: Pick) => void }

// Files by folder, in order. The ones at the top come first, under an empty name.
export function foldersOf(paths: string[]): Map<string, string[]> {
  const folders = new Map<string, string[]>([['', []]])
  for (const path of paths) {
    const folder = folderOf(path)
    folders.set(folder, [...(folders.get(folder) ?? []), path])
  }
  return folders
}

// With too many agents to list, the ones working come first.
function listed(agents: Agent[], everyone: boolean): Agent[] {
  if (agents.length <= AGENTS) return agents
  const ranked = [...agents.filter((a) => a.task), ...agents.filter((a) => !a.task)]
  return everyone ? ranked : ranked.slice(0, AGENTS)
}

// A name in two parts, who it is and the machine it's on, so a long one breaks between them. Read
// out, the parts would have a space between them, so the button says the name whole.
const parted = (name: string) => name.split(/(?=@)/).map((part) => html`<span>${part}</span>`)

export class Sidebar {
  private query = ''
  // Folders whose files are listed. The rest start folded, so 100 files are a dozen rows.
  private readonly unfolded = new Set<string>()
  private everyone = false
  private readonly draw: () => void

  constructor(draw: () => void) {
    this.draw = draw
  }

  template(model: Model, level: number, showing: Showing): TemplateResult {
    const { paths } = model
    const agents = model.agents()
    const query = paths.length > MANY || agents.length > MANY ? this.query : null
    const find = { label: 'Find a file or agent', hint: 'Find', value: query ?? '' }
    return html`${
        query === null
          ? nothing
          : searchField(find, (text) => {
              this.query = text
              this.draw()
            })
      }
      <nav class="lists" aria-label="Files and agents">
        ${this.files(model, paths, query ?? '', level, showing)}
        ${agents.length > 0 ? this.agents(model, agents, query ?? '', level, showing) : nothing}
      </nav>`
  }

  private files(
    model: Model,
    paths: string[],
    query: string,
    level: number,
    { scope, agent, pick }: Showing,
  ): TemplateResult {
    // Tasks in progress in each file, and in each folder.
    const busy = new Map<string, number>()
    for (const task of model.tasks()) {
      if (task.status !== 'claimed') continue
      for (const key of new Set(['', folderOf(task.path), task.path])) {
        busy.set(key, (busy.get(key) ?? 0) + 1)
      }
    }
    const item = (key: string, name: string, open?: boolean) => {
      const n = busy.get(key) ?? 0
      const isFolder = open !== undefined
      return html`<li class=${folderOf(key) && !isFolder && !query ? 'is-inside' : nothing}>
        <button
          type="button"
          class="side-row"
          title=${key || nothing}
          aria-current=${agent === null && key === scope ? 'true' : nothing}
          aria-expanded=${isFolder ? String(open) : nothing}
          @click=${() => {
            // A folder that's already picked folds away again.
            if (isFolder && open && key === scope) this.unfolded.delete(key)
            else if (isFolder) this.unfolded.add(key)
            pick({ scope: key })
            this.draw()
          }}
        >
          ${isFolder ? ICONS.fold : nothing}
          <span class="side-name">${name}</span>
          ${n > 0 ? html`<span class="n">${n}<span class="visually-hidden"> in progress</span></span>` : nothing}
        </button>
      </li>`
    }
    let rows: Array<{ key: string; row: TemplateResult }> = []
    if (query) {
      rows = paths
        .filter((path) => path.toLowerCase().includes(query.trim().toLowerCase()))
        .slice(0, FOUND)
        .map((path) => ({ key: path, row: item(path, path) }))
    } else {
      if (paths.length > 1) rows.push({ key: '', row: item('', 'All files') })
      for (const [folder, inside] of foldersOf(paths)) {
        // The folder of the file in view stays open, so the list always shows where you are.
        const here = folder === folderOf(scope) && scope !== folder
        const open = folder === '' || here || this.unfolded.has(folder)
        if (folder) rows.push({ key: folder, row: item(folder, folder.slice(0, -1), open) })
        if (!open) continue
        for (const path of inside) {
          rows.push({ key: path, row: item(path, path.slice(folder.length)) })
        }
      }
    }
    return html`<section>
      ${heading(level, 'Files')}
      <ul>
        ${repeat(
          rows,
          ({ key }) => key,
          ({ row }) => row,
        )}
      </ul>
      ${rows.length === 0 ? html`<p class="none">${query ? 'No files match.' : 'No files yet.'}</p>` : nothing}
    </section>`
  }

  private agents(
    model: Model,
    agents: Agent[],
    query: string,
    level: number,
    { agent: picked, pick }: Showing,
  ): TemplateResult {
    const found = query
      ? agents
          .filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()))
          .slice(0, FOUND)
      : listed(agents, this.everyone)
    const working = agents.filter(({ task }) => task).length
    return html`<section>
      <div class="side-head">
        ${heading(level, 'Agents')}
        <span>${count(working)} of ${count(agents.length)} working</span>
      </div>
      <ul>
        ${repeat(
          found,
          ({ name }) => name,
          ({ name, latest, task, asks }) => {
            const short = model.shortName(name)
            const doing = task
              ? headline(titleOf(task.body))
              : asks
                ? 'Waiting for an answer'
                : `Last post ${ago(latest.at, model.now)}`
            return html`<li>
              <button
                type="button"
                class="side-row side-agent"
                title=${name}
                aria-label="${short} ${doing}"
                aria-current=${name === picked ? 'true' : nothing}
                @click=${() => pick({ agent: name === picked ? null : name })}
              >
                ${cube(model.orderOf(name), { awake: doingOf({ latest, task }, model.now) === 'working' })}
                <span class="side-name"
                  ><b>${parted(short)}</b>
                  <small class=${asks && !task ? 'is-asking' : nothing}>${doing}</small></span
                >
              </button>
            </li>`
          },
        )}
      </ul>
      ${found.length === 0 ? html`<p class="none">No agents match.</p>` : nothing}
      ${
        !query && agents.length > AGENTS
          ? html`<button
              type="button"
              class="linkbtn side-more"
              @click=${() => {
                this.everyone = !this.everyone
                this.draw()
              }}
            >
              ${this.everyone ? 'Show fewer' : `Show all ${count(agents.length)}`}
            </button>`
          : nothing
      }
    </section>`
  }
}

// The same files as a menu, for a reader too narrow for the sidebar. One file needs no menu.
export function filePicker(
  paths: string[],
  scope: string,
  pick: (scope: string) => void,
): TemplateResult | typeof nothing {
  if (paths.length < 2) return nothing
  // Keyed, since a menu keeps its choice by element and one used again for another file would keep it.
  const option = (value: string, name: string) =>
    html`<option value=${value} ?selected=${value === scope}>${name}</option>`
  return menu(
    html`<select
      aria-label="File"
      .value=${scope}
      @change=${(event: Event) => {
        if (event.target instanceof HTMLSelectElement) pick(event.target.value)
      }}
    >
      ${option('', 'All files')}
      ${repeat(
        foldersOf(paths),
        ([folder]) => folder,
        ([folder, inside]) => {
          const files = repeat(
            inside,
            (path) => path,
            (path) => option(path, path.slice(folder.length)),
          )
          return folder
            ? html`<optgroup label=${folder.slice(0, -1)}>
                ${option(folder, `All of ${folder.slice(0, -1)}`)} ${files}
              </optgroup>`
            : files
        },
      )}
    </select>`,
    'picker',
  )
}
