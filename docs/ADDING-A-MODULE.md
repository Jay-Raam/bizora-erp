# Adding a module

The team module is a good example to copy: `src/server/modules/team` and `src/features/settings/team-settings.tsx`.

1. **Permissions.** Add what people may do to `src/shared/permissions.ts`, such as `"quote.create"`.
2. **Tables.** Add them to `src/server/db/schema.ts`. Every business table needs `org_id`, and links to other tables
   must include it. Run `pnpm db:generate`.
3. **Database rules.** Run `pnpm drizzle-kit generate --custom --name quote_security`. In that file turn on row-level
   security, add a policy and grant only the rights needed. Copy the lines for `invites` from `drizzle/0001_security.sql`.
   A test fails when a table has no row-level security. Write `(select app_org_id())` with the brackets, or lists get slow.
   A migration may only add. The version before has to go on working while the new one starts.
4. **Validation.** Put the Zod schema in `src/shared/<module>`. The form and the API both use it.
5. **Service.** `src/server/modules/<module>/<module>.service.ts` receives a `Workspace` and does the steps. Call
   `recordHistory` for every change. A query inside a query names the outer columns with `outerColumn`. Put calculations in a separate `.rules.ts` file with no database in it.
6. **API.** `<module>.graphql.ts` defines the operations. Each one needs `extensions: allow("quote.create")`. Import the
   file in `src/server/graphql/schema.ts`.
   If its records can need approval, add the kind to `src/shared/approvals/approval.schema.ts`, register it as
   `journals.service.ts` does, and import the service in `src/server/modules/approval-subjects.ts`.
7. **Queries.** Write what the screen needs in `src/graphql/operations`, then run `pnpm api:generate`.
8. **Screen.** Build it in `src/features/<module>` with shadcn components, and add a page in `src/app` that shows it.
   After saving, open the next page with `useGoTo`, so nothing is saved twice. A form that writes to the books gets
   `onlyByButton`, so Enter does not send it.
9. **Tests.** Copy the pattern in `tests/server/access.test.ts`: another organisation, another branch, a role without
   the right.

## Adding a report

1. Describe it in `src/shared/reports/catalog.ts`: its name, group, right, and whether it needs a period or a day.
2. Write its figures in `src/server/modules/reports` and name the function in `reports.service.ts`. TypeScript
   complains until both sides know it.
3. Compare its total with the ledger in `tests/server/reports.test.ts`.

The page, the print and the CSV file come by themselves.

`pnpm lint` checks the borders: screens cannot import server code, and a module cannot use another module's
repository or API file.
