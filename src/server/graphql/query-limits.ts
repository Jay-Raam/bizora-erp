import "server-only"
import { GraphQLError, type ASTVisitor, type ValidationContext } from "graphql"

const MAX_DEPTH = 8
const MAX_FIELDS = 200
const MAX_OPERATIONS_AT_ONCE = 5

/** Stops very deep, very wide or many-in-one queries before any work is done. */
export function queryLimits(context: ValidationContext): ASTVisitor {
  let depth = 0
  let fields = 0
  let rootFields = 0
  let reported = false

  function refuse(reason: string) {
    if (!reported)
      context.reportError(new GraphQLError(`This query is too large: ${reason}.`))
    reported = true
  }
  return {
    // A fragment can be repeated to multiply the work, and our own queries do not need them.
    FragmentDefinition: () => refuse("fragments are not used here"),
    Field: {
      enter() {
        depth += 1
        fields += 1
        if (depth === 1) rootFields += 1
        if (depth > MAX_DEPTH) refuse("too deep")
        if (fields > MAX_FIELDS) refuse("too many fields")
        if (rootFields > MAX_OPERATIONS_AT_ONCE) refuse("too many operations")
      },
      leave() {
        depth -= 1
      },
    },
  }
}
