import { z } from "zod"
import type { Paise } from "../money"
import type { PaymentDetails } from "./document-settings.schema"

/** What is typed before a paper is emailed. */
export const paperEmailSchema = z.object({
  to: z.email("Enter a full email address."),
  message: z.string().trim().max(1000, "Use 1000 characters at most."),
})
export type PaperEmailValues = z.infer<typeof paperEmailSchema>

/** The link inside the QR code that every UPI app in India understands. */
export function upiLink(upi: string, payee: string, amount: Paise, note: string): string {
  const text = encodeURIComponent
  return `upi://pay?pa=${upi}&pn=${text(payee)}&am=${(amount / 100).toFixed(2)}&cu=INR&tn=${text(note)}`
}

/** Lines for an email or a paper. Empty when nothing is filled in. */
export const howToPay = (payment: PaymentDetails): string[] => [
  ...(payment.upi ? [`UPI: ${payment.upi}`] : []),
  ...(payment.accountNumber
    ? [
        `Account ${payment.accountNumber}, IFSC ${payment.ifsc}, ${payment.accountName}, ${payment.bankName}`,
      ]
    : []),
]

/** Opens WhatsApp with the message typed. Without a usable number, the person picks who gets it. */
export function whatsappLink(phone: string, message: string): string {
  let digits = phone.replace(/\D/g, "").replace(/^0+/, "")
  if (digits.length === 10) digits = `91${digits}`
  const to = digits.length >= 11 && digits.length <= 15 ? digits : ""
  return `https://wa.me/${to}?text=${encodeURIComponent(message)}`
}
