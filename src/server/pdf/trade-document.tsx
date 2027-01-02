"use no memo"
import "server-only"
import { Image, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer"
import QRCode from "qrcode"
import type { DocumentSettings } from "@/shared/documents/document-settings.schema"
import { hasPaymentDetails } from "@/shared/documents/document-settings.schema"
import { choicesFor, type PaperChoices } from "@/shared/documents/paper-choices"
import { upiLink } from "@/shared/documents/paper-sharing"
import { formatDate } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { OUTSIDE_INDIA, stateName } from "@/shared/india"
import { amountInWords, formatMoney, formatQuantity } from "@/shared/money"
import { batchesText } from "@/shared/trade/batch"
import { ONE, piecesText } from "@/shared/trade/units"
import { DOCUMENT_KINDS, type DocumentKind } from "@/shared/trade/document-kinds"
import type { PartyCopy } from "../db/schema"
import type { getDocument } from "../modules/documents/document-list.service"
import type { Picture } from "../modules/branding/images.service"
import { FONTS } from "./render"

/**
 * An invoice, order, bill, quote or note on paper. It holds what rule 46 of the CGST Rules asks for on
 * a tax invoice, with names and GSTINs as they were on the day it was issued.
 */

export type TradePaper = {
  document: Awaited<ReturnType<typeof getDocument>> & {
    seller: PartyCopy
    buyer: PartyCopy
  }
  settings: DocumentSettings
  pictures: Partial<Record<"logo" | "top" | "bottom" | "signature", Picture>>
  choices: PaperChoices
  /** From the government's portal, when it was e-invoiced. */
  einvoice?: {
    irn: string
    ackNumber: string
    ackDate: string
    signedQr: string
    ewayBill: string
  } | null
}

type Tones = { dark: string; middle: string; light: string }

/** The same color three times: full, and mixed with much white. Without color it is all gray. */
export function tonesOf(color: string, inColor: boolean): Tones {
  if (!inColor) return { dark: "#262626", middle: "#e3e3e3", light: "#f4f4f4" }
  const mix = (share: number) =>
    `#${[1, 3, 5]
      .map((start) => parseInt(color.slice(start, start + 2), 16))
      .map((part) => Math.round(part * share + 255 * (1 - share)))
      .map((part) => part.toString(16).padStart(2, "0"))
      .join("")}`
  return { dark: color, middle: mix(0.12), light: mix(0.05) }
}

const GRAY = "#5a5a5a"
const SIDE = 36
const s = StyleSheet.create({
  page: {
    fontFamily: FONTS,
    fontSize: 9,
    color: "#111111",
    paddingBottom: 54,
  },
  /** Not on the page itself: the PDF library then leaves out the page number. */
  content: { fontSize: 9, lineHeight: 1.45 },
  between: { flexDirection: "row", justifyContent: "space-between", gap: 24 },
  bold: { fontWeight: 600 },
  gray: { color: GRAY },
  right: { textAlign: "right" },
  band: { paddingHorizontal: SIDE, paddingVertical: 22, color: "#ffffff" },
  title: { fontSize: 26, lineHeight: 1.2 },
  due: { paddingHorizontal: SIDE, paddingVertical: 8, fontSize: 13, textAlign: "right" },
  body: { paddingHorizontal: SIDE },
  row: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderBottomWidth: 0.75,
    borderBottomColor: "#d9d9d9",
  },
  foot: {
    position: "absolute",
    left: SIDE,
    right: SIDE,
    bottom: 20,
    fontSize: 7.5,
    color: GRAY,
  },
})

/** Who the other side is called on each paper. */
const TO: Record<DocumentKind, string> = {
  quote: "Quote for",
  salesOrder: "Order for",
  deliveryChallan: "Deliver to",
  invoice: "Bill to",
  creditNote: "Credit to",
  purchaseOrder: "Vendor",
  bill: "Bill from",
  goodsReceipt: "Received from",
  debitNote: "Debit to",
}

