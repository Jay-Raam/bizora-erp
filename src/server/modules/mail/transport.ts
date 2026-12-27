import "server-only"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import nodemailer from "nodemailer"
import { APP_NAME } from "@/shared/app"
import { getConfig } from "../../config"
import type { Email } from "./templates"

export type SendEmail = (to: string, email: Email) => Promise<void>

/** People see the name of the app. Of the MAIL_FROM setting only the address is used. */
export const senderOf = (from: string) => ({
  name: APP_NAME,
  address: (/<([^>]+)>/.exec(from)?.[1] ?? from).trim(),
})

export function createTransport(): SendEmail {
  const { SMTP_URL, MAIL_FROM } = getConfig()
  if (SMTP_URL === "files") return saveToFile

  const transport = nodemailer.createTransport(
    {
      url: SMTP_URL,
      // Refuses to send over a connection that is not encrypted.
      requireTLS: true,
      disableFileAccess: true,
      disableUrlAccess: true,
    },
    { from: senderOf(MAIL_FROM) }
  )
  return async (to, email) => {
    // The people of the sample data. Nobody can have such an address, and mail services count bounces.
    if (/[@.]example\.(com|org|net)$/.test(to)) return
    // An address object, so text in it can never add more recipients.
    await transport.sendMail({ to: { name: "", address: to }, ...email })
  }
}

/** Development only: nothing leaves this computer. */
async function saveToFile(to: string, email: Email) {
  const folder = path.resolve(".local/mail")
  await mkdir(folder, { recursive: true })
  const name = `${Date.now()}-${to.replace(/[^a-z0-9@.]/gi, "_")}`
  await writeFile(
    path.join(folder, `${name}.txt`),
    `To: ${to}\nSubject: ${email.subject}\n\n${email.text}\n`
  )
  await writeFile(path.join(folder, `${name}.html`), email.html)
  for (const file of email.attachments ?? [])
    if (file.contentDisposition === "attachment")
      await writeFile(
        path.join(folder, `${name}-${path.basename(file.filename)}`),
        file.content
      )
  console.log(
    `\n[email] To ${to}: ${email.subject}\n${email.text.replace(/^/gm, "  ")}\n`
  )
}
