// The links of workspaces that send this browser notifications, so that clicking one can open its
// workspace again. The server can't send a link, since it keeps only the hash of one. They are in
// Cache Storage because the service worker can't read local storage. Each one is a credential, so
// none is kept longer than its notifications.

const STORE = 'mdplane-links'

// A cache keeps a response for each URL. Nothing is ever requested from this one.
const keyOf = (id: string) => `/saved-links/${id}`

// Opens the store without the links of workspaces that have expired since.
async function openStore(): Promise<Cache> {
  const store = await caches.open(STORE)
  for (const key of await store.keys()) {
    // oxlint-disable-next-line no-await-in-loop -- there are only ever a few
    const expires = (await store.match(key))?.headers.get('Expires')
    // oxlint-disable-next-line no-await-in-loop -- as above
    if (expires && Date.parse(expires) <= Date.now()) await store.delete(key)
  }
  return store
}

export async function saveLink(id: string, link: string, expiresAt: string | null): Promise<void> {
  const headers = expiresAt === null ? {} : { Expires: new Date(expiresAt).toUTCString() }
  await (await openStore()).put(keyOf(id), new Response(link, { headers }))
}

export async function savedLink(id: string): Promise<string | undefined> {
  return (await (await openStore()).match(keyOf(id)))?.text()
}

// Forgets a link that has stopped working. A workspace's other links may still work, so one of
// those stays.
export async function forgetLink(id: string, link: string): Promise<void> {
  if ((await savedLink(id)) === link) await (await caches.open(STORE)).delete(keyOf(id))
}

export async function forgetLinks(): Promise<void> {
  await caches.delete(STORE)
}