export function titleOf(
  document: Pick<
    TradePaper["document"],
    "kind" | "cgst" | "sgst" | "igst" | "selfNumber" | "placeOfSupply"
  >
) {
  const kind = document.kind as DocumentKind
  if (document.selfNumber) return "Self invoice"
  if (kind === "invoice" && document.placeOfSupply === OUTSIDE_INDIA)
    return "Export invoice"
  if (kind !== "invoice") return DOCUMENT_KINDS[kind].label
  // A seller who charges no GST gives a bill of supply instead of a tax invoice.
  return document.cgst + document.sgst + document.igst > 0
    ? "Tax invoice"
    : "Bill of supply"
}

export function TradeDocumentPage({
  document,
  settings,
  pictures,
  choices,
  einvoice,
}: TradePaper) {
  const kind = document.kind as DocumentKind
  const { side, posts } = DOCUMENT_KINDS[kind]
  const [us, them] =
    side === "sales"
      ? [document.seller, document.buyer]
      : [document.buyer, document.seller]
  const tones = tonesOf(settings.color, choices.color)
  const isCancelled = document.status === "cancelled"
  const isOwed = posts && (kind === "invoice" || kind === "bill") && !isCancelled
  const open = document.total - document.settled
  const headline = isCancelled
    ? { label: "Cancelled", amount: "" }
    : {
        label: isOwed ? "Balance due" : "Total",
        amount: formatMoney(isOwed ? open : document.total),
      }

  return (
    <Page size="A4" style={[s.page, pictures.bottom ? { paddingBottom: 96 } : {}]}>
      <View style={s.content}>
        {/* The band reaches the edge of the first page. The others get some white at the top. */}
        <View
          fixed
          render={({ pageNumber }) =>
            pageNumber > 1 ? <View style={{ height: 30 }} /> : null
          }
        />
        <Top title={titleOf(document)} us={us} pictures={pictures} tones={tones} />
        <View style={[s.due, { backgroundColor: tones.middle }]}>
          <Text>
            {headline.label} <Text style={s.bold}>{headline.amount}</Text>
          </Text>
        </View>
        <View style={[s.body, s.between, { paddingTop: 16 }]}>
          <View style={{ width: 240 }}>
            <Text style={s.gray}>{TO[kind]}</Text>
            <Party party={them} />
            <ShipTo document={document} us={us} them={them} />
          </View>
          <Facts document={document} choices={choices} />
        </View>
        <View style={[s.body, { paddingTop: 16 }]}>
          {einvoice && <Registered einvoice={einvoice} />}
          <Lines document={document} />
          <Totals
            document={document}
            settings={settings}
            tones={tones}
            headline={headline}
            isOwed={isOwed}
          />
          <Closing
            document={document}
            settings={settings}
            pictures={pictures}
            choices={choices}
            us={us}
          />
        </View>
      </View>
      {pictures.bottom && (
        <View
          fixed
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            alignItems: "center",
          }}
        >
          <Drawn picture={pictures.bottom} width={595} height={80} />
        </View>
      )}
      {!pictures.bottom && (
        <View fixed style={s.foot}>
          <Text
            style={s.right}
            render={({ pageNumber, totalPages }) =>
              `${document.number}, page ${pageNumber} of ${totalPages}`
            }
          />
        </View>
      )}
    </Page>
  )
}

/** Fits a picture into a box without changing its shape. */
function Drawn({
  picture,
  width,
  height,
}: {
  picture: Picture
  width: number
  height: number
}) {
  const scale = Math.min(width / picture.width, height / picture.height)
  return (
    // This is an image of the PDF library, on paper, where nobody can read an "alt" text.
    // eslint-disable-next-line jsx-a11y/alt-text
    <Image
      src={{ data: picture.content, format: "png" }}
      style={{ width: picture.width * scale, height: picture.height * scale }}
    />
  )
}

