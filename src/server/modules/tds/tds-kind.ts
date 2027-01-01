import "server-only"
import { ALL_TDS_KINDS } from "@/shared/tds"
import { builder } from "../../graphql/builder"

export const TdsKindEnum = builder.enumType("TdsKind", { values: ALL_TDS_KINDS })
