import { beforeAll, describe, expect, it } from "vitest"
import { handleDownload, handleUpload } from "@/server/http/files-handler"
import {
  APP,
  asDatabaseUser,
  createOrganisation,
  join,
  superuser,
  type Person,
  type TestOrganisation,
} from "./browser"

const ADD = `mutation($at: PlaceInput!, $values: NewEmployeeInput!) { addEmployee(at: $at, values: $values) }`
const FILES = `query($at: PlaceInput!, $employeeId: ID!) { employeeFiles(at: $at, employeeId: $employeeId) { id name kind bytes isShared } }`
const MY_FILES = `query($at: PlaceInput!) { myFiles(at: $at) { id name } }`
const REMOVE = `mutation($at: PlaceInput!, $id: ID!) { removeEmployeeFile(at: $at, id: $id) }`

const PDF = Buffer.from("%PDF-1.7\nAppointment letter of Divya, secret words\n%%EOF")
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

let place: TestOrganisation
let other: TestOrganisation
let hr: Person
let madurai: Person
let manager: Person
let divya: Person
let divyaId: string

type Reply = { status: number; id?: string; code?: string; message?: string }

const cookieOf = (person: Person) =>
  [...person.browser.cookies].map(([name, value]) => `${name}=${value}`).join("; ")

async function upload(
  person: Person | null,
  content: Buffer,
  more: Record<string, string> = {},
  headers: Record<string, string> = {}
): Promise<Reply> {
  const form = new FormData()
  const { fileName = "letter.pdf", ...fields } = more
  const values = {
    organisation: place.slug,
    employeeId: divyaId,
    kind: "contract",
    isShared: "false",
    ...fields,
  }
  for (const [name, value] of Object.entries(values)) form.set(name, value)
  form.set("file", new File([new Uint8Array(content)], fileName))
  const response = await handleUpload(
    new Request(`${APP}/api/files`, {
      method: "POST",
      headers: {
        origin: APP,
        "sec-fetch-site": "same-origin",
        "x-keel-request": "1",
        ...(person && { cookie: cookieOf(person) }),
        ...headers,
      },
      body: form,
    })
  )
  const body = (await response.json()) as {
    id?: string
    errors?: { message: string; extensions: { code: string } }[]
  }
  const [error] = body.errors ?? []
  return {
    status: response.status,
    id: body.id,
    code: error?.extensions.code,
    message: error?.message,
  }
}
const open = (
  person: Person | null,
  id: string,
  more: { slug?: string; site?: string } = {}
) =>
  handleDownload(
    new Request(`${APP}/api/files/${id}?organisation=${more.slug ?? place.slug}`, {
      headers: {
        "sec-fetch-site": more.site ?? "same-origin",
        ...(person && { cookie: cookieOf(person) }),
      },
    }),
    id
  )
const list = (person: Person) =>
  person.browser.send(FILES, { at: place.at, employeeId: divyaId })

beforeAll(async () => {
  ;[place, other] = await Promise.all([
    createOrganisation("Files Test"),
    createOrganisation("Other Files"),
  ])
  hr = await join(place, "HR")
  madurai = await join(place, "HR", "madurai")
  manager = await join(place, "Branch manager", "chennai")
  divya = await join(place, "Employee", "chennai", "Divya K")
  divyaId = await hr.browser.do<string>(ADD, {
    at: place.at,
    values: {
      name: "Divya K",
      email: divya.email,
      phone: "",
      address: "",
      emergencyName: "",
      emergencyPhone: "",
      branchId: place.branchId("chennai"),
      jobTitle: "Assistant",
      code: "",
      joinedOn: "2020-01-01",
    },
  })
})