function Top({
  title,
  us,
  pictures,
  tones,
}: {
  title: string
  us: PartyCopy
  pictures: TradePaper["pictures"]
  tones: Tones
}) {
  if (pictures.top)
    return (
      <View>
        <Drawn picture={pictures.top} width={595} height={112} />
        <View
          style={[s.body, s.between, { paddingVertical: 10, alignItems: "flex-end" }]}
        >
          <Text style={[s.title, { color: tones.dark }]}>{title}</Text>
          <Text style={s.right}>{us.gstin ? `GSTIN ${us.gstin}` : us.name}</Text>
        </View>
      </View>
    )
  return (
    <View
      style={[s.band, s.between, { backgroundColor: tones.dark, alignItems: "center" }]}
    >
      <View style={{ gap: 10, alignItems: "flex-start" }}>
        {pictures.logo && (
          <View style={{ backgroundColor: "#ffffff", padding: 6, borderRadius: 4 }}>
            <Drawn picture={pictures.logo} width={130} height={42} />
          </View>
        )}
        <Text style={s.title}>{title}</Text>
      </View>
      <View style={{ width: 270 }}>
        <Text style={[s.right, s.bold, { fontSize: 11, lineHeight: 1.5 }]}>
          {us.name}
        </Text>
        <Text style={s.right}>{us.address}</Text>
        <Text style={s.right}>{placeOf(us.stateCode)}</Text>
        <Text style={s.right}>{gstinOf(us)}</Text>
      </View>
    </View>
  )
}

const placeOf = (code: string) => `${stateName(code)} (${code})`
const gstinOf = ({ gstin }: PartyCopy) =>
  gstin ? `GSTIN ${gstin}` : "Not registered for GST"

function Party({ party }: { party: PartyCopy }) {
  return (
    <>
      <Text style={[s.bold, { fontSize: 12, lineHeight: 1.5 }]}>{party.name}</Text>
      {party.address !== "" && <Text>{party.address}</Text>}
      <Text>{placeOf(party.stateCode)}</Text>
      <Text>{gstinOf(party)}</Text>
    </>
  )
}

/** Goods go to the customer, or to our own branch. */
function ShipTo({
  document,
  us,
  them,
}: {
  document: TradePaper["document"]
  us: PartyCopy
  them: PartyCopy
}) {
  const to =
    document.kind === "purchaseOrder"
      ? us
      : ["invoice", "salesOrder", "deliveryChallan"].includes(document.kind)
        ? them
        : null
  if (!to) return null
  if (document.shipTo)
    return (
      <View style={{ marginTop: 8 }}>
        <Text style={s.gray}>Ship to</Text>
        <Text>{document.shipTo}</Text>
      </View>
    )
  // Sent to another state than the address, so only the state is known.
  const isElsewhere = document.placeOfSupply !== to.stateCode
  return (
    <View style={{ marginTop: 8 }}>
      <Text style={s.gray}>Ship to</Text>
      {!isElsewhere && to.address !== "" && <Text>{to.address}</Text>}
      <Text>{placeOf(document.placeOfSupply)}</Text>
    </View>
  )
}

function Facts({
  document,
  choices,
}: {
  document: TradePaper["document"]
  choices: PaperChoices
}) {
  const kind = document.kind as DocumentKind
  const { label } = DOCUMENT_KINDS[kind]
  const asked = choicesFor(kind)
  const facts: [string, string | null | undefined][] = [
    ["Self invoice number", document.selfNumber],
    [`${label} number`, document.number],
    [`${label} date`, formatDate(document.date)],
    [
      asked.dueDateLabel,
      asked.dueDate && choices.dueDate ? formatDate(document.dueDate) : null,
    ],
    [kind === "bill" ? "Vendor's number" : "Reference", document.reference],
    ["For", document.source?.number],
    ["Place of supply", placeOf(document.placeOfSupply)],
    ["Reverse charge", document.reverseCharge ? "Yes" : "No"],
  ]
  return (
    <View style={{ width: 230, gap: 3 }}>
      {facts.map(
        ([name, value]) =>
          value && (
            <View key={name} style={s.between}>
              <Text style={s.gray}>{name}</Text>
              <Text style={[s.right, { flexShrink: 1 }]}>{value}</Text>
            </View>
          )
      )}
    </View>
  )
}

const COLUMNS = { number: 18, code: 52, tax: 74, amount: 118 }

