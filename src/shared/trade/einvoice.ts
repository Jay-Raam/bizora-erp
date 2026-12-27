import { z } from "zod"
import { isValidGstin } from "../india"

/** How the goods travel, for an e-way bill made together with the e-invoice. */
export const transportSchema = z.object({
  distance: z.number("Enter the distance.").int().min(1, "1 or more.").max(4000),
  vehicleNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{4,20}$/, "Letters and digits only, such as TN01AB1234."),
  transporterGstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (value) => value === "" || isValidGstin(value),
      "Check the transporter's GSTIN."
    ),
})
export type TransportValues = z.infer<typeof transportSchema>

/** What the portal gives back, to print on the invoice. */
export const irnSchema = z.object({
  irn: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, "The IRN has 64 characters, 0 to 9 and a to f."),
  ackNumber: z
    .string()
    .trim()
    .regex(/^\d{10,20}$/, "Enter the acknowledgement number."),
  ackDate: z.iso.date("Choose the date."),
  signedQr: z
    .string()
    .trim()
    .min(20, "Paste the whole signed QR code text.")
    .max(2000, "This is too long for a QR code."),
  ewayBill: z
    .string()
    .trim()
    .regex(/^(\d{12})?$/, "An e-way bill number has 12 digits."),
})
export type IrnValues = z.infer<typeof irnSchema>
