import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { expect, test, type Page } from "@playwright/test"
import {
  becomeOwner,
  checkPage,
  newEmail,
  register,
  setUpAuthenticator,
  watchForProblems,
} from "./helpers"
import { tryCalls } from "./calls"
import { tryCommunity } from "./community"
import { tryNotifications } from "./notifications"

const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

// A microphone that beeps, and nobody who has to allow it.
test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  },
})

/** Asks the API as the page does. Making a quote by hand is what trade.spec.ts tests. */
async function makeQuote(page: Page, home: string): Promise<string> {
  const documents = JSON.parse(
    readFileSync("src/graphql/generated/persisted-documents.json", "utf8")
  ) as Record<string, string>
  const at = { organisation: /\/o\/([^/]+)/.exec(home)![1] }
  const ask = async (name: string, variables: object) => {
    const [hash] = Object.entries(documents).find(([, text]) =>
      new RegExp(`(query|mutation) ${name}\\b`).test(text)
    )!
    const reply = await page.evaluate(
      async (body) => {
        const answer = await fetch("/api/graphql", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-keel-request": "1" },
          body,
        })
        return answer.json()
      },
      JSON.stringify({
        variables: { at, ...variables },
        extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
      })
    )
    if (reply.errors) throw new Error(`${name}: ${JSON.stringify(reply.errors)}`)
    return Object.values(reply.data)[0] as never
  }
  const day = new Date(Date.now() + 5.5 * 60 * 60_000).toISOString().slice(0, 10)
  const organisation = (await ask("OrganisationSettings", {})) as {
    branches: { id: string }[]
  }
  const contactId = await ask("SaveContact", {
    id: null,
    values: {
      isCustomer: true,
      isVendor: false,
      name: "Shelf Buyer",
      gstin: "",
      stateCode: "33",
      address: "",
      phone: "",
      email: "",
      termsDays: 0,
    },
  })
  const id = await ask("SaveDocument", {
    kind: "quote",
    id: null,
    values: {
      branchId: organisation.branches[0].id,
      contactId,
      date: day,
      dueDate: day,
      placeOfSupply: "33",
      reference: "",
      reverseCharge: false,
      notes: "",
      shipToId: null,
      lines: [
        {
          itemId: null,
          accountId: null,
          description: "Shelf",
          hsn: "",
          quantity: 1000,
          rate: 450_000,
          discount: 0,
          gstRate: 0,
        },
      ],
    },
  })
  await ask("SubmitDocument", { id })
  return ((await ask("Document", { id })) as { number: string }).number
}