function Lines({ document }: { document: TradePaper["document"] }) {
  return (
    <View>
      <View fixed style={[s.row, { color: GRAY }]}>
        <Text style={{ width: COLUMNS.number }}>#</Text>
        <Text style={{ flex: 1 }}>Item and description</Text>
        <Text style={{ width: COLUMNS.code }}>HSN/SAC</Text>
        <Text style={[s.right, { width: COLUMNS.tax }]}>GST</Text>
        <Text style={[s.right, { width: COLUMNS.amount }]}>Amount</Text>
      </View>
      {document.lines.map((line, index) => {
        const tax = line.cgst + line.sgst + line.igst
        return (
          <View key={line.id} wrap={false} style={s.row}>
            <Text style={{ width: COLUMNS.number }}>{index + 1}</Text>
            <View style={{ flex: 1 }}>
              <Text>{line.description}</Text>
              {line.batches.length > 0 && (
                <Text style={s.gray}>Batch {batchesText(line.batches)}</Text>
              )}
            </View>
            <Text style={{ width: COLUMNS.code }}>{line.hsn}</Text>
            <View style={{ width: COLUMNS.tax }}>
              <Text style={s.right}>{formatRate(line.gstRate)}</Text>
              <Text style={[s.right, s.gray]}>{formatMoney(tax)}</Text>
            </View>
            <View style={{ width: COLUMNS.amount }}>
              <Text style={s.right}>{formatMoney(line.taxable)}</Text>
              <Text style={[s.right, s.gray]}>
                {formatQuantity(line.quantity)} {line.unit} x {formatMoney(line.rate)}
              </Text>
              {line.perUnit !== ONE && (
                <Text style={[s.right, s.gray]}>{piecesText(line)}</Text>
              )}
              {line.discount > 0 && (
                <Text style={[s.right, s.gray]}>less {formatRate(line.discount)}</Text>
              )}
            </View>
          </View>
        )
      })}
    </View>
  )
}

function Totals({
  document,
  settings,
  tones,
  headline,
  isOwed,
}: {
  document: TradePaper["document"]
  settings: DocumentSettings
  tones: Tones
  headline: { label: string; amount: string }
  isOwed: boolean
}) {
  const rows: [string, number][] = [
    ["Before tax", document.taxable],
    ["CGST", document.cgst],
    ["SGST", document.sgst],
    ["IGST", document.igst],
  ]
  // On papers for others. A bill is our own copy of theirs.
  const thanks =
    DOCUMENT_KINDS[document.kind as DocumentKind].side === "sales" && settings.thanks
  return (
    <View
      wrap={false}
      style={[s.between, { backgroundColor: tones.light, paddingVertical: 12 }]}
    >
      <View style={{ flex: 1, paddingLeft: 10, gap: 6 }}>
        {thanks ? <Text style={s.gray}>{thanks}</Text> : null}
        <View>
          <Text style={s.gray}>Amount in words</Text>
          <Text>{amountInWords(document.total)}</Text>
        </View>
        {document.notes !== "" && <Text>{document.notes}</Text>}
        {document.kind === "invoice" && document.placeOfSupply === OUTSIDE_INDIA && (
          <Text>
            Supply meant for export under letter of undertaking without payment of
            integrated tax.
          </Text>
        )}
      </View>
      <View style={{ width: 236 }}>
        <View style={{ paddingHorizontal: 6, gap: 3, paddingBottom: 6 }}>
          {rows
            .filter(([name, value]) => name === "Before tax" || value > 0)
            .map(([name, value]) => (
              <View key={name} style={s.between}>
                <Text>{name}</Text>
                <Text>{formatMoney(value)}</Text>
              </View>
            ))}
          <View style={[s.between, s.bold]}>
            <Text>Total</Text>
            <Text>{formatMoney(document.total)}</Text>
          </View>
          {isOwed && document.tds > 0 && (
            <View style={s.between}>
              <Text>TDS held back</Text>
              <Text>{formatMoney(document.tds)}</Text>
            </View>
          )}
          {isOwed && document.settled > document.tds && (
            <View style={s.between}>
              <Text>Paid or credited</Text>
              <Text>{formatMoney(document.settled - document.tds)}</Text>
            </View>
          )}
        </View>
        {(isOwed || headline.amount === "") && (
          <View
            style={[
              s.between,
              s.bold,
              {
                backgroundColor: tones.middle,
                paddingHorizontal: 6,
                paddingVertical: 6,
                fontSize: 11,
              },
            ]}
          >
            <Text>{headline.label}</Text>
            <Text>{headline.amount}</Text>
          </View>
        )}
      </View>
    </View>
  )
}

