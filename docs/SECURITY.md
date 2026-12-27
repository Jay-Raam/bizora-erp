# For whoever tests the security

## The most valuable things

1. Books and customers of one company, seen by another company. **This must never happen.**
2. Salaries, and papers such as identity cards.
3. Changing posted entries or the history without a trace.
4. Taking over an account, above all an owner's.

## The walls, from the outside in

| Wall                                                                                | Where                                |
| ----------------------------------------------------------------------------------- | ------------------------------------ |
| Nginx: TLS, sizes, floods, only the right name                                      | `infra/nginx/keel.conf`              |
| Only our own pages may send: origin, `Sec-Fetch-Site`, own header                   | `src/server/http/request.ts`         |
| Limits for each address, person and email                                           | `src/server/security/rate-limit.ts`  |
| Session: random token, only its hash is kept, can be ended at once                  | `src/server/security/sessions.ts`    |
| Only registered queries run in production, with a limit of depth and size           | `src/server/graphql/yoga.ts`         |
| Every operation has a rule. Without one the app does not start                      | `src/server/graphql/access-rules.ts` |
| Every input is checked                                                              | `src/shared/**/*.schema.ts`          |
| PostgreSQL shows only the rows of this company and these branches                   | `drizzle/*_security.sql`             |
| The app's database login cannot change posted entries or history, or read passwords | the same                             |
| Content security policy with a new nonce for each page                              | `src/proxy.ts`                       |
| Services with no rights on the server, no way out for the web app                   | `infra/systemd`                      |

## Please try

- Reading or changing with ids of another company, branch or person, in every operation, in `/api/files`, in the search
  (`find_documents`, `find_payments`, `traded_items` run with more rights and check for themselves).
- Races: approve twice, pay twice, close the books while somebody posts, match one bank line twice.
- Approving your own request, also with a stand-in or after a change of role.
- Codes: guessing, using twice, using in another browser. The authenticator app and its recovery codes.
- Text that becomes something else: formulas in CSV files, scripts in names, headers in emails and file names.
- Files that are not what they say, very large ones, many at once.
- Sending an old or changed package to `keel-receive`.

## What to use

A staging server with two made-up companies, each with every role in one branch and in all branches. Production mode,
so that unregistered queries are refused as they will be later. The source code, because it saves days.

## Known and accepted

- Files are checked by their first bytes, not by a virus scanner. The photo or PDF of an expense bill is drawn on the
  screen; other files are only saved.
- `ENCRYPTION_KEY` cannot be changed yet without setting up authenticator apps and files again.
- The history shows a change by somebody with full rights on the database server only when they do not also write all
  later entries anew. Keep the backups where that person cannot reach them.
- Payroll rates, tax and labour law are not part of this. Other experts check them.

## What runs by itself

On every change: tests that attack roles, branches and companies, searches for leaked secrets and unsafe packages,
accessibility checks on every page that the browser tests open, and the whole server setup on a new Ubuntu.