describe("employee files", () => {
  it("gives back exactly what was added, as a file to save", async () => {
    const added = await upload(hr, PDF, { fileName: 'இடம் "letter".exe.pdf' })
    expect(added.status).toBe(200)
    const response = await open(hr, added.id!)
    expect(Buffer.from(await response.arrayBuffer()).equals(PDF)).toBe(true)
    expect(response.headers.get("content-type")).toBe("application/pdf")
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; /)
    expect(response.headers.get("content-security-policy")).toContain("sandbox")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect((await list(hr)).data?.employeeFiles).toMatchObject([
      { name: "இடம் letter .exe.pdf", bytes: PDF.length, isShared: false },
    ])
  })
  it("keeps only PDF, JPG and PNG, whatever the name says", async () => {
    for (const content of [
      "<html><script>alert(1)</script>",
      "MZ\x90 program",
      "PK\x03\x04",
      "",
    ])
      expect((await upload(hr, Buffer.from(content))).message).toMatch(
        /Only PDF, JPG and PNG/
      )
    const large = Buffer.concat([PDF, Buffer.alloc(4_000_001)])
    expect((await upload(hr, large)).message).toMatch(/4 MB at most/)
    const added = await upload(hr, PNG, { fileName: "photo.html" })
    const response = await open(hr, added.id!)
    expect(response.headers.get("content-type")).toBe("image/png")
    expect(response.headers.get("content-disposition")).toContain("photo.png")
  })
  it("refuses people without the right, other branches and other organisations", async () => {
    const [file] = (await list(hr)).data!.employeeFiles as { id: string }[]
    expect((await upload(null, PDF)).code).toBe("NOT_SIGNED_IN")
    expect((await open(null, file.id)).status).toBe(401)
    for (const person of [manager, divya]) {
      expect((await upload(person, PDF)).code).toBe("NOT_ALLOWED")
      expect((await list(person)).error?.code).toBe("NOT_ALLOWED")
      expect((await open(person, file.id)).status).toBe(404)
    }
    expect((await upload(madurai, PDF)).code).toBe("NOT_FOUND")
    expect((await list(madurai)).data?.employeeFiles).toEqual([])
    expect((await open(madurai, file.id)).status).toBe(404)
    const removal = await madurai.browser.send(REMOVE, { at: place.at, id: file.id })
    expect(removal.error?.code).toBe("NOT_FOUND")
    expect((await open(other.owner, file.id)).status).toBe(404)
    expect((await open(other.owner, file.id, { slug: other.slug })).status).toBe(404)
    expect((await upload(other.owner, PDF, { organisation: other.slug })).code).toBe(
      "NOT_FOUND"
    )
  })
  it("refuses requests from other websites", async () => {
    const [file] = (await list(hr)).data!.employeeFiles as { id: string }[]
    expect((await upload(hr, PDF, {}, { origin: "https://evil.example" })).status).toBe(
      403
    )
    expect((await upload(hr, PDF, {}, { "x-keel-request": "" })).status).toBe(403)
    expect((await open(hr, file.id, { site: "cross-site" })).status).toBe(403)
  })
  it("shows the person only what is shared with them", async () => {
    const shared = await upload(hr, PDF, { isShared: "true", fileName: "for divya.pdf" })
    const mine = await divya.browser.do<{ id: string; name: string }[]>(MY_FILES, {
      at: place.at,
    })
    expect(mine).toEqual([{ id: shared.id, name: "for divya.pdf" }])
    expect((await open(divya, shared.id!)).status).toBe(200)
    expect(await manager.browser.do(MY_FILES, { at: place.at })).toEqual([])
    expect((await open(manager, shared.id!)).status).toBe(404)
  })
  it("writes who added, opened and removed a file, and deletes the contents", async () => {
    const added = await upload(hr, PDF, { fileName: "short.pdf" })
    await open(hr, added.id!)
    await hr.browser.do(REMOVE, { at: place.at, id: added.id })
    expect((await open(hr, added.id!)).status).toBe(404)
    await superuser(async (client) => {
      const left = await client.query(
        `select 1 from employee_file_contents where file_id = $1`,
        [added.id]
      )
      expect(left.rowCount).toBe(0)
      const { rows } = await client.query(
        `select action from audit_log where entity_id = $1 and changes::text like '%short.pdf%' order by id`,
        [divyaId]
      )
      expect(rows.map((row) => row.action)).toEqual([
        "employee.fileAdded",
        "employee.fileOpened",
        "employee.fileRemoved",
      ])
    })
  })
  it("stays unreadable in the database, and hidden when the app forgets its check", async () => {
    let organisationId = ""
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select c.sealed, c.org_id from employee_file_contents c join employee_files f on f.id = c.file_id where f.employee_id = $1`,
        [divyaId]
      )
      organisationId = rows[0].org_id
      for (const { sealed } of rows as { sealed: Buffer }[])
        expect(sealed.includes("%PDF") || sealed.includes("secret words")).toBe(false)
    })
    await asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
      await client.query("begin")
      await client.query(
        `select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true), set_config('app.branch_ids', 'all', true)`,
        [hr.id, organisationId]
      )
      const files = await client.query(`select 1 from employee_files`)
      const contents = await client.query(`select 1 from employee_file_contents`)
      expect([files.rowCount, contents.rowCount]).toEqual([0, 0])
      await client.query("rollback")
    })
  })
})
