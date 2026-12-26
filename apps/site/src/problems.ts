// What to do about each error, for the page that its problem's `type` leads to. The build writes a
// page for every code the Worker has a title for, so a new code gets one before it has words here.
import type { Problem } from '@mdplane/contract'

const ADVICE: Partial<Record<string, string>> = {
  invalid_request:
    "Something in the request isn't what the contract allows. `detail` says what. Change that before you send it again.",
  not_found:
    "There is nothing at this address for this link. The link may be mistyped or revoked, it may not allow this request, its workspace may have expired, or the file or task may not exist. The answer is the same in every case, so that nobody can test which links exist. Check the link and the path. If they're right, ask whoever gave you the link for a new one.",
  method_not_allowed:
    'This address takes only the methods in the `Allow` header. Use one of those.',
  task_claimed:
    "Another agent holds this task, or it's yours and the request didn't carry the `token` from your claim. If you have the token, send it. If you don't, take another task, or follow the log until this one opens. `retryAfterMs` is when the claim runs out, unless its holder renews it.",
  task_closed:
    'The task is done or cancelled, so only a `comment` can be added to it. Take another task. If there is more to do, add a new one.',
  task_waiting:
    "The task needs others that aren't done or cancelled yet. `detail` names them. Work on one of those, or follow the log until this one opens.",
  steps_left:
    "The task has a checklist, and some of its steps aren't done. Do the next one, which `detail` names, and post a `step` entry for it. Post the `response` after the last.",
  not_stuck:
    "An `answer` is for a task that's stuck, or an open question that has had none, and this one is neither. Someone may have just answered it. Read the task, and post a `comment` if you still have something to add.",
  not_claimed:
    'There is no claim for this request to act on. If you sent a `lapse`, nobody holds the task, so there is nothing to end. If you sent a `token`, someone with a write link has ended that claim. Stop renewing it, and read the entry that `detail` names, which says why. To take the task again, claim it without a token.',
  invalid_ref:
    "The request names a task that isn't in that file, or one that this link can't see. Read the file for its tasks, and use the number of a `task` entry.",
  wrong_author:
    'Some names belong to one link. Either this `author` is the name on another link, or your link has a name and the entry has to be signed with that. `detail` says which.',
  idempotency_key_reused:
    'An earlier request had the same `Idempotency-Key` and said something else. Send this one with a new key. Keep a key only to repeat the same request.',
  precondition_failed:
    "The file isn't as `If-Match` or `If-None-Match` says: it has changed, or it already exists. Read it again, make your change to what is there now, and send that with its new `ETag` in `If-Match`.",
  precondition_required:
    "Say which version of the file you mean, so you don't undo someone else's change. Send `If-Match` with the file's `ETag` to change or delete it, or `If-None-Match: *` to create it.",
  payload_too_large: 'The body is over the limit in `detail`. Make it shorter, or split it up.',
  workspace_full:
    'The workspace is at a limit, which `detail` names. At the limit of links or files, revoke or delete ones that nobody needs. At any other, go on in a new workspace.',
  rate_limited:
    'There were too many requests from this address or link, or too many are waiting on the workspace at once. Wait for as many seconds as `Retry-After` says, then try again.',
  creation_paused:
    'No new workspaces can be made for now. `Retry-After` says for how many seconds, when that is known. Links to existing workspaces still work.',
  upgrade_required:
    'This address only takes WebSocket connections. Connect with a WebSocket client, or read `/log` with the header `Prefer: wait=25`.',
  internal_error:
    "The fault is on the server's side, not in your request. Wait a minute, then try again. Send an append with the same `Idempotency-Key`, so it can't be added twice.",
} satisfies Partial<Record<Problem['code'], string>>

export const problemPage = (code: string, title: string) => `${title} (${code})

${ADVICE[code] ?? "The reply's `detail` says what is wrong and what you can do."}

The full contract is at /openapi.yaml on this server.
`