test("two people chat, on a second device too, and the owner opens it with a reason", async ({
  page,
  browser,
}) => {
  // One long story of three devices.
  test.setTimeout(420_000)
  const problems = watchForProblems(page)
  await becomeOwner(page, browser, "Nila Owner", newEmail("owner"))
  const company = `Chat ${randomBytes(4).toString("hex")}`
  await page.getByRole("link", { name: "New organisation" }).click()
  await page.getByLabel("Name", { exact: true }).fill(company)
  await page.getByLabel("Branch name").fill("Salem")
  await page.getByLabel("Code", { exact: true }).fill("SLM")
  await page.getByLabel("State", { exact: true }).click()
  await page.getByRole("option", { name: "Tamil Nadu" }).click()
  await page.getByRole("button", { name: "Create organisation" }).click()
  await page.waitForURL("**/security?needed=1")
  await setUpAuthenticator(page)
  await page.getByRole("link", { name: new RegExp(company) }).click()
  await page.waitForURL("**/b/salem")
  const home = page.url()

  // The owner switches it on, and keeps the phrase.
  await page.getByRole("link", { name: "Chat", exact: true }).first().click()
  await page.getByRole("button", { name: "Show my secret phrase" }).click()
  const phrase = await page.getByTestId("phrase").innerText()
  await page.getByLabel("Type the phrase").fill("ABCD-EFGH")
  await page.getByRole("button", { name: "Save the key" }).click()
  await expect(page.getByText("That is not the phrase above")).toBeVisible()
  await checkPage(page)
  await picture(page, "chat-phrase")
  await page.getByLabel("Type the phrase").fill(phrase.toLowerCase())
  await page.getByRole("button", { name: "Save the key" }).click()

  const pin = "48201736"
  const choosePin = async (who: Page) => {
    await who.getByLabel("New chat PIN").fill(pin)
    await who.getByLabel("Repeat the PIN").fill(pin)
    await who.getByRole("button", { name: "Start chatting" }).click()
    await expect(who.getByRole("heading", { name: "Chat", exact: true })).toBeVisible()
  }
  await page.getByLabel("New chat PIN").fill("12345678")
  await page.getByRole("button", { name: "Start chatting" }).click()
  await expect(page.getByText("too easy to guess")).toBeVisible()
  await checkPage(page)
  await choosePin(page)
  await expect(page.getByText("Nobody else is in the team yet")).toBeVisible()

  const guest = newEmail("guest")
  await page.goto(`${home}/settings/team`)
  await page.getByRole("button", { name: "Invite person" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Email").fill(guest)
  await dialog.getByLabel("Role").click()
  await page.getByRole("option", { name: "Viewer" }).click()
  await dialog.getByRole("button", { name: "Send invite" }).click()
  await expect(dialog).toBeHidden()
  const guestContext = await browser.newContext(test.info().project.use)
  const guestPage = await guestContext.newPage()
  const guestProblems = watchForProblems(guestPage)
  await register(guestPage, "Guna Guest", guest)
  await guestPage.getByRole("button", { name: "Join" }).click()
  await guestPage.waitForURL("**/organisations/chat-*")

  // Somebody without a PIN cannot be written to yet.
  await page.goto(`${home}/chat`)
  await page.getByRole("link", { name: /Guna Guest/ }).click()
  await expect(page.getByText("Guna Guest has not opened chat yet. You")).toBeVisible()
  await guestPage.goto(`${home}/chat`)
  await choosePin(guestPage)

  const write = async (who: Page, text: string) => {
    await who.getByLabel(/^Message to/).fill(text)
    await who.getByLabel(/^Message to/).press("Enter")
  }
  const messages = (who: Page) => who.getByRole("log", { name: "Messages" })
  await write(page, "Vanakkam Guna, is the Salem stock counted?")
  await expect(messages(page).getByText("stock counted")).toBeVisible()
  await expect(messages(page).getByLabel("Delivered")).toBeVisible()
  await guestPage.getByRole("link", { name: /Nila Owner.*unread/ }).click()
  await expect(messages(guestPage).getByText("stock counted")).toBeVisible()
  await expect(messages(page).getByLabel("Read", { exact: true })).toBeVisible()
  await expect(page.getByText("Online", { exact: true })).toBeVisible()
  // Only where a relay runs, see relay/worker.ts. Without one there is no "typing".
  if (process.env.RELAY_URL) {
    await guestPage.getByLabel(/^Message to/).pressSequentially("Let me look")
    await expect(
      page.getByRole("banner").or(page.locator("header")).getByText("typing…")
    ).toBeVisible()
    await guestPage.getByLabel(/^Message to/).fill("")
    const started = Date.now()
    await write(page, "Quick question")
    await expect(messages(guestPage).getByText("Quick question")).toBeVisible()
    expect(Date.now() - started).toBeLessThan(3_000)
  }

  // An answer that quotes the question, and a mistake that is taken back.
  await messages(guestPage).getByText("stock counted").hover()
  await guestPage
    .getByRole("button", { name: /^More for the message/ })
    .first()
    .click()
  await guestPage.getByRole("menuitem", { name: "Reply" }).click()
  await write(guestPage, "Yes, 48 sarees")
  await expect(messages(page).getByText("Yes, 48 sarees")).toBeVisible()
  await write(guestPage, "Wrong chat, sorry")
  await expect(messages(page).getByText("Wrong chat, sorry")).toBeVisible()
  await messages(guestPage).getByText("Wrong chat, sorry").hover()
  await guestPage
    .getByRole("button", { name: /^More for the message/ })
    .last()
    .click()
  await guestPage.getByRole("menuitem", { name: "Delete for everyone" }).click()
  await guestPage.getByRole("button", { name: "Delete message" }).click()
  await expect(messages(page).getByText("This message was deleted")).toBeVisible()
  await expect(guestPage.getByText("Message deleted")).toBeHidden()
  await checkPage(page)
  await checkPage(guestPage)
  await picture(page, "chat-owner")
  await picture(guestPage, "chat-guest")
  await page.goto(`${home}/chat`)
  await expect(page.getByRole("link", { name: /Guna Guest/ })).toBeVisible()
  await checkPage(page)
  await picture(page, "chat-list")

  /** Files need the relay, so this runs where one does. */
  const sendEverything = async () => {
    const open = async (who: Page, name: string) => {
      await who.goto(`${home}/chat`)
      await who.locator("a[href*='?with=']").filter({ hasText: name }).click()
    }
    await open(page, "Guna Guest")
    await open(guestPage, "Nila Owner")

    await page.getByLabel("Photos to send").setInputFiles("public/icons/icon-512.png")
    await page.getByLabel("Files to send").setInputFiles([
      {
        name: "Stock list.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Saree,48\nDhoti,120\n"),
      },
      {
        name: "virus.exe",
        mimeType: "application/x-msdownload",
        buffer: Buffer.from("MZ"),
      },
    ])
    await expect(page.getByText("virus.exe cannot be sent")).toBeVisible()
    await write(page, "For the new shelf")
    await expect(messages(guestPage).getByText("For the new shelf")).toBeVisible()
    await messages(guestPage)
      .getByRole("button", { name: /^Open photo/ })
      .click()
    const shown = guestPage.getByRole("dialog").getByRole("img", { name: "icon-512.jpg" })
    await expect(shown).toBeVisible()
    expect(await shown.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(
      512
    )
    await checkPage(guestPage)
    await guestPage.keyboard.press("Escape")
    const saving = guestPage.waitForEvent("download")
    await messages(guestPage)
      .getByRole("button", { name: "Download Stock list.csv" })
      .click()
    const saved = await saving
    expect(saved.suggestedFilename()).toBe("Stock list.csv")
    expect(readFileSync(await saved.path(), "utf8")).toBe("Saree,48\nDhoti,120\n")

    await page.getByRole("button", { name: "Record a voice note" }).click()
    await expect(page.getByText("Recording 0:02")).toBeVisible()
    await page.getByRole("button", { name: "Send voice note" }).click()
    await messages(guestPage).getByRole("button", { name: "Play voice note" }).click()
    await expect(
      messages(guestPage).getByRole("button", { name: "Pause voice note" })
    ).toBeVisible()

    const number = await makeQuote(page, home)
    await open(page, "Guna Guest")
    await page.getByRole("button", { name: "Attach" }).click()
    await page.getByRole("menuitem", { name: "Bill or invoice" }).click()
    await dialog.getByLabel("What to send").click()
    await page.getByRole("option", { name: "Quote", exact: true }).click()
    await checkPage(page)
    await dialog.getByRole("button", { name: new RegExp(number) }).click()
    await write(page, "Can we do this price?")
    const card = messages(guestPage).getByText(`Quote ${number}`)
    await expect(card).toBeVisible()
    await expect(messages(guestPage).getByText("Shelf Buyer")).toBeVisible()
    await checkPage(page)
    await checkPage(guestPage)
    await picture(page, "chat-files")
    await picture(guestPage, "chat-files-guest")

    // Somewhere else in the app, a pop-up shows the text and leads to the chat.
    await page.goto(home)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    // The line to the relay opens a moment after the page.
    await page.waitForTimeout(2_000)
    await write(guestPage, "Yes, that price is fine")
    await expect(page.getByText("Yes, that price is fine")).toBeVisible()
    await page.getByRole("button", { name: "Open", exact: true }).click()
    await expect(messages(page).getByText("Yes, that price is fine")).toBeVisible()
  }

  // A profile with a photo made small on the device.
  await page.getByRole("button", { name: "Chat settings" }).click()
  await page.getByRole("menuitem", { name: "My profile" }).click()
  await dialog.getByLabel("Photo of me").setInputFiles("public/icons/icon-512.png")
  await expect(dialog.getByRole("button", { name: "Change photo" })).toBeVisible()
  await dialog.getByLabel("About me").fill("At the Salem desk until 6 pm")
  await checkPage(page)
  await dialog.getByRole("button", { name: "Save profile" }).click()
  await expect(dialog).toBeHidden()

  // A group: made, written in, reacted to, corrected, searched, pinned and left.
  await page.getByRole("button", { name: "New group" }).click()
  await dialog.getByRole("button", { name: "Make group" }).click()
  await expect(dialog.getByText("Give the group a name")).toBeVisible()
  await dialog.getByLabel("Group name").fill("Diwali sale")
  await dialog.getByRole("checkbox", { name: /Guna Guest/ }).click()
  await checkPage(page)
  await picture(page, "chat-new-group")
  await dialog.getByRole("button", { name: "Make group" }).click()
  await expect(
    messages(page).getByText('Nila Owner made the group "Diwali sale"')
  ).toBeVisible()
  await write(page, "Discount list by Fridya")
  await expect(messages(page).getByText("Discount list by Fridya")).toBeVisible()
  await guestPage.goto(`${home}/chat`)
  await guestPage.getByRole("link", { name: /Diwali sale/ }).click()
  await messages(guestPage).getByText("Discount list").hover()
  await guestPage
    .getByRole("button", { name: /^More for the message/ })
    .last()
    .click()
  await guestPage.getByRole("menuitem", { name: "Thumbs up" }).click()
  await expect(
    messages(page).getByRole("button", { name: "Thumbs up: Guna Guest" })
  ).toBeVisible()
  await messages(page).getByText("Discount list").hover()
  await page
    .getByRole("button", { name: /^More for the message/ })
    .last()
    .click()
  await page.getByRole("menuitem", { name: "Change" }).click()
  await page.getByLabel("Changed message").fill("Discount list by Friday")
  await page.getByRole("button", { name: "Save change" }).click()
  await expect(messages(guestPage).getByText("Discount list by Friday")).toBeVisible()
  await expect(messages(guestPage).getByText(/^Changed/)).toBeVisible()
  await write(guestPage, "Seri, tomorrow")
  await expect(messages(page).getByText("Seri, tomorrow")).toBeVisible()
  await checkPage(page)
  await checkPage(guestPage)
  await picture(guestPage, "chat-group")

  await page.getByRole("button", { name: "More for this chat" }).click()
  await page.getByRole("menuitem", { name: "Pin to top" }).click()
  await page.getByRole("button", { name: "More for this chat" }).click()
  await page.getByRole("menuitem", { name: "Search" }).click()
  await page.getByLabel("Search in this chat").fill("friday")
  await expect(page.getByText("1 found")).toBeVisible()
  await expect(messages(page).getByText("Seri, tomorrow")).toBeHidden()
  await page.getByRole("button", { name: "Close search" }).click()
  await page.getByRole("button", { name: "About Diwali sale" }).click()
  await expect(dialog.getByText("2 people")).toBeVisible()
  await checkPage(page)
  await picture(page, "chat-group-info")
  await page.keyboard.press("Escape")

  // The same security code on both sides.
  const codeSeenBy = async (who: Page, name: string) => {
    await who.goto(`${home}/chat`)
    await who.locator("a[href*='?with=']").filter({ hasText: name }).click()
    await who.getByRole("button", { name: `About ${name}` }).click()
    return who
      .getByRole("dialog")
      .getByText(/^(\d{5} ){11}\d{5}$/)
      .innerText()
  }
  const code = await codeSeenBy(guestPage, "Nila Owner")
  await expect(guestPage.getByText("At the Salem desk until 6 pm")).toBeVisible()
  await checkPage(guestPage)
  await picture(guestPage, "chat-person-info")
  expect(await codeSeenBy(page, "Guna Guest")).toBe(code)

  await guestPage.goto(`${home}/chat`)
  await guestPage.getByRole("link", { name: /Diwali sale/ }).click()
  await guestPage.getByRole("button", { name: "About Diwali sale" }).click()
  await guestPage.getByRole("button", { name: "Leave group" }).click()
  await guestPage
    .getByRole("alertdialog")
    .getByRole("button", { name: "Leave group" })
    .click()
  await expect(guestPage.getByRole("link", { name: /Diwali sale/ })).toHaveCount(0)
  await page.goto(`${home}/chat`)
  await page.getByRole("link", { name: /Diwali sale.*Pinned/ }).click()
  await expect(messages(page).getByText("Guna Guest left the group")).toBeVisible()

  if (process.env.RELAY_URL) await sendEverything()
  // Another device of the guest asks for the PIN, and then has the old messages.
  const cookies = await guestContext.cookies()
  const phone = await browser.newContext(test.info().project.use)
  await phone.addCookies(cookies)
  const phonePage = await phone.newPage()
  await phonePage.goto(`${home}/chat`)
  await phonePage.getByLabel("Chat PIN").fill("48201737")
  await phonePage.getByRole("button", { name: "Open my messages" }).click()
  await expect(phonePage.getByText("That is not your chat PIN")).toBeVisible()
  await checkPage(phonePage)
  await phonePage.getByLabel("Chat PIN").fill(pin)
  await phonePage.getByRole("button", { name: "Open my messages" }).click()
  await phonePage.locator("a[href*='?with=']").filter({ hasText: "Nila Owner" }).click()
  await expect(messages(phonePage).getByText("stock counted").first()).toBeVisible()
  await phone.close()

  await page.goto(`${home}/chat/super-admin`)
  await page
    .getByRole("listitem")
    .or(page.locator("[data-slot=item]"))
    .filter({ hasText: "Guna Guest and Nila Owner" })
    .getByRole("button", { name: "Open", exact: true })
    .first()
    .click()
  await dialog.getByLabel("Why do you open this chat?").fill("Stock of Salem is disputed")
  await dialog.getByLabel("Your secret phrase").fill("ABCD-EFGH-ABCD-EFGH-ABCD-EFGH")
  await dialog.getByRole("button", { name: "Open this chat" }).click()
  await expect(dialog.getByText("That is not your secret phrase")).toBeVisible()
  await dialog.getByLabel("Your secret phrase").fill(phrase)
  await dialog.getByRole("button", { name: "Open this chat" }).click()
  await expect(dialog.getByText("Yes, 48 sarees")).toBeVisible()
  await checkPage(page)
  await picture(page, "chat-super-admin")
  await page.goto(`${home}/settings/history`)
  await expect(
    page.getByText(/Opened a chat as super admin/).filter({ visible: true })
  ).toBeVisible()

  if (process.env.RELAY_URL) await tryCalls(page, guestPage, home)
  await tryCommunity(page, guestPage, home)
  await tryNotifications(guestPage, home)
  expect(problems).toEqual([])
  expect(guestProblems).toEqual([])
  await guestContext.close()
})
