import "server-only"
import { sql } from "drizzle-orm"
import { todayInIndia } from "@/shared/dates"
import type { Permission } from "@/shared/permissions"
import { appDatabase } from "../db/client"
import { AppError, notFound } from "../errors"
import { inWorkspace, type Workspace } from "../modules/access/workspace"
import { KEY_PREFIX } from "../modules/api-keys/api-keys.service"
import { getUser } from "../modules/auth/auth.repository"
import { listContacts } from "../modules/contacts/contacts.service"
import { listDocuments } from "../modules/documents/document-list.service"
import { listItems } from "../modules/items/items.service"
import { sha256 } from "../security/crypto"
import { limitRate } from "../security/rate-limit"
import { answering } from "./file-requests"
import { readClient } from "./request"

/** What other software can read. Amounts are in paise, quantities in thousandths. */

type Page = { first: number | null; after: string | null; search: string | null }
type Resource = {
  right: Permission
  list: (workspace: Workspace, page: Page) => Promise<{ rows: object[] }>
}

const documentsOf = (kind: "invoice" | "bill"): Resource => ({
  right: `${kind}.view`,
  list: (workspace, page) =>
    listDocuments(workspace, { ...page, kind, today: todayInIndia() }),
})

const RESOURCES: Record<string, Resource> = {
  customers: {
    right: "customer.view",
    list: (workspace, page) => listContacts(workspace, { ...page, side: "sales" }),
  },
  vendors: {
    right: "vendor.view",
    list: (workspace, page) => listContacts(workspace, { ...page, side: "purchases" }),
  },
  items: {
    right: "item.view",
    list: (workspace, page) => listItems(workspace, { ...page, on: todayInIndia() }),
  },
  invoices: documentsOf("invoice"),
  bills: documentsOf("bill"),
}

const notSignedIn = () =>
  new AppError("NOT_SIGNED_IN", "Send a working access key: Authorization: Bearer <key>.")

export async function handleRead(request: Request, name: string): Promise<Response> {
  return answering(async () => {
    const client = readClient(request.headers)
    if (client.ip) await limitRate("requestIp", client.ip)
    const key = /^Bearer (\S{20,100})$/.exec(
      request.headers.get("authorization") ?? ""
    )?.[1]
    if (!key?.startsWith(KEY_PREFIX)) throw notSignedIn()
    const resource = Object.hasOwn(RESOURCES, name) ? RESOURCES[name] : undefined
    if (!resource) throw notFound("This address")

    const { rows } = await appDatabase().execute<{
      id: string
      user_id: string
      slug: string
    }>(sql`select * from use_api_key(${sha256(key)})`)
    const [found] = rows
    if (!found) throw notSignedIn()
    await limitRate("apiKey", found.id)

    const maker = await getUser(found.user_id)
    const query = new URL(request.url).searchParams
    const first = Number(query.get("first")) || null
    // The key stands for its maker, with the rights they have today and no others.
    const page = await inWorkspace(
      {
        id: found.id,
        userId: found.user_id,
        mfaAt: maker.mfaEnabledAt ? Date.now() : null,
        provedAt: 0,
      },
      client,
      { organisation: found.slug },
      resource.right,
      (workspace) =>
        resource.list(workspace, {
          first,
          after: query.get("after"),
          search: query.get("search"),
        })
    )
    return Response.json({
      ...page,
      rows: page.rows.map((row) => ({ ...row, sortValue: undefined })),
    })
  })
}