/** Where to pay, the terms, and who signs. */
function Closing({
  document,
  settings,
  pictures,
  choices,
  us,
}: Pick<TradePaper, "document" | "settings" | "pictures" | "choices"> & {
  us: PartyCopy
}) {
  const { payment } = settings
  const kind = document.kind as DocumentKind
  const showsPayment =
    choicesFor(kind).payment && choices.payment && hasPaymentDetails(payment)
  const terms = document.terms ?? ""
  const open = document.total - document.settled
  // An invoice that still has something to pay. The amount is in the code, so nobody types it.
  const scans =
    showsPayment &&
    payment.upi !== "" &&
    kind === "invoice" &&
    document.status !== "cancelled" &&
    open > 0
  return (
    <>
      <View wrap={false} style={[s.between, { marginTop: 18, alignItems: "flex-end" }]}>
        <View style={{ flex: 1 }}>
          {showsPayment && (
            <>
              <Text style={[s.bold, { fontSize: 10 }]}>Pay to</Text>
              {payment.accountNumber !== "" && (
                <>
                  <Text>{payment.accountName}</Text>
                  <Text>
                    {payment.bankName}, account {payment.accountNumber}
                  </Text>
                  <Text>IFSC {payment.ifsc}</Text>
                </>
              )}
              {payment.upi !== "" && <Text>UPI {payment.upi}</Text>}
              {scans && (
                <ScanToPay
                  link={upiLink(
                    payment.upi,
                    payment.accountName || us.name,
                    open,
                    document.number!
                  )}
                />
              )}
            </>
          )}
        </View>
        {kind !== "bill" || pictures.signature ? (
          <View style={{ width: 190, alignItems: "flex-end" }}>
            <Text style={s.right}>For {us.name}</Text>
            <View style={{ height: 52, justifyContent: "center" }}>
              {pictures.signature && (
                <Drawn picture={pictures.signature} width={150} height={48} />
              )}
            </View>
            {settings.signatoryName !== "" && (
              <Text style={s.bold}>{settings.signatoryName}</Text>
            )}
            <Text style={s.gray}>
              {settings.signatoryTitle || "Authorised signatory"}
            </Text>
          </View>
        ) : null}
      </View>
      {terms !== "" && (
        <View style={{ marginTop: 14 }}>
          <Text style={[s.bold, { fontSize: 10 }]}>Terms and conditions</Text>
          <Text>{terms}</Text>
        </View>
      )}
    </>
  )
}

/** A QR code drawn as squares, so it stays sharp at any size. */
function Code({ text, size }: { text: string; size: number }) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" })
  let squares = ""
  for (let row = 0; row < modules.size; row++)
    for (let column = 0; column < modules.size; column++)
      if (modules.get(row, column)) squares += `M${column} ${row}h1v1h-1z`
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${modules.size} ${modules.size}`}>
      <Path d={squares} fill="#000000" />
    </Svg>
  )
}

function ScanToPay({ link }: { link: string }) {
  return (
    <View style={{ marginTop: 8, width: 88, alignItems: "center" }}>
      <Code text={link} size={88} />
      <Text style={[s.gray, { marginTop: 3 }]}>Scan to pay</Text>
    </View>
  )
}

/** The government's number of the invoice, with its signed QR code. */
function Registered({ einvoice }: { einvoice: NonNullable<TradePaper["einvoice"]> }) {
  return (
    <View wrap={false} style={[s.between, { marginBottom: 10 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.gray}>IRN</Text>
        <Text>{einvoice.irn}</Text>
        <Text>
          Ack. {einvoice.ackNumber} of {formatDate(einvoice.ackDate)}
        </Text>
        {einvoice.ewayBill !== "" && <Text>E-way bill {einvoice.ewayBill}</Text>}
      </View>
      <Code text={einvoice.signedQr} size={96} />
    </View>
  )
}
