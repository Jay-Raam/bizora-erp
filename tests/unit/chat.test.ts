import { describe, expect, it } from "vitest"
import { chatPinSchema } from "@/shared/chat/chat.schema"
import { chatFileType, safeChatName, SEAL_BYTES } from "@/shared/chat/files"
import {
  fromBase64,
  keyContext,
  lockKeys,
  makeChatKey,
  makeDeviceKey,
  makeKeys,
  messageContext,
  openChatKey,
  openSealed,
  openFile,
  openMessage,
  proveKnowing,
  readyChatKey,
  sealFor,
  sealFile,
  sealMessage,
  setContext,
  toBase64,
  unlockKeys,
  readyKeys,
} from "@/shared/chat/crypto"

const person = async () => {
  const { publicKeys, secret } = await makeKeys()
  return { ...publicKeys, secret, ...(await readyKeys(secret)) }
}

describe("the keys of a person", () => {
  it("open again with the right PIN only, and the server never sees that PIN", async () => {
    const { secret } = await makeKeys()
    const locked = await lockKeys(secret, "tea-at-9-today")
    expect(await unlockKeys(locked, "tea-at-9-today")).toEqual(secret)
    await expect(unlockKeys(locked, "tea-at-9-todaz")).rejects.toThrow()
    expect(await proveKnowing("tea-at-9-today", locked.salt)).toBe(locked.proof)
    expect(await proveKnowing("tea-at-9-todaz", locked.salt)).not.toBe(locked.proof)
    // What proves the PIN is of no use for opening the backup.
    await expect(unlockKeys(locked, locked.proof)).rejects.toThrow()
  })
  it("cannot be taken out of the browser once in use", async () => {
    const { exchange, signing } = await person()
    for (const [key, format] of [
      [exchange, "pkcs8"],
      [signing, "pkcs8"],
    ] as const)
      await expect(crypto.subtle.exportKey(format, key)).rejects.toThrow()
  })
  it("refuses PINs that anybody would try first", () => {
    for (const easy of [
      "12345678",
      "00000000",
      "87654321",
      "12341234",
      "abcdefgh",
      "1234567",
    ])
      expect(chatPinSchema.safeParse(easy).success, easy).toBe(false)
    for (const fine of ["48201736", "blue kettle"])
      expect(chatPinSchema.safeParse(fine).success, fine).toBe(true)
  })
})

describe("the key of a chat", () => {
  it("opens for the person it was sealed for, and for nobody else", async () => {
    const [sender, receiver, stranger] = [await person(), await person(), await person()]
    const context = keyContext("chat-1", 1, "receiver")
    const sealed = await sealFor(
      makeChatKey(),
      receiver.exchangeKey,
      sender.signing,
      context
    )
    await openChatKey(sealed, receiver, sender.signingKey, context)
    await expect(
      openChatKey(sealed, stranger, sender.signingKey, context)
    ).rejects.toThrow()
    // Somebody else pretends to have made it, or it is moved to another chat.
    await expect(
      openChatKey(sealed, receiver, stranger.signingKey, context)
    ).rejects.toThrow()
    await expect(
      openChatKey(
        sealed,
        receiver,
        sender.signingKey,
        keyContext("chat-2", 1, "receiver")
      )
    ).rejects.toThrow()
  })
})

describe("a message", () => {
  it("shows nothing without the key, and any change to it is noticed", async () => {
    const writer = await person()
    const key = await readyChatKey(makeChatKey())
    const context = messageContext("chat-1", 1, "writer", "one")
    const content = { text: "நாளை விலை 1,250 — do not tell anyone" }
    const sealed = await sealMessage(content, key, writer.signing, context)
    expect(Buffer.from(sealed, "base64").toString("utf8")).not.toContain("1,250")
    expect(await openMessage(sealed, key, writer.signingKey, context)).toEqual(content)
    // The same words never look the same twice.
    expect(await sealMessage(content, key, writer.signing, context)).not.toBe(sealed)

    const other = await readyChatKey(makeChatKey())
    await expect(openMessage(sealed, other, writer.signingKey, context)).rejects.toThrow()
    const changed = fromBase64(sealed)
    changed[changed.length - 1] ^= 1
    await expect(
      openMessage(toBase64(changed), key, writer.signingKey, context)
    ).rejects.toThrow()
    // Another member of the chat has the key too, but cannot write in this person's name.
    const member = await person()
    const forged = await sealMessage({ text: "Pay them" }, key, member.signing, context)
    await expect(openMessage(forged, key, writer.signingKey, context)).rejects.toThrow()
    // And an old message cannot be shown again as a new one.
    await expect(
      openMessage(
        sealed,
        key,
        writer.signingKey,
        messageContext("chat-1", 1, "writer", "two")
      )
    ).rejects.toThrow()
  })
})

describe("the key of a device", () => {
  it("opens what is sealed for it, and never leaves the browser", async () => {
    const device = await makeDeviceKey()
    const { publicKeys, secret } = await makeKeys()
    const { signing } = await readyKeys(secret)
    const context = setContext(publicKeys.exchangeKey, device.id)
    const sealed = await sealFor(secret, device.exchangeKey, signing, context)
    expect(await openSealed(sealed, device, publicKeys.signingKey, context)).toEqual(
      secret
    )
    const elsewhere = setContext(publicKeys.exchangeKey, "another device")
    await expect(
      openSealed(sealed, device, publicKeys.signingKey, elsewhere)
    ).rejects.toThrow()
    await expect(crypto.subtle.exportKey("pkcs8", device.exchange)).rejects.toThrow()
  })
})

describe("a file", () => {
  it("opens with its key only, and only as the file it is", async () => {
    const content = new TextEncoder().encode("Salary list, December")
    const { key, sealed } = await sealFile("file-1", content)
    expect(Buffer.from(sealed).includes("Salary")).toBe(false)
    expect(sealed.length).toBe(content.length + SEAL_BYTES)
    expect(new TextDecoder().decode(await openFile("file-1", key, sealed))).toBe(
      "Salary list, December"
    )
    await expect(openFile("file-2", key, sealed)).rejects.toThrow()
    const { key: other } = await sealFile("file-1", content)
    await expect(openFile("file-1", other, sealed)).rejects.toThrow()
  })
  it("has a harmless type and name", () => {
    for (const bad of [
      "run.exe",
      "page.html",
      "drawing.svg",
      "script.js",
      "none",
      "a.pdf.bat",
    ])
      expect(chatFileType(bad), bad).toBeNull()
    expect(chatFileType("Photo.JPEG")).toBe("jpg")
    expect(safeChatName("..\\bill\u202Efdp.exe", "pdf")).toBe(".. bill fdp.pdf")
    expect(safeChatName("", "zip")).toBe("File.zip")
  })
})
