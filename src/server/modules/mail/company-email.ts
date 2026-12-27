import "server-only"
import sharp from "sharp"
import type { Workspace } from "../access/workspace"
import { findImage } from "../branding/images.service"
import { queueEmail, type EmailMessage } from "./outbox"

/** Twice the size it is shown in, for sharp screens. */
const MOST = 128

type CompanyMessage = Extract<EmailMessage, { organisation: string }>

/** An email about a company carries its logo, which has to be there when the email leaves later. */
export async function queueCompanyEmails(
  workspace: Workspace,
  messages: CompanyMessage[]
): Promise<void> {
  if (messages.length === 0) return
  const picture = await findImage(workspace, "logo")
  const logo =
    picture &&
    (await sharp(picture.content)
      .resize({ width: MOST, height: MOST, fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true }))
  for (const message of messages)
    await queueEmail(workspace.tx, {
      ...message,
      ...(logo && {
        logo: {
          content: logo.data.toString("base64"),
          width: Math.round(logo.info.width / 2),
          height: Math.round(logo.info.height / 2),
        },
      }),
    })
}
