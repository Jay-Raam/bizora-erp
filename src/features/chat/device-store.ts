import type { DeviceKeys } from "@/shared/chat/crypto"

/**
 * Keeps the opened keys in this browser, so that the chat PIN is asked once for each device. The
 * browser stores them in a form that no script can read out, only use. Signing out removes them.
 */

const NAME = "bizora-chat"
const STORE = "keys"

const done = <Result>(request: IDBRequest<Result>) =>
  new Promise<Result>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

async function withStore<Result>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<Result>
): Promise<Result> {
  const opening = indexedDB.open(NAME, 1)
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE)
  const database = await done(opening)
  try {
    return await done(work(database.transaction(STORE, mode).objectStore(STORE)))
  } finally {
    database.close()
  }
}

export const readDeviceKeys = (keysId: string) =>
  withStore<DeviceKeys | undefined>("readonly", (store) => store.get(keysId)).then(
    (keys) => keys ?? null
  )
export const saveDeviceKeys = (keysId: string, keys: DeviceKeys) =>
  withStore("readwrite", (store) => store.put(keys, keysId))
export const forgetDevice = () => withStore("readwrite", (store) => store.clear())
