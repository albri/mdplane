// The links of workspaces that send this browser notifications, so that clicking one can open its
// workspace again. The server can't send a link, since it keeps only the hash of one. They are in
// Cache Storage because the service worker can't read local storage. Each one is a credential, so
// none is kept once its workspace is known to be gone.

const STORE = 'mdplane-links'

// A cache keeps a response for each URL. Nothing is ever requested from this one.
const keyOf = (id: string) => `/saved-links/${id}`

const saved = (link: string, expiresAt: string | null) =>
  new Response(link, {
    headers: expiresAt === null ? {} : { Expires: new Date(expiresAt).toUTCString() },
  })

export async function saveLink(id: string, link: string, expiresAt: string | null): Promise<void> {
  await (await caches.open(STORE)).put(keyOf(id), saved(link, expiresAt))
}

export async function savedLink(id: string): Promise<string | undefined> {
  return (await (await caches.open(STORE)).match(keyOf(id)))?.text()
}

// Forgets the links of workspaces that have ended. An entry puts a workspace's end off, so once a
// link's is past, `endOf` asks when it is now. It resolves to undefined if the link is dead.
export async function tidyLinks(
  endOf: (link: string) => Promise<string | null | undefined>,
): Promise<void> {
  const store = await caches.open(STORE)
  const due = async (key: Request) => {
    const kept = await store.match(key)
    const expires = kept?.headers.get('Expires')
    if (!kept || !expires || Date.parse(expires) > Date.now()) return
    const link = await kept.text()
    const end = await endOf(link)
    await (end === undefined ? store.delete(key) : store.put(key, saved(link, end)))
  }
  // One that can't be asked about now is asked about next time.
  await Promise.allSettled((await store.keys()).map(due))
}

// Forgets a link that has stopped working. A workspace's other links may still work, so one of
// those stays.
export async function forgetLink(id: string, link: string): Promise<void> {
  if ((await savedLink(id)) === link) await (await caches.open(STORE)).delete(keyOf(id))
}

export async function forgetLinks(): Promise<void> {
  await caches.delete(STORE)
}
