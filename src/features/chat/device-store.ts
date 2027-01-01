import type { DeviceKey } from "@/shared/chat/crypto"

/**
 * Keeps the key of this browser in a form that no script can read out, only use. It stays when
 * somebody signs out: without signing in again there is nothing it could open.
 */

const NAME = "bizora-chat"
const STORE = "devices"
/** In the first version the keys of each person were here, for a PIN. */
const OLD_STORE = "keys"

type Stored = DeviceKey & { organisation: string }

const done = <Result>(request: IDBRequest<Result>) =>
  new Promise<Result>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

async function withStore<Result>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<Result>
): Promise<Result> {
  const opening = indexedDB.open(NAME, 2)
  opening.onupgradeneeded = () => {
    const { result } = opening
    if (result.objectStoreNames.contains(OLD_STORE)) result.deleteObjectStore(OLD_STORE)
    result.createObjectStore(STORE, { keyPath: "id" })
  }
  const database = await done(opening)
  try {
    return await done(work(database.transaction(STORE, mode).objectStore(STORE)))
  } finally {
    database.close()
  }
}

/** One for each person who chatted in this browser. The server says which is whose. */
export const readDevices = async (organisation: string) =>
  (await withStore<Stored[]>("readonly", (store) => store.getAll())).filter(
    (device) => device.organisation === organisation
  )
export const saveDevice = (organisation: string, device: DeviceKey) =>
  withStore("readwrite", (store) => store.put({ ...device, organisation }))
